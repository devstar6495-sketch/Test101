#include "../include/engine.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ============================================================================
 * Blocked FP16 KV Cache Tile Addressing
 *   Layout inside each 256-token block:
 *     [layer: 0..L-1][kind: 0=K, 1=V][kv_head: 0..KVH-1][tok: 0..255][head_dim]
 * ============================================================================ */

static inline uint16_t *q3_kv_tile_ptr(
    const qwen3_engine_t *eng,
    int                   blk_idx,
    int                   layer_idx,
    int                   is_v,
    int                   kv_head
) {
    uint8_t *blk_base = eng->kv_arena.base + (size_t)blk_idx * eng->kv_block_bytes;
    size_t tile_elems = (size_t)QWEN3_KV_BLOCK_TOKENS * (size_t)eng->head_dim;
    size_t slot = (((size_t)layer_idx * 2u + (size_t)is_v) * (size_t)eng->num_kv_heads) + (size_t)kv_head;
    return (uint16_t *)blk_base + slot * tile_elems;
}

static int q3_kv_ensure_pos(qwen3_engine_t *eng, int pos) {
    if (pos < 0 || pos >= eng->max_seq_len) return -1;
    int blk = pos / QWEN3_KV_BLOCK_TOKENS;
    size_t needed = (size_t)(blk + 1) * eng->kv_block_bytes;
    return arl_vm_ensure_committed(&eng->kv_arena, needed);
}

/* ============================================================================
 * Parallel Worker Contexts & Task Callbacks
 * ============================================================================ */

typedef struct {
    const block_q4_arl_t *W;
    const int8_t         *x_qs;
    const float          *x_scales;
    float                *y;
    int                   K;
    int                   accumulate;
} q3_gemv_q4_ctx_t;

static void task_gemv_q4(void *vctx, int start, int end, int tid) {
    (void)tid;
    const q3_gemv_q4_ctx_t *c = (const q3_gemv_q4_ctx_t *)vctx;
    arl_gemv_q4_rows(c->W, c->x_qs, c->x_scales, c->y, start, end, c->K, c->accumulate);
}

typedef struct {
    const block_q4_arl_t *W;
    const int8_t         *X_qs;
    const float          *X_scales;
    float                *Y;
    int                   M;
    int                   N_stride;
    int                   K;
    int                   accumulate;
} q3_gemm_q4_ctx_t;

static void task_gemm_q4(void *vctx, int start, int end, int tid) {
    (void)tid;
    const q3_gemm_q4_ctx_t *c = (const q3_gemm_q4_ctx_t *)vctx;
    arl_gemm_q4_rows(c->W, c->X_qs, c->X_scales, c->Y, c->M, c->N_stride, start, end, c->K, c->accumulate);
}

typedef struct {
    const block_q8_0_t *W;
    const int8_t       *x_qs;
    const float        *x_scales;
    float              *y;
    int                 K;
} q3_gemv_q8_ctx_t;

static void task_gemv_q8(void *vctx, int start, int end, int tid) {
    (void)tid;
    const q3_gemv_q8_ctx_t *c = (const q3_gemv_q8_ctx_t *)vctx;
    arl_gemv_q8_rows(c->W, c->x_qs, c->x_scales, c->y, start, end, c->K);
}

typedef struct {
    float       *out;
    const float *gate_up;
    int          inter_dim;
} q3_swiglu_ctx_t;

static void task_swiglu(void *vctx, int start, int end, int tid) {
    (void)tid;
    const q3_swiglu_ctx_t *c = (const q3_swiglu_ctx_t *)vctx;
    arl_swiglu_fused(c->out, c->gate_up, start, end, c->inter_dim);
}

/*
 * Fused Per-KV-Group Attention Task (Decode):
 *   1. QK-RMSNorm + Split-Half RoPE on the 4 Q heads in group `kh` + K head `kh`
 *   2. Store K[kh] and V[kh] as FP16 into Blocked KV Cache at `pos`
 *   3. Execute Online-Softmax GQA over blocks `0 .. pos/256`
 */
typedef struct {
    qwen3_engine_t              *eng;
    const qwen3_layer_weights_t *lw;
    int                          layer_idx;
    int                          pos;
    float                       *q_base;
    float                       *k_base;
    const float                 *v_base;
    float                       *attn_out;
} q3_attn_decode_ctx_t;

static void task_attn_decode_group(void *vctx, int kh_start, int kh_end, int tid) {
    (void)tid;
    const q3_attn_decode_ctx_t *c = (const q3_attn_decode_ctx_t *)vctx;
    qwen3_engine_t *eng = c->eng;
    const int hd        = eng->head_dim;
    const int half      = hd / 2;
    const int gqa       = eng->gqa_ratio;
    const int pos       = c->pos;
    const int blk       = pos / QWEN3_KV_BLOCK_TOKENS;
    const int off_in_b  = pos % QWEN3_KV_BLOCK_TOKENS;
    const int n_blocks  = blk + 1;

    const float *cos_p = eng->rope_cos + (size_t)pos * (size_t)half;
    const float *sin_p = eng->rope_sin + (size_t)pos * (size_t)half;

    uint16_t *k_ptrs[QWEN3_KV_MAX_BLOCKS];
    uint16_t *v_ptrs[QWEN3_KV_MAX_BLOCKS];

    for (int kh = kh_start; kh < kh_end; kh++) {
        float       *q_grp = c->q_base + (size_t)(kh * gqa) * (size_t)hd;
        float       *k_hd  = c->k_base + (size_t)kh * (size_t)hd;
        const float *v_hd  = c->v_base + (size_t)kh * (size_t)hd;
        float       *o_grp = c->attn_out + (size_t)(kh * gqa) * (size_t)hd;

        arl_qknorm_rope_heads(q_grp, c->lw->q_norm, cos_p, sin_p, gqa, hd, eng->rms_eps);
        arl_qknorm_rope_heads(k_hd,  c->lw->k_norm, cos_p, sin_p, 1,   hd, eng->rms_eps);

        uint16_t *k_dst = q3_kv_tile_ptr(eng, blk, c->layer_idx, 0, kh) + (size_t)off_in_b * (size_t)hd;
        uint16_t *v_dst = q3_kv_tile_ptr(eng, blk, c->layer_idx, 1, kh) + (size_t)off_in_b * (size_t)hd;
        arl_f32_to_fp16_vec(k_hd, k_dst, (size_t)hd);
        arl_f32_to_fp16_vec(v_hd, v_dst, (size_t)hd);

        for (int b = 0; b < n_blocks; b++) {
            k_ptrs[b] = q3_kv_tile_ptr(eng, b, c->layer_idx, 0, kh);
            v_ptrs[b] = q3_kv_tile_ptr(eng, b, c->layer_idx, 1, kh);
        }

        arl_gqa_online_attention_group(
            q_grp, k_ptrs, v_ptrs, o_grp,
            pos + 1, gqa, hd, eng->attn_scale
        );
    }
}

/*
 * Batched Prefill Attention Task across KV head `kh` for chunk `m = 0..M-1`:
 *   1. QK-Norm + RoPE + FP16 KV Cache write for all M tokens in chunk
 *   2. Causal GQA online-softmax for each token `m` at `base_pos + m`
 */
typedef struct {
    qwen3_engine_t              *eng;
    const qwen3_layer_weights_t *lw;
    int                          layer_idx;
    int                          base_pos;
    int                          M;
} q3_attn_prefill_ctx_t;

static void task_attn_prefill_group(void *vctx, int kh_start, int kh_end, int tid) {
    (void)tid;
    const q3_attn_prefill_ctx_t *c = (const q3_attn_prefill_ctx_t *)vctx;
    qwen3_engine_t *eng = c->eng;
    const int hd   = eng->head_dim;
    const int half = hd / 2;
    const int gqa  = eng->gqa_ratio;
    const int M    = c->M;

    uint16_t *k_ptrs[QWEN3_KV_MAX_BLOCKS];
    uint16_t *v_ptrs[QWEN3_KV_MAX_BLOCKS];

    for (int kh = kh_start; kh < kh_end; kh++) {
        /* Step 1: Populate KV cache for all M tokens in this KV head */
        for (int m = 0; m < M; m++) {
            int pos  = c->base_pos + m;
            int blk  = pos / QWEN3_KV_BLOCK_TOKENS;
            int offb = pos % QWEN3_KV_BLOCK_TOKENS;

            float *qkv_m     = eng->pf_QKV + (size_t)m * (size_t)eng->qkv_dim;
            float *q_grp     = qkv_m + (size_t)(kh * gqa) * (size_t)hd;
            float *k_hd      = qkv_m + (size_t)eng->q_dim + (size_t)kh * (size_t)hd;
            const float *v_hd= qkv_m + (size_t)eng->q_dim + (size_t)eng->kv_dim + (size_t)kh * (size_t)hd;

            const float *cos_p = eng->rope_cos + (size_t)pos * (size_t)half;
            const float *sin_p = eng->rope_sin + (size_t)pos * (size_t)half;

            arl_qknorm_rope_heads(q_grp, c->lw->q_norm, cos_p, sin_p, gqa, hd, eng->rms_eps);
            arl_qknorm_rope_heads(k_hd,  c->lw->k_norm, cos_p, sin_p, 1,   hd, eng->rms_eps);

            uint16_t *k_dst = q3_kv_tile_ptr(eng, blk, c->layer_idx, 0, kh) + (size_t)offb * (size_t)hd;
            uint16_t *v_dst = q3_kv_tile_ptr(eng, blk, c->layer_idx, 1, kh) + (size_t)offb * (size_t)hd;
            arl_f32_to_fp16_vec(k_hd, k_dst, (size_t)hd);
            arl_f32_to_fp16_vec(v_hd, v_dst, (size_t)hd);
        }

        int max_blk = (c->base_pos + M - 1) / QWEN3_KV_BLOCK_TOKENS;
        for (int b = 0; b <= max_blk; b++) {
            k_ptrs[b] = q3_kv_tile_ptr(eng, b, c->layer_idx, 0, kh);
            v_ptrs[b] = q3_kv_tile_ptr(eng, b, c->layer_idx, 1, kh);
        }

        /* Step 2: Causal GQA attention for each token m in chunk */
        for (int m = 0; m < M; m++) {
            int pos = c->base_pos + m;
            const float *q_grp = eng->pf_QKV  + (size_t)m * (size_t)eng->qkv_dim + (size_t)(kh * gqa) * (size_t)hd;
            float       *o_grp = eng->pf_attn + (size_t)m * (size_t)eng->q_dim   + (size_t)(kh * gqa) * (size_t)hd;
            arl_gqa_online_attention_group(
                q_grp, k_ptrs, v_ptrs, o_grp,
                pos + 1, gqa, hd, eng->attn_scale
            );
        }
    }
}

/* ============================================================================
 * Engine Initialization, RoPE Precomputation & Decode Auto-Tuner
 * ============================================================================ */

int qwen3_engine_load(
    qwen3_engine_t *eng,
    const char     *q3bin_path,
    int             num_threads,
    int             pcores_only,
    int             prefetch_ssd,
    int             strict_8b
) {
    memset(eng, 0, sizeof(*eng));

    if (arl_mmap_open_readonly(q3bin_path, &eng->mmap_file, prefetch_ssd) != 0) {
        fprintf(stderr, "[qwen3] ERROR: Failed to memory-map '%s'\n", q3bin_path);
        return -1;
    }

    if (eng->mmap_file.size < sizeof(q3bin_header_t)) {
        fprintf(stderr, "[qwen3] ERROR: File too small to be a valid .q3bin\n");
        qwen3_engine_free(eng);
        return -1;
    }

    const q3bin_header_t *hdr = (const q3bin_header_t *)eng->mmap_file.data;
    if (hdr->magic != Q3BIN_MAGIC || hdr->version != Q3BIN_VERSION) {
        fprintf(stderr, "[qwen3] ERROR: Invalid .q3bin magic or version\n");
        qwen3_engine_free(eng);
        return -1;
    }
    if (hdr->total_file_bytes > eng->mmap_file.size) {
        fprintf(stderr, "[qwen3] ERROR: Truncated .q3bin file (%llu < %llu)\n",
                (unsigned long long)eng->mmap_file.size,
                (unsigned long long)hdr->total_file_bytes);
        qwen3_engine_free(eng);
        return -1;
    }

    if (strict_8b && (hdr->flags & 1u) == 0) {
        if (hdr->vocab_size        != QWEN3_VOCAB_SIZE ||
            hdr->hidden_size       != QWEN3_HIDDEN_SIZE ||
            hdr->intermediate_size != QWEN3_INTERMEDIATE_SIZE ||
            hdr->num_layers        != QWEN3_NUM_LAYERS ||
            hdr->num_q_heads       != QWEN3_NUM_Q_HEADS ||
            hdr->num_kv_heads      != QWEN3_NUM_KV_HEADS ||
            hdr->head_dim          != QWEN3_HEAD_DIM) {
            fprintf(stderr, "[qwen3] ERROR: .q3bin dimensions do not match exact Qwen/Qwen3-8B spec!\n");
            qwen3_engine_free(eng);
            return -1;
        }
    }

    eng->hdr          = hdr;
    eng->vocab_size   = (int)hdr->vocab_size;
    eng->hidden_size  = (int)hdr->hidden_size;
    eng->inter_size   = (int)hdr->intermediate_size;
    eng->num_layers   = (int)hdr->num_layers;
    eng->num_q_heads  = (int)hdr->num_q_heads;
    eng->num_kv_heads = (int)hdr->num_kv_heads;
    eng->gqa_ratio    = eng->num_q_heads / eng->num_kv_heads;
    eng->head_dim     = (int)hdr->head_dim;
    eng->q_dim        = eng->num_q_heads  * eng->head_dim;
    eng->kv_dim       = eng->num_kv_heads * eng->head_dim;
    eng->qkv_dim      = eng->q_dim + 2 * eng->kv_dim;
    eng->gate_up_dim  = 2 * eng->inter_size;
    eng->max_seq_len  = (int)hdr->max_seq_len;
    eng->rms_eps      = hdr->rms_eps;
    eng->rope_theta   = hdr->rope_theta;
    eng->attn_scale   = 1.0f / sqrtf((float)eng->head_dim);

    const uint8_t *base = (const uint8_t *)eng->mmap_file.data;
    eng->embed_tokens = (const block_q8_0_t *)(base + hdr->embed_tokens_off);
    eng->final_norm   = (const float *)(base + hdr->final_norm_off);
    eng->lm_head      = (const block_q8_0_t *)(base + hdr->lm_head_off);

    for (int l = 0; l < eng->num_layers; l++) {
        eng->layers[l].input_norm     = (const float *)(base + hdr->layers[l].input_norm_off);
        eng->layers[l].wqkv           = (const block_q4_arl_t *)(base + hdr->layers[l].wqkv_off);
        eng->layers[l].q_norm         = (const float *)(base + hdr->layers[l].q_norm_off);
        eng->layers[l].k_norm         = (const float *)(base + hdr->layers[l].k_norm_off);
        eng->layers[l].wo             = (const block_q4_arl_t *)(base + hdr->layers[l].wo_off);
        eng->layers[l].post_attn_norm = (const float *)(base + hdr->layers[l].post_attn_norm_off);
        eng->layers[l].w_gate_up      = (const block_q4_arl_t *)(base + hdr->layers[l].w_gate_up_off);
        eng->layers[l].w_down         = (const block_q4_arl_t *)(base + hdr->layers[l].w_down_off);
    }

    if (qwen3_tokenizer_init_from_blob(
            &eng->tokenizer,
            base + hdr->tokenizer_blob_off,
            hdr->tokenizer_blob_size,
            hdr->vocab_size,
            hdr->num_merges,
            hdr->tok_endoftext,
            hdr->tok_im_start,
            hdr->tok_im_end,
            hdr->tok_think_open,
            hdr->tok_think_close) != 0) {
        fprintf(stderr, "[qwen3] ERROR: Failed to initialize embedded BPE tokenizer\n");
        qwen3_engine_free(eng);
        return -1;
    }

    eng->pool = arl_pool_create(num_threads, pcores_only);
    if (!eng->pool) {
        qwen3_engine_free(eng);
        return -1;
    }
    eng->prefill_workers = arl_pool_num_threads(eng->pool);
    eng->decode_workers  = eng->prefill_workers;

    /* Precompute exact double-precision RoPE cos/sin table [max_seq_len, head_dim/2] */
    const int half = eng->head_dim / 2;
    size_t rope_elems = (size_t)eng->max_seq_len * (size_t)half;
    eng->rope_cos = (float *)arl_aligned_alloc64(rope_elems * sizeof(float));
    eng->rope_sin = (float *)arl_aligned_alloc64(rope_elems * sizeof(float));
    if (!eng->rope_cos || !eng->rope_sin) {
        qwen3_engine_free(eng);
        return -1;
    }

    double inv_freq[128];
    for (int i = 0; i < half; i++) {
        inv_freq[i] = 1.0 / pow(eng->rope_theta, (double)(2 * i) / (double)eng->head_dim);
    }
    for (int pos = 0; pos < eng->max_seq_len; pos++) {
        float *c_row = eng->rope_cos + (size_t)pos * (size_t)half;
        float *s_row = eng->rope_sin + (size_t)pos * (size_t)half;
        for (int i = 0; i < half; i++) {
            double angle = (double)pos * inv_freq[i];
            c_row[i] = (float)cos(angle);
            s_row[i] = (float)sin(angle);
        }
    }

    /* Reserve Blocked FP16 KV Cache via VirtualAlloc (0 physical RAM until first token!) */
    int max_blocks = (eng->max_seq_len + QWEN3_KV_BLOCK_TOKENS - 1) / QWEN3_KV_BLOCK_TOKENS;
    eng->kv_block_bytes = (size_t)eng->num_layers * 2u * (size_t)eng->num_kv_heads *
                          (size_t)QWEN3_KV_BLOCK_TOKENS * (size_t)eng->head_dim * sizeof(uint16_t);
    if (arl_vm_init(&eng->kv_arena, (size_t)max_blocks * eng->kv_block_bytes) != 0) {
        fprintf(stderr, "[qwen3] ERROR: VirtualAlloc reserve failed for KV cache\n");
        qwen3_engine_free(eng);
        return -1;
    }

    eng->cached_tokens = (uint32_t *)arl_aligned_alloc64((size_t)eng->max_seq_len * sizeof(uint32_t));

    /* Allocate 64-byte aligned activation workspaces */
    int max_k = (eng->inter_size > eng->hidden_size) ? eng->inter_size : eng->hidden_size;
    if (eng->q_dim > max_k) max_k = eng->q_dim;

    eng->x          = (float *)arl_aligned_alloc64((size_t)eng->hidden_size * sizeof(float));
    eng->x_norm     = (float *)arl_aligned_alloc64((size_t)eng->hidden_size * sizeof(float));
    eng->qkv        = (float *)arl_aligned_alloc64((size_t)eng->qkv_dim     * sizeof(float));
    eng->attn_out   = (float *)arl_aligned_alloc64((size_t)eng->q_dim       * sizeof(float));
    eng->gate_up    = (float *)arl_aligned_alloc64((size_t)eng->gate_up_dim * sizeof(float));
    eng->mlp_hb     = (float *)arl_aligned_alloc64((size_t)eng->inter_size  * sizeof(float));
    eng->act_qs     = (int8_t *)arl_aligned_alloc64((size_t)max_k           * sizeof(int8_t));
    eng->act_scales = (float *)arl_aligned_alloc64((size_t)(max_k / QK_BLOCK) * sizeof(float));
    eng->logits     = (float *)arl_aligned_alloc64((size_t)eng->vocab_size  * sizeof(float));

    const size_t C = QWEN3_PREFILL_CHUNK;
    eng->pf_X       = (float *)arl_aligned_alloc64(C * (size_t)eng->hidden_size * sizeof(float));
    eng->pf_X_norm  = (float *)arl_aligned_alloc64(C * (size_t)eng->hidden_size * sizeof(float));
    eng->pf_QKV     = (float *)arl_aligned_alloc64(C * (size_t)eng->qkv_dim     * sizeof(float));
    eng->pf_attn    = (float *)arl_aligned_alloc64(C * (size_t)eng->q_dim       * sizeof(float));
    eng->pf_gate_up = (float *)arl_aligned_alloc64(C * (size_t)eng->gate_up_dim * sizeof(float));
    eng->pf_hb      = (float *)arl_aligned_alloc64(C * (size_t)eng->inter_size  * sizeof(float));
    eng->pf_qs      = (int8_t *)arl_aligned_alloc64(C * (size_t)max_k           * sizeof(int8_t));
    eng->pf_scales  = (float *)arl_aligned_alloc64(C * (size_t)(max_k / QK_BLOCK) * sizeof(float));

    if (!eng->cached_tokens || !eng->x || !eng->x_norm || !eng->qkv || !eng->attn_out ||
        !eng->gate_up || !eng->mlp_hb || !eng->act_qs || !eng->act_scales || !eng->logits ||
        !eng->pf_X || !eng->pf_X_norm || !eng->pf_QKV || !eng->pf_attn ||
        !eng->pf_gate_up || !eng->pf_hb || !eng->pf_qs || !eng->pf_scales) {
        qwen3_engine_free(eng);
        return -1;
    }

    if (num_threads == 0 && !pcores_only && eng->prefill_workers > 8) {
        qwen3_engine_autotune_decode(eng);
    }

    return 0;
}

void qwen3_engine_autotune_decode(qwen3_engine_t *eng) {
    int total = arl_pool_num_threads(eng->pool);
    int pcores = arl_pool_num_pcores(eng->pool);
    if (total <= pcores || pcores <= 0) {
        eng->decode_workers = total;
        return;
    }

    int candidates[4];
    int n_cand = 0;
    candidates[n_cand++] = pcores;                     /* e.g. 8 Lion Cove P-cores */
    if (pcores + 4 < total) candidates[n_cand++] = pcores + 4;  /* +1 E-core per Skymont L2 cluster */
    if (pcores + 8 < total) candidates[n_cand++] = pcores + 8;  /* +2 E-cores per Skymont L2 cluster */
    candidates[n_cand++] = total;                      /* All 24 (8P + 16E) cores */

    /* Synthetic micro-benchmark on Layer 0 w_gate_up GEMV (largest DDR5 streaming matrix) */
    memset(eng->act_qs, 1, (size_t)eng->hidden_size);
    for (int b = 0; b < eng->hidden_size / QK_BLOCK; b++) eng->act_scales[b] = 0.01f;

    q3_gemv_q4_ctx_t gctx = {
        .W          = eng->layers[0].w_gate_up,
        .x_qs       = eng->act_qs,
        .x_scales   = eng->act_scales,
        .y          = eng->gate_up,
        .K          = eng->hidden_size,
        .accumulate = 0
    };

    /* Warm caches & thread pool once */
    arl_pool_parallel_for(eng->pool, eng->gate_up_dim, 16, total, task_gemv_q4, &gctx);

    double best_ns = 1e30;
    int    best_w  = total;

    for (int ci = 0; ci < n_cand; ci++) {
        int w = candidates[ci];
        uint64_t t0 = arl_time_ns();
        for (int rep = 0; rep < 6; rep++) {
            arl_pool_parallel_for(eng->pool, eng->gate_up_dim, 16, w, task_gemv_q4, &gctx);
        }
        double elapsed = (double)(arl_time_ns() - t0);
        if (elapsed < best_ns) {
            best_ns = elapsed;
            best_w  = w;
        }
    }
    eng->decode_workers = best_w;
}

void qwen3_engine_reset_kv(qwen3_engine_t *eng) {
    if (!eng) return;
    eng->kv_pos = 0;
    arl_vm_reset_decommit(&eng->kv_arena);
}

void qwen3_engine_free(qwen3_engine_t *eng) {
    if (!eng) return;
    arl_pool_destroy(eng->pool);
    qwen3_tokenizer_free(&eng->tokenizer);
    arl_vm_free(&eng->kv_arena);

    arl_aligned_free64(eng->rope_cos);
    arl_aligned_free64(eng->rope_sin);
    arl_aligned_free64(eng->cached_tokens);
    arl_aligned_free64(eng->x);
    arl_aligned_free64(eng->x_norm);
    arl_aligned_free64(eng->qkv);
    arl_aligned_free64(eng->attn_out);
    arl_aligned_free64(eng->gate_up);
    arl_aligned_free64(eng->mlp_hb);
    arl_aligned_free64(eng->act_qs);
    arl_aligned_free64(eng->act_scales);
    arl_aligned_free64(eng->logits);

    arl_aligned_free64(eng->pf_X);
    arl_aligned_free64(eng->pf_X_norm);
    arl_aligned_free64(eng->pf_QKV);
    arl_aligned_free64(eng->pf_attn);
    arl_aligned_free64(eng->pf_gate_up);
    arl_aligned_free64(eng->pf_hb);
    arl_aligned_free64(eng->pf_qs);
    arl_aligned_free64(eng->pf_scales);

    arl_mmap_close(&eng->mmap_file);
    memset(eng, 0, sizeof(*eng));
}

/* ============================================================================
 * Single-Token Decode Forward Pass (Memory-Bandwidth Optimal GEMV)
 * ============================================================================ */

int qwen3_forward_single(qwen3_engine_t *eng, uint32_t token_id, int pos, int compute_logits) {
    if ((int)token_id >= eng->vocab_size || q3_kv_ensure_pos(eng, pos) != 0) {
        return -1;
    }

    const int H  = eng->hidden_size;
    const int dw = eng->decode_workers;

    /* 1. Token embedding lookup (Q8_0 -> FP32) */
    const block_q8_0_t *emb_row = eng->embed_tokens + (size_t)token_id * (size_t)(H / QK_BLOCK);
    arl_dequantize_row_q8_0(emb_row, eng->x, H);

    /* 2. 36 Qwen3 Transformer Layers */
    for (int l = 0; l < eng->num_layers; l++) {
        const qwen3_layer_weights_t *lw = &eng->layers[l];

        /* Pre-Attention RMSNorm + Quantize X -> Q8 */
        arl_rmsnorm_f32(eng->x_norm, eng->x, lw->input_norm, H, eng->rms_eps);
        arl_quantize_act_q8(eng->x_norm, eng->act_qs, eng->act_scales, H);

        /* Fused QKV Projection [6144, 4096] */
        q3_gemv_q4_ctx_t qkv_ctx = {
            .W = lw->wqkv, .x_qs = eng->act_qs, .x_scales = eng->act_scales,
            .y = eng->qkv, .K = H, .accumulate = 0
        };
        arl_pool_parallel_for(eng->pool, eng->qkv_dim, 8, dw, task_gemv_q4, &qkv_ctx);

        /* Fused QK-RMSNorm + Split-Half RoPE + FP16 KV Write + Online-Softmax GQA */
        q3_attn_decode_ctx_t actx = {
            .eng       = eng,
            .lw        = lw,
            .layer_idx = l,
            .pos       = pos,
            .q_base    = eng->qkv,
            .k_base    = eng->qkv + eng->q_dim,
            .v_base    = eng->qkv + eng->q_dim + eng->kv_dim,
            .attn_out  = eng->attn_out
        };
        arl_pool_parallel_for(eng->pool, eng->num_kv_heads, 1, dw, task_attn_decode_group, &actx);

        /* Attention Output Projection wo [4096, 4096] accumulated directly into residual x */
        arl_quantize_act_q8(eng->attn_out, eng->act_qs, eng->act_scales, eng->q_dim);
        q3_gemv_q4_ctx_t wo_ctx = {
            .W = lw->wo, .x_qs = eng->act_qs, .x_scales = eng->act_scales,
            .y = eng->x, .K = eng->q_dim, .accumulate = 1
        };
        arl_pool_parallel_for(eng->pool, H, 8, dw, task_gemv_q4, &wo_ctx);

        /* Post-Attention RMSNorm + Quantize X -> Q8 */
        arl_rmsnorm_f32(eng->x_norm, eng->x, lw->post_attn_norm, H, eng->rms_eps);
        arl_quantize_act_q8(eng->x_norm, eng->act_qs, eng->act_scales, H);

        /* Fused Gate+Up Projection [24576, 4096] */
        q3_gemv_q4_ctx_t gu_ctx = {
            .W = lw->w_gate_up, .x_qs = eng->act_qs, .x_scales = eng->act_scales,
            .y = eng->gate_up,  .K = H, .accumulate = 0
        };
        arl_pool_parallel_for(eng->pool, eng->gate_up_dim, 16, dw, task_gemv_q4, &gu_ctx);

        /* Fused Vectorized SwiGLU [12288] */
        q3_swiglu_ctx_t sw_ctx = { .out = eng->mlp_hb, .gate_up = eng->gate_up, .inter_dim = eng->inter_size };
        arl_pool_parallel_for(eng->pool, eng->inter_size, 256, dw, task_swiglu, &sw_ctx);

        /* Down Projection [4096, 12288] accumulated directly into residual x */
        arl_quantize_act_q8(eng->mlp_hb, eng->act_qs, eng->act_scales, eng->inter_size);
        q3_gemv_q4_ctx_t dn_ctx = {
            .W = lw->w_down, .x_qs = eng->act_qs, .x_scales = eng->act_scales,
            .y = eng->x,     .K = eng->inter_size, .accumulate = 1
        };
        arl_pool_parallel_for(eng->pool, H, 8, dw, task_gemv_q4, &dn_ctx);
    }

    eng->cached_tokens[pos] = token_id;
    eng->kv_pos = pos + 1;

    /* 3. Final RMSNorm + Untied Q8_0 lm_head [151936, 4096] */
    if (compute_logits) {
        arl_rmsnorm_f32(eng->x_norm, eng->x, eng->final_norm, H, eng->rms_eps);
        arl_quantize_act_q8(eng->x_norm, eng->act_qs, eng->act_scales, H);

        q3_gemv_q8_ctx_t head_ctx = {
            .W = eng->lm_head, .x_qs = eng->act_qs, .x_scales = eng->act_scales,
            .y = eng->logits,  .K = H
        };
        arl_pool_parallel_for(eng->pool, eng->vocab_size, 64, eng->prefill_workers, task_gemv_q8, &head_ctx);
    }
    return 0;
}

/* ============================================================================
 * Batched Prompt Prefill Chunk (M <= 64, Compute-Optimal GEMM on all 24 Cores)
 * ============================================================================ */

static int qwen3_prefill_chunk(
    qwen3_engine_t *eng,
    const uint32_t *tokens,
    int             M,
    int             base_pos,
    int             compute_last_logits
) {
    if (M <= 0) return 0;
    if (M == 1) {
        return qwen3_forward_single(eng, tokens[0], base_pos, compute_last_logits);
    }
    if (q3_kv_ensure_pos(eng, base_pos + M - 1) != 0) return -1;

    const int H   = eng->hidden_size;
    const int pfw = eng->prefill_workers;

    /* 1. Dequantize M embeddings into pf_X [M, H] */
    for (int m = 0; m < M; m++) {
        uint32_t tid = tokens[m];
        if ((int)tid >= eng->vocab_size) return -1;
        const block_q8_0_t *emb_row = eng->embed_tokens + (size_t)tid * (size_t)(H / QK_BLOCK);
        arl_dequantize_row_q8_0(emb_row, eng->pf_X + (size_t)m * (size_t)H, H);
        eng->cached_tokens[base_pos + m] = tid;
    }

    /* 2. Batched 36 Layers */
    for (int l = 0; l < eng->num_layers; l++) {
        const qwen3_layer_weights_t *lw = &eng->layers[l];

        for (int m = 0; m < M; m++) {
            float *xm  = eng->pf_X      + (size_t)m * (size_t)H;
            float *xnm = eng->pf_X_norm + (size_t)m * (size_t)H;
            arl_rmsnorm_f32(xnm, xm, lw->input_norm, H, eng->rms_eps);
            arl_quantize_act_q8(
                xnm,
                eng->pf_qs     + (size_t)m * (size_t)H,
                eng->pf_scales + (size_t)m * (size_t)(H / QK_BLOCK),
                H
            );
        }

        q3_gemm_q4_ctx_t qkv_mm = {
            .W = lw->wqkv, .X_qs = eng->pf_qs, .X_scales = eng->pf_scales,
            .Y = eng->pf_QKV, .M = M, .N_stride = eng->qkv_dim, .K = H, .accumulate = 0
        };
        arl_pool_parallel_for(eng->pool, eng->qkv_dim, 8, pfw, task_gemm_q4, &qkv_mm);

        q3_attn_prefill_ctx_t pf_attn_ctx = {
            .eng = eng, .lw = lw, .layer_idx = l, .base_pos = base_pos, .M = M
        };
        arl_pool_parallel_for(eng->pool, eng->num_kv_heads, 1, pfw, task_attn_prefill_group, &pf_attn_ctx);

        for (int m = 0; m < M; m++) {
            arl_quantize_act_q8(
                eng->pf_attn   + (size_t)m * (size_t)eng->q_dim,
                eng->pf_qs     + (size_t)m * (size_t)eng->q_dim,
                eng->pf_scales + (size_t)m * (size_t)(eng->q_dim / QK_BLOCK),
                eng->q_dim
            );
        }

        q3_gemm_q4_ctx_t wo_mm = {
            .W = lw->wo, .X_qs = eng->pf_qs, .X_scales = eng->pf_scales,
            .Y = eng->pf_X, .M = M, .N_stride = H, .K = eng->q_dim, .accumulate = 1
        };
        arl_pool_parallel_for(eng->pool, H, 8, pfw, task_gemm_q4, &wo_mm);

        for (int m = 0; m < M; m++) {
            float *xm  = eng->pf_X      + (size_t)m * (size_t)H;
            float *xnm = eng->pf_X_norm + (size_t)m * (size_t)H;
            arl_rmsnorm_f32(xnm, xm, lw->post_attn_norm, H, eng->rms_eps);
            arl_quantize_act_q8(
                xnm,
                eng->pf_qs     + (size_t)m * (size_t)H,
                eng->pf_scales + (size_t)m * (size_t)(H / QK_BLOCK),
                H
            );
        }

        q3_gemm_q4_ctx_t gu_mm = {
            .W = lw->w_gate_up, .X_qs = eng->pf_qs, .X_scales = eng->pf_scales,
            .Y = eng->pf_gate_up, .M = M, .N_stride = eng->gate_up_dim, .K = H, .accumulate = 0
        };
        arl_pool_parallel_for(eng->pool, eng->gate_up_dim, 16, pfw, task_gemm_q4, &gu_mm);

        for (int m = 0; m < M; m++) {
            arl_swiglu_fused(
                eng->pf_hb      + (size_t)m * (size_t)eng->inter_size,
                eng->pf_gate_up + (size_t)m * (size_t)eng->gate_up_dim,
                0, eng->inter_size, eng->inter_size
            );
            arl_quantize_act_q8(
                eng->pf_hb     + (size_t)m * (size_t)eng->inter_size,
                eng->pf_qs     + (size_t)m * (size_t)eng->inter_size,
                eng->pf_scales + (size_t)m * (size_t)(eng->inter_size / QK_BLOCK),
                eng->inter_size
            );
        }

        q3_gemm_q4_ctx_t dn_mm = {
            .W = lw->w_down, .X_qs = eng->pf_qs, .X_scales = eng->pf_scales,
            .Y = eng->pf_X, .M = M, .N_stride = H, .K = eng->inter_size, .accumulate = 1
        };
        arl_pool_parallel_for(eng->pool, H, 8, pfw, task_gemm_q4, &dn_mm);
    }

    eng->kv_pos = base_pos + M;

    /* 3. Compute lm_head ONLY for the final prompt token (M - 1) */
    if (compute_last_logits) {
        const float *x_last = eng->pf_X + (size_t)(M - 1) * (size_t)H;
        arl_rmsnorm_f32(eng->x_norm, x_last, eng->final_norm, H, eng->rms_eps);
        arl_quantize_act_q8(eng->x_norm, eng->act_qs, eng->act_scales, H);

        q3_gemv_q8_ctx_t head_ctx = {
            .W = eng->lm_head, .x_qs = eng->act_qs, .x_scales = eng->act_scales,
            .y = eng->logits,  .K = H
        };
        arl_pool_parallel_for(eng->pool, eng->vocab_size, 64, pfw, task_gemv_q8, &head_ctx);
    }
    return 0;
}

/* ============================================================================
 * Multi-Turn Sequence Submission & Streaming Generation Loop
 * ============================================================================ */

int qwen3_submit_sequence(
    qwen3_engine_t *eng,
    const uint32_t *tokens,
    int             n_tokens,
    int            *out_reused,
    int            *out_prefilled
) {
    if (!eng || !tokens || n_tokens <= 0 || n_tokens >= eng->max_seq_len) return -1;

    /* Match longest common prefix against existing KV cache */
    int max_lcp = (eng->kv_pos < n_tokens - 1) ? eng->kv_pos : (n_tokens - 1);
    int lcp = 0;
    while (lcp < max_lcp && eng->cached_tokens[lcp] == tokens[lcp]) {
        lcp++;
    }
    eng->kv_pos = lcp;

    int rem = n_tokens - lcp;
    int cur = lcp;
    while (rem > 0) {
        int chunk = (rem > QWEN3_PREFILL_CHUNK) ? QWEN3_PREFILL_CHUNK : rem;
        int is_last = (rem == chunk);
        if (qwen3_prefill_chunk(eng, tokens + cur, chunk, cur, is_last) != 0) {
            return -1;
        }
        cur += chunk;
        rem -= chunk;
    }

    if (out_reused)    *out_reused    = lcp;
    if (out_prefilled) *out_prefilled = n_tokens - lcp;
    return 0;
}

int qwen3_generate_from_tokens(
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
) {
    qwen3_perf_stats_t stats;
    memset(&stats, 0, sizeof(stats));
    stats.prompt_tokens = n_prompt;

    double t_pf0 = arl_time_ms();
    int reused = 0, prefilled = 0;
    if (qwen3_submit_sequence(eng, prompt_tokens, n_prompt, &reused, &prefilled) != 0) {
        return -1;
    }
    stats.prefill_ms       = arl_time_ms() - t_pf0;
    stats.reused_kv_tokens = reused;
    stats.prefilled_tokens = prefilled;
    if (stats.prefill_ms > 0.0) {
        stats.prefill_tok_s = ((double)prefilled * 1000.0) / stats.prefill_ms;
    }

    int in_think = initial_in_think;
    int think_used = 0;
    int gen_count  = 0;

    /* Forced close sequence if thinking budget is exhausted: </think> + "\n\n" */
    uint32_t forced_queue[4];
    int      forced_head = 0, forced_len = 0;

    double t_dec0 = arl_time_ms();

    for (int step = 0; step < max_new_tokens && eng->kv_pos < eng->max_seq_len - 1; step++) {
        uint32_t next_tok;

        if (forced_head < forced_len) {
            next_tok = forced_queue[forced_head++];
        } else {
            next_tok = qwen3_sample_token(
                sampler,
                eng->logits,
                eng->vocab_size,
                eng->cached_tokens,
                eng->kv_pos
            );
        }

        if (next_tok == eng->tokenizer.tok_im_end || next_tok == eng->tokenizer.tok_endoftext) {
            /* Commit stop token in conversation history if caller continues, or break */
            break;
        }

        if (next_tok == eng->tokenizer.tok_think_open) {
            in_think = 1;
        }

        if (in_think) {
            stats.thinking_tokens++;
            think_used++;
        }

        uint16_t plen = 0;
        const uint8_t *pbytes = qwen3_tokenizer_decode(&eng->tokenizer, next_tok, &plen);

        if (out_gen_tokens && gen_count < max_out_cap) {
            out_gen_tokens[gen_count] = next_tok;
        }
        gen_count++;

        if (stream_cb) {
            if (stream_cb(next_tok, pbytes, plen, in_think, user_data) != 0) {
                break;
            }
        }

        if (next_tok == eng->tokenizer.tok_think_close) {
            in_think = 0;
        } else if (in_think && sampler->max_thinking_tokens > 0 &&
                   think_used >= sampler->max_thinking_tokens && forced_head >= forced_len) {
            /* Gracefully cap thinking trace: emit </think> followed by newline */
            forced_head = 0;
            forced_len  = 0;
            forced_queue[forced_len++] = eng->tokenizer.tok_think_close;
            int32_t nl_tok = eng->tokenizer.byte_tokens['\n'];
            if (nl_tok >= 0) forced_queue[forced_len++] = (uint32_t)nl_tok;
        }

        /* Advance Transformer KV state unless this is the final requested token */
        if (step + 1 < max_new_tokens && eng->kv_pos < eng->max_seq_len - 1) {
            if (qwen3_forward_single(eng, next_tok, eng->kv_pos, 1) != 0) {
                return -1;
            }
        }
    }

    stats.decode_ms        = arl_time_ms() - t_dec0;
    stats.generated_tokens = gen_count;
    if (stats.decode_ms > 0.0 && gen_count > 1) {
        /* Note: token 0 was sampled from prefill logits; (gen_count - 1) full decode steps ran */
        stats.decode_tok_s = ((double)(gen_count - 1) * 1000.0) / stats.decode_ms;
    }

    if (out_stats) *out_stats = stats;
    return gen_count;
}
