#ifndef QWEN3_SPEC_H
#define QWEN3_SPEC_H

#include <stdint.h>
#include <stddef.h>

/*
 * Exact architectural constants for Hugging Face Qwen/Qwen3-8B
 * and hardware topology constants for ASUS ROG Strix G18 (G815LM-TT129W):
 *   - CPU: Intel Core Ultra 9 275HX (8 Lion Cove P-cores + 16 Skymont E-cores)
 *   - ISA: AVX2 + FMA3 + F16C + BMI2 + AVX-VNNI + AVX-VNNI-INT8 + AVX-NE-CONVERT
 *   - RAM: 32 GB DDR5-5600 dual-channel (~89.6 GB/s theoretical peak)
 *   - OS:  Windows 11 Home 64-bit native
 */

/* --- Qwen/Qwen3-8B Exact Model Hyperparameters --- */
#define QWEN3_VOCAB_SIZE          151936
#define QWEN3_HIDDEN_SIZE         4096
#define QWEN3_INTERMEDIATE_SIZE   12288
#define QWEN3_NUM_LAYERS          36
#define QWEN3_NUM_Q_HEADS         32
#define QWEN3_NUM_KV_HEADS        8
#define QWEN3_GQA_RATIO           (QWEN3_NUM_Q_HEADS / QWEN3_NUM_KV_HEADS) /* 4 */
#define QWEN3_HEAD_DIM            128
#define QWEN3_ROPE_HALF_DIM       64

#define QWEN3_Q_DIM               (QWEN3_NUM_Q_HEADS * QWEN3_HEAD_DIM)     /* 4096 */
#define QWEN3_KV_DIM              (QWEN3_NUM_KV_HEADS * QWEN3_HEAD_DIM)    /* 1024 */
#define QWEN3_QKV_DIM             (QWEN3_Q_DIM + 2 * QWEN3_KV_DIM)         /* 6144 */
#define QWEN3_GATE_UP_DIM         (2 * QWEN3_INTERMEDIATE_SIZE)            /* 24576 */

#define QWEN3_MAX_SEQ_LEN         40960
#define QWEN3_RMS_EPS             1e-6f
#define QWEN3_ROPE_THETA          1000000.0
#define QWEN3_ATTN_SCALE          0.08838834764831845f /* 1.0f / sqrtf(128.0f) */

/* --- Qwen/Qwen3-8B Exact Special Token IDs --- */
#define QWEN3_TOK_ENDOFTEXT       151643
#define QWEN3_TOK_IM_START        151644
#define QWEN3_TOK_IM_END          151645
#define QWEN3_TOK_THINK_OPEN      151667
#define QWEN3_TOK_THINK_CLOSE     151668

/* --- Quantization Block Granularity --- */
#define QK_BLOCK                  32

/* --- Blocked FP16 KV Cache Layout --- */
/*
 * 256 tokens per KV block:
 *   Per (layer, kv_head): K_tile = [256][128] FP16 = 64 KB contiguous (fits in L1.5/L2)
 *   Per 256-token block across all 36 layers & 8 KV heads (K + V):
 *     256 * 36 * 2 * 8 * 128 * 2 bytes = 37,748,736 bytes (36 MB physical commit unit)
 *   Max 160 blocks = 40,960 tokens = 5.625 GB virtual reservation
 */
#define QWEN3_KV_BLOCK_TOKENS     256
#define QWEN3_KV_MAX_BLOCKS       (QWEN3_MAX_SEQ_LEN / QWEN3_KV_BLOCK_TOKENS) /* 160 */

/* --- Prefill Micro-Batch Chunk Size --- */
#define QWEN3_PREFILL_CHUNK       64

/* --- Core Ultra 9 275HX (Arrow Lake-HX) Hardware Constants --- */
#define ARL_MAX_THREADS           24
#define ARL_EXPECTED_PCORES       8
#define ARL_EXPECTED_ECORES       16
#define ARL_CACHELINE_BYTES       64
#define ARL_PAGE_ALIGN            4096

#if defined(_MSC_VER)
#define ARL_ALIGN64 __declspec(align(64))
#define ARL_INLINE  __forceinline
#define ARL_RESTRICT __restrict
#else
#define ARL_ALIGN64 __attribute__((aligned(64)))
#define ARL_INLINE  static inline __attribute__((always_inline))
#define ARL_RESTRICT __restrict__
#endif

#endif /* QWEN3_SPEC_H */
