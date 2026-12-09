#ifndef KERNELS_ARL_H
#define KERNELS_ARL_H

#include <stdint.h>
#include <stddef.h>
#include "qwen3_spec.h"
#include "q3bin_format.h"

/* --- Scalar & Vector Half-Precision Helpers --- */
uint16_t arl_f32_to_fp16(float x);
float    arl_fp16_to_f32(uint16_t h);
void     arl_bf16_to_f32_vec(const uint16_t *ARL_RESTRICT src_bf16, float *ARL_RESTRICT dst_f32, size_t n);
void     arl_f32_to_fp16_vec(const float *ARL_RESTRICT src_f32, uint16_t *ARL_RESTRICT dst_fp16, size_t n);
void     arl_fp16_to_f32_vec(const uint16_t *ARL_RESTRICT src_fp16, float *ARL_RESTRICT dst_f32, size_t n);

/* --- Offline & Runtime Quantizers --- */
void arl_quantize_row_q8_0(const float *ARL_RESTRICT src, block_q8_0_t *ARL_RESTRICT dst, int K);
void arl_quantize_row_q4_arl(const float *ARL_RESTRICT src, block_q4_arl_t *ARL_RESTRICT dst, int K);
void arl_dequantize_row_q8_0(const block_q8_0_t *ARL_RESTRICT src, float *ARL_RESTRICT dst, int K);
void arl_dequantize_row_q4_arl(const block_q4_arl_t *ARL_RESTRICT src, float *ARL_RESTRICT dst, int K);

/*
 * Fast runtime activation quantizer (FP32 -> SOA int8_t[K] + float[K/32] scales)
 * x_qs MUST be 32-byte aligned; K must be a multiple of 32.
 */
void arl_quantize_act_q8(
    const float *ARL_RESTRICT x,
    int8_t      *ARL_RESTRICT x_qs,
    float       *ARL_RESTRICT x_scales,
    int K
);

/* --- Arrow Lake AVX-VNNI-INT8 Matrix-Vector (Decode) & Matrix-Matrix (Prefill) --- */
void arl_gemv_q4_rows(
    const block_q4_arl_t *ARL_RESTRICT W,
    const int8_t         *ARL_RESTRICT x_qs,
    const float          *ARL_RESTRICT x_scales,
    float                *ARL_RESTRICT y,
    int row_start,
    int row_end,
    int K,
    int accumulate /* 0: overwrite y, 1: y += W*x */
);

void arl_gemm_q4_rows(
    const block_q4_arl_t *ARL_RESTRICT W,
    const int8_t         *ARL_RESTRICT X_qs,     /* [M, K] */
    const float          *ARL_RESTRICT X_scales, /* [M, K/32] */
    float                *ARL_RESTRICT Y,        /* [M, N], stride N_stride */
    int M,
    int N_stride,
    int row_start,
    int row_end,
    int K,
    int accumulate
);

void arl_gemv_q8_rows(
    const block_q8_0_t   *ARL_RESTRICT W,
    const int8_t         *ARL_RESTRICT x_qs,
    const float          *ARL_RESTRICT x_scales,
    float                *ARL_RESTRICT y,
    int row_start,
    int row_end,
    int K
);

/* --- Transformer Normalization, RoPE, Activation & GQA Online-Softmax --- */
void arl_rmsnorm_f32(
    float       *out,
    const float *x,
    const float *ARL_RESTRICT weight,
    int dim,
    float eps
);

void arl_qknorm_rope_heads(
    float       *ARL_RESTRICT heads,      /* [num_heads, head_dim] */
    const float *ARL_RESTRICT norm_weight,/* [head_dim] */
    const float *ARL_RESTRICT cos_Half,   /* [head_dim / 2] */
    const float *ARL_RESTRICT sin_Half,   /* [head_dim / 2] */
    int num_heads,
    int head_dim,
    float eps
);

/*
 * Computes GQA causal attention for ONE KV head group (gqa_ratio Q heads sharing 1 KV head)
 * across blocked FP16 KV cache tiles [block][layer][kv_head][256][head_dim] using
 * single-pass online softmax (zero heap allocation, 4x KV cache L1 reuse).
 */
void arl_gqa_online_attention_group(
    const float          *ARL_RESTRICT q_group,      /* [gqa_ratio, head_dim] */
    uint16_t *const      *ARL_RESTRICT k_block_ptrs, /* array of [256 * head_dim] FP16 ptrs for each block */
    uint16_t *const      *ARL_RESTRICT v_block_ptrs, /* array of [256 * head_dim] FP16 ptrs for each block */
    float                *ARL_RESTRICT out_group,    /* [gqa_ratio, head_dim] */
    int seq_len,                                     /* inclusive causal length = pos + 1 */
    int gqa_ratio,
    int head_dim,
    float scale
);

void arl_swiglu_fused(
    float       *ARL_RESTRICT out,     /* [inter_dim] */
    const float *ARL_RESTRICT gate_up, /* [2 * inter_dim]: [0..D-1]=gate, [D..2D-1]=up */
    int start_idx,
    int end_idx,
    int inter_dim
);

/* --- CPU Feature Inspection --- */
typedef struct {
    int has_avx2;
    int has_fma;
    int has_f16c;
    int has_avx_vnni;
    int has_avx_vnni_int8;
    int has_avx_ne_convert;
    char brand[64];
} arl_cpu_isa_t;

void arl_detect_cpu_isa(arl_cpu_isa_t *out);

#endif /* KERNELS_ARL_H */
