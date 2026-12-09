#ifndef QWEN3_ENGINE_H
#define QWEN3_ENGINE_H

#include <stdint.h>
#include <stddef.h>
#include "qwen3_spec.h"
#include "q3bin_format.h"
#include "win32_platform.h"
#include "kernels_arl.h"
#include "tokenizer.h"
#include "sampler.h"

/* ============================================================================
 * Qwen/Qwen3-8B Inference Engine (ASUS ROG Strix G18 / Core Ultra 9 275HX)
 * ============================================================================ */

typedef struct {
    const float          *input_norm;     /* [H] */
    const block_q4_arl_t *wqkv;           /* [qkv_dim, H/32] */
    const float          *q_norm;         /* [head_dim] */
    const float          *k_norm;         /* [head_dim] */
    const block_q4_arl_t *wo;             /* [H, q_dim/32] */
    const float          *post_attn_norm; /* [H] */
    const block_q4_arl_t *w_gate_up;      /* [2*inter, H/32] */
    const block_q4_arl_t *w_down;         /* [H, inter/32] */
} qwen3_layer_weights_t;

typedef struct {
    double   prefill_ms;
    double   decode_ms;
    int      prompt_tokens;
    int      reused_kv_tokens;
    int      prefilled_tokens;
    int      generated_tokens;
    int      thinking_tokens;
    double   prefill_tok_s;
    double   decode_tok_s;
} qwen3_perf_stats_t;

/* Return 0 to continue generation, non-zero to abort early */
typedef int (*qwen3_stream_cb_t)(
    uint32_t       token_id,
    const uint8_t *utf8_bytes,
    uint16_t       utf8_len,
    int            in_thinking_block,
    void          *user_data
);

typedef struct {
    /* Memory-mapped .q3bin archive */
    arl_mmap_file_t        mmap_file;
    const q3bin_header_t  *hdr;

    /* Model dimensions (locked to Qwen3-8B in strict mode) */
    int vocab_size;
    int hidden_size;
    int inter_size;
    int num_layers;
    int num_q_heads;
    int num_kv_heads;
    int gqa_ratio;
    int head_dim;
    int q_dim;
    int kv_dim;
    int qkv_dim;
    int gate_up_dim;
    int max_seq_len;
    float  rms_eps;
    double rope_theta;
    float  attn_scale;

    /* Direct weight pointers into mapped .q3bin */
    const block_q8_0_t    *embed_tokens;
    const float           *final_norm;
    const block_q8_0_t    *lm_head;
    qwen3_layer_weights_t  layers[QWEN3_NUM_LAYERS];

    /* Tokenizer */
    qwen3_tokenizer_t      tokenizer;

    /* Thread pool + adaptive P/E worker counts */
    arl_threadpool_t      *pool;
    int                    prefill_workers;
    int                    decode_workers;

    /* Precomputed split-half RoPE tables [max_seq_len, head_dim/2] */
    float                 *rope_cos;
    float                 *rope_sin;

    /* Blocked FP16 KV Cache (VirtualAlloc reserve upfront, commit 36 MB blocks on demand) */
    arl_vm_arena_t         kv_arena;
    size_t                 kv_block_bytes;
    uint32_t              *cached_tokens;
    int                    kv_pos;

    /* 64-byte aligned single-token & batched-prefill activation buffers */
    float                 *x;
    float                 *x_norm;
    float                 *qkv;
    float                 *attn_out;
    float                 *gate_up;
    float                 *mlp_hb;
    int8_t                *act_qs;
    float                 *act_scales;
    float                 *logits;

    /* Batched prefill workspace (M <= QWEN3_PREFILL_CHUNK = 64) */
    float                 *pf_X;
    float                 *pf_X_norm;
    float                 *pf_QKV;
    float                 *pf_attn;
    float                 *pf_gate_up;
    float                 *pf_hb;
    int8_t                *pf_qs;
    float                 *pf_scales;
} qwen3_engine_t;

int  qwen3_engine_load(
    qwen3_engine_t *eng,
    const char     *q3bin_path,
    int             num_threads,  /* 0 = auto (all 24 8P+16E cores) */
    int             pcores_only,  /* 1 = restrict to 8 Lion Cove P-cores */
    int             prefetch_ssd, /* 1 = PrefetchVirtualMemory on NVMe */
    int             strict_8b     /* 1 = enforce exact Qwen/Qwen3-8B dimensions */
);

void qwen3_engine_free(qwen3_engine_t *eng);
void qwen3_engine_reset_kv(qwen3_engine_t *eng);
void qwen3_engine_autotune_decode(qwen3_engine_t *eng);

/* Single-token forward pass at exact position `pos` */
int  qwen3_forward_single(qwen3_engine_t *eng, uint32_t token_id, int pos, int compute_logits);

/* Submits full conversation token sequence with automatic multi-turn KV prefix reuse */
int  qwen3_submit_sequence(
    qwen3_engine_t *eng,
    const uint32_t *tokens,
    int             n_tokens,
    int            *out_reused,
    int            *out_prefilled
);

/* High-level streaming generation loop with thinking-cap enforcement */
int  qwen3_generate_from_tokens(
    qwen3_engine_t         *eng,
    const uint32_t         *prompt_tokens,
    int                     n_prompt,
    int                     max_new_tokens,
    qwen3_sampler_params_t *sampler,
    int                     initial_in_think,
    qwen3_stream_cb_t       stream_cb,
    void                   *user_data,
    uint32_t               *out_gen_tokens,
    int                     max_out_cap,
    qwen3_perf_stats_t     *out_stats
);

#endif /* QWEN3_ENGINE_H */
