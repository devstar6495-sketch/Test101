#ifndef Q3BIN_FORMAT_H
#define Q3BIN_FORMAT_H

#include <stdint.h>
#include "qwen3_spec.h"

/*
 * .q3bin: Zero-parse, 64-byte cache-line aligned flat weight + tokenizer archive
 * tailored specifically to Qwen/Qwen3-8B on Arrow Lake AVX-VNNI-INT8.
 *
 * Row-alignment invariant:
 *   - K = 4096  (128 blocks):
 *       block_q4_arl: 128 * 18 = 2,304 bytes (36 * 64B cache lines, exact!)
 *       block_q8_0  : 128 * 34 = 4,352 bytes (68 * 64B cache lines, exact!)
 *   - K = 12288 (384 blocks):
 *       block_q4_arl: 384 * 18 = 6,912 bytes (108 * 64B cache lines, exact!)
 *   Every matrix row starts on a 64-byte hardware cache line boundary with 0 padding.
 */

#define Q3BIN_MAGIC   0x31304C52413351ULL /* "Q3ARL01\0" little-endian */
#define Q3BIN_VERSION 1u

/*
 * Symmetric 4-bit block pre-swizzled for 256-bit AVX-VNNI-INT8:
 *   - d_fp16: IEEE-754 binary16 scale (d = max(max_pos/7.0f, max_neg/8.0f))
 *   - qs[16]: low nibble  (qs[i] & 0x0F) = u[i]      (signed q[i]    = u[i] - 8, i=0..15)
 *             high nibble (qs[i] >> 4)   = u[i + 16] (signed q[i+16] = u[i+16] - 8)
 *   sizeof(block_q4_arl) == 18 bytes (natural 2-byte alignment).
 */
typedef struct {
    uint16_t d_fp16;
    uint8_t  qs[16];
} block_q4_arl_t;

/*
 * Symmetric 8-bit block for embeddings, lm_head, and runtime activations:
 *   - d_fp16: IEEE-754 binary16 scale (d = max_abs / 127.0f)
 *   - qs[32]: signed int8_t in [-127, +127]
 *   sizeof(block_q8_0_t) == 34 bytes (natural 2-byte alignment).
 */
typedef struct {
    uint16_t d_fp16;
    int8_t   qs[32];
} block_q8_0_t;

/*
 * Runtime quantized activation block (aligned FP32 scale for fast GEMV/GEMM):
 *   sizeof(act_q8_block_t) == 36 bytes, or stored SOA (scales[] + int8 qs[])!
 *   NOTE: Storing activation scales[] (float) and qs[] (32-byte aligned int8_t[K])
 *   as two contiguous 64-byte-aligned arrays allows aligned _mm256_load_si256!
 */

typedef struct {
    uint64_t input_norm_off;      /* float[hidden_size] */
    uint64_t wqkv_off;            /* block_q4_arl_t[qkv_dim * (hidden_size / 32)] */
    uint64_t q_norm_off;          /* float[head_dim] */
    uint64_t k_norm_off;          /* float[head_dim] */
    uint64_t wo_off;              /* block_q4_arl_t[hidden_size * (q_dim / 32)] */
    uint64_t post_attn_norm_off;  /* float[hidden_size] */
    uint64_t w_gate_up_off;       /* block_q4_arl_t[gate_up_dim * (hidden_size / 32)] */
    uint64_t w_down_off;          /* block_q4_arl_t[hidden_size * (intermediate_size / 32)] */
} q3bin_layer_desc_t;

/*
 * Header allows testing miniature dimensions in qwen3_test.exe while enforcing
 * exact Qwen/Qwen3-8B dimensions in production qwen3.exe!
 */
typedef struct {
    uint64_t magic;
    uint32_t version;
    uint32_t flags;               /* bit 0: synthetic/test model allowed */

    uint32_t vocab_size;
    uint32_t hidden_size;
    uint32_t intermediate_size;
    uint32_t num_layers;
    uint32_t num_q_heads;
    uint32_t num_kv_heads;
    uint32_t head_dim;
    uint32_t max_seq_len;

    float    rms_eps;
    double   rope_theta;

    uint32_t tok_endoftext;
    uint32_t tok_im_start;
    uint32_t tok_im_end;
    uint32_t tok_think_open;
    uint32_t tok_think_close;
    uint32_t num_merges;

    uint64_t tokenizer_blob_off;  /* Embedded vocab + merges + special-token flags */
    uint64_t tokenizer_blob_size;

    uint64_t embed_tokens_off;    /* block_q8_0_t[vocab_size * (hidden_size / 32)] */
    uint64_t final_norm_off;      /* float[hidden_size] */
    uint64_t lm_head_off;         /* block_q8_0_t[vocab_size * (hidden_size / 32)] */
    uint64_t total_file_bytes;

    q3bin_layer_desc_t layers[QWEN3_NUM_LAYERS];
} q3bin_header_t;

static inline uint64_t q3_align_up(uint64_t v, uint64_t align) {
    return (v + align - 1ULL) & ~(align - 1ULL);
}

#endif /* Q3BIN_FORMAT_H */
