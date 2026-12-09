#ifndef QWEN3_PACKER_H
#define QWEN3_PACKER_H

#include <stdint.h>
#include "qwen3_spec.h"
#include "q3bin_format.h"

/* ============================================================================
 * Pure-C Hugging Face (.safetensors + tokenizer.json) -> .q3bin Offline Packer
 *   - Supports both single `model.safetensors` and sharded
 *     `model-00001-of-00005.safetensors` .. `model-0000N-of-0000N.safetensors`
 *   - Supports BF16, F16, and F32 source tensors
 *   - Pre-fuses Q+K+V and Gate+Up matrices & swizzles Q4_ARL nibbles for VNNI
 *   - Compiles Hugging Face `tokenizer.json` (both string & tuple merge formats)
 *     into a zero-parse binary BPE blob inside `.q3bin`
 * ============================================================================ */

typedef struct {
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
    uint32_t flags;
} qwen3_pack_spec_t;

void qwen3_pack_spec_init_8b(qwen3_pack_spec_t *spec);

int qwen3_pack_hf_to_q3bin(
    const char              *hf_dir_path,
    const char              *out_q3bin_path,
    const qwen3_pack_spec_t *spec,
    int                      num_threads,
    int                      verbose
);

#endif /* QWEN3_PACKER_H */
