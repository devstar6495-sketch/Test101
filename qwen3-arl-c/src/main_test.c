#include "../include/engine.h"
#include "../include/packer.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if defined(_WIN32)
#include <direct.h>
#define MAKE_DIR(p) _mkdir(p)
#define RM_DIR(p)   _rmdir(p)
#else
#include <sys/stat.h>
#include <unistd.h>
#define MAKE_DIR(p) mkdir(p, 0755)
#define RM_DIR(p)   rmdir(p)
#endif

static int g_failures = 0;

#define TEST_ASSERT(cond, msg) do { \
    if (!(cond)) { \
        fprintf(stderr, "  [FAIL] %s (line %d): %s\n", __func__, __LINE__, msg); \
        g_failures++; \
        return; \
    } \
} while (0)

static float frand_sym(uint64_t *st) {
    *st = (*st * 6364136223846793005ULL) + 1442695040888963407ULL;
    uint32_t u = (uint32_t)(*st >> 32);
    return ((float)(u & 0xFFFFFFu) / 8388608.0f) - 1.0f;
}

static uint16_t f32_to_bf16_scalar(float x) {
    uint32_t u;
    memcpy(&u, &x, 4);
    uint32_t rounding_bias = ((u >> 16) & 1u) + 0x7FFFu;
    return (uint16_t)((u + rounding_bias) >> 16);
}

/* ============================================================================
 * 1. Struct Layout & Cache-Line Row Alignment Checks
 * ============================================================================ */
static void test_alignment_invariants(void) {
    TEST_ASSERT(sizeof(block_q4_arl_t) == 18, "block_q4_arl_t must be 18 bytes");
    TEST_ASSERT(sizeof(block_q8_0_t)   == 34, "block_q8_0_t must be 34 bytes");

    size_t q4_row_4096  = (QWEN3_HIDDEN_SIZE / QK_BLOCK) * sizeof(block_q4_arl_t);
    size_t q4_row_12288 = (QWEN3_INTERMEDIATE_SIZE / QK_BLOCK) * sizeof(block_q4_arl_t);
    size_t q8_row_4096  = (QWEN3_HIDDEN_SIZE / QK_BLOCK) * sizeof(block_q8_0_t);

    TEST_ASSERT(q4_row_4096  % 64 == 0, "K=4096 Q4 row must be 64B cache-line aligned");
    TEST_ASSERT(q4_row_12288 % 64 == 0, "K=12288 Q4 row must be 64B cache-line aligned");
    TEST_ASSERT(q8_row_4096  % 64 == 0, "K=4096 Q8 row must be 64B cache-line aligned");
    printf("  [PASS] Struct sizes & 64-byte cache-line row invariants\n");
}

/* ============================================================================
 * 2. FP16 (F16C) & BF16 (AVX-NE-CONVERT) Round-Trip Tests
 * ============================================================================ */
static void test_half_conversions(void) {
    uint64_t rng = 101;
    float src[259], out_fp16[259], out_bf16[259];
    uint16_t h16[259], bf16[259];

    for (int i = 0; i < 259; i++) {
        src[i]  = frand_sym(&rng) * 12.5f;
        bf16[i] = f32_to_bf16_scalar(src[i]);
    }
    arl_f32_to_fp16_vec(src, h16, 259);
    arl_fp16_to_f32_vec(h16, out_fp16, 259);
    arl_bf16_to_f32_vec(bf16, out_bf16, 259);

    for (int i = 0; i < 259; i++) {
        TEST_ASSERT(fabsf(src[i] - out_fp16[i]) < 0.02f, "FP16 vector round-trip error");
        TEST_ASSERT(fabsf(src[i] - out_bf16[i]) < 0.12f, "BF16 vector round-trip error");
    }
    printf("  [PASS] FP16 (F16C) & BF16 (AVX-NE-CONVERT) vector conversions\n");
}

/* ============================================================================
 * 3. Activation Quantization + Q4_ARL / Q8_0 GEMV & GEMM vs Scalar Reference
 * ============================================================================ */
static void test_vnni_gemv_gemm_kernels(void) {
    const int K = 512;
    const int N = 37; /* Non-multiple of 4 to exercise tail rows */
    const int M = 11; /* Non-multiple of 4 to exercise batched GEMM tail tokens */
    const int nb = K / QK_BLOCK;

    uint64_t rng = 2026;
    float *W_f32      = (float *)arl_aligned_alloc64((size_t)N * K * sizeof(float));
    float *W_deq_q4   = (float *)arl_aligned_alloc64((size_t)N * K * sizeof(float));
    float *W_deq_q8   = (float *)arl_aligned_alloc64((size_t)N * K * sizeof(float));
    block_q4_arl_t *Wq4 = (block_q4_arl_t *)arl_aligned_alloc64((size_t)N * nb * sizeof(block_q4_arl_t));
    block_q8_0_t   *Wq8 = (block_q8_0_t *)arl_aligned_alloc64((size_t)N * nb * sizeof(block_q8_0_t));

    float  *X_f32    = (float *)arl_aligned_alloc64((size_t)M * K * sizeof(float));
    int8_t *X_qs     = (int8_t *)arl_aligned_alloc64((size_t)M * K * sizeof(int8_t));
    float  *X_scales = (float *)arl_aligned_alloc64((size_t)M * nb * sizeof(float));

    float *Y_gemv_q4 = (float *)arl_aligned_alloc64((size_t)N * sizeof(float));
    float *Y_gemv_q8 = (float *)arl_aligned_alloc64((size_t)N * sizeof(float));
    float *Y_gemm_q4 = (float *)arl_aligned_alloc64((size_t)M * N * sizeof(float));

    for (int i = 0; i < N * K; i++) W_f32[i] = frand_sym(&rng) * 0.5f;
    for (int i = 0; i < M * K; i++) X_f32[i] = frand_sym(&rng) * 1.5f;

    for (int r = 0; r < N; r++) {
        arl_quantize_row_q4_arl(W_f32 + r * K, Wq4 + r * nb, K);
        arl_quantize_row_q8_0  (W_f32 + r * K, Wq8 + r * nb, K);
        arl_dequantize_row_q4_arl(Wq4 + r * nb, W_deq_q4 + r * K, K);
        arl_dequantize_row_q8_0  (Wq8 + r * nb, W_deq_q8 + r * K, K);
    }

    for (int m = 0; m < M; m++) {
        arl_quantize_act_q8(X_f32 + m * K, X_qs + m * K, X_scales + m * nb, K);
    }

    /* Verify lane ordering of arl_quantize_act_q8 on m=0 */
    for (int b = 0; b < nb; b++) {
        float sc = X_scales[b];
        for (int j = 0; j < QK_BLOCK; j++) {
            float recon = (float)X_qs[b * QK_BLOCK + j] * sc;
            TEST_ASSERT(fabsf(recon - X_f32[b * QK_BLOCK + j]) <= sc + 1e-5f,
                        "arl_quantize_act_q8 lane permutation mismatch");
        }
    }

    /* Compare GEMV Q4 & GEMV Q8 against exact dequantized Weight * quantized Act scalar sum */
    arl_gemv_q4_rows(Wq4, X_qs, X_scales, Y_gemv_q4, 0, N, K, 0);
    arl_gemv_q8_rows(Wq8, X_qs, X_scales, Y_gemv_q8, 0, N, K);

    for (int r = 0; r < N; r++) {
        float ref_q4 = 0.0f, ref_q8 = 0.0f;
        for (int b = 0; b < nb; b++) {
            float sx = X_scales[b];
            for (int j = 0; j < QK_BLOCK; j++) {
                float x_val = (float)X_qs[b * QK_BLOCK + j] * sx;
                ref_q4 += W_deq_q4[r * K + b * QK_BLOCK + j] * x_val;
                ref_q8 += W_deq_q8[r * K + b * QK_BLOCK + j] * x_val;
            }
        }
        TEST_ASSERT(fabsf(Y_gemv_q4[r] - ref_q4) < 1e-3f, "GEMV Q4 mismatch vs scalar dequant ref");
        TEST_ASSERT(fabsf(Y_gemv_q8[r] - ref_q8) < 1e-3f, "GEMV Q8 mismatch vs scalar dequant ref");
    }

    /* Compare Batched GEMM Q4 [M=11, N=37] against M calls to GEMV Q4 */
    arl_gemm_q4_rows(Wq4, X_qs, X_scales, Y_gemm_q4, M, N, 0, N, K, 0);
    for (int m = 0; m < M; m++) {
        arl_gemv_q4_rows(Wq4, X_qs + m * K, X_scales + m * nb, Y_gemv_q4, 0, N, K, 0);
        for (int r = 0; r < N; r++) {
            TEST_ASSERT(fabsf(Y_gemm_q4[m * N + r] - Y_gemv_q4[r]) < 1e-4f,
                        "Batched GEMM Q4 diverged from GEMV Q4");
        }
    }

    arl_aligned_free64(W_f32);
    arl_aligned_free64(W_deq_q4);
    arl_aligned_free64(W_deq_q8);
    arl_aligned_free64(Wq4);
    arl_aligned_free64(Wq8);
    arl_aligned_free64(X_f32);
    arl_aligned_free64(X_qs);
    arl_aligned_free64(X_scales);
    arl_aligned_free64(Y_gemv_q4);
    arl_aligned_free64(Y_gemv_q8);
    arl_aligned_free64(Y_gemm_q4);

    printf("  [PASS] AVX-VNNI-INT8 Q4_ARL & Q8_0 GEMV/GEMM exactness vs scalar reference\n");
}

/* ============================================================================
 * 4. Multi-Block Online-Softmax GQA Attention vs Naive 2-Pass Softmax
 * ============================================================================ */
static void test_blocked_gqa_online_softmax(void) {
    const int seq_len   = 600; /* Spans 3 blocks of 256 tokens (256 + 256 + 88) */
    const int gqa_ratio = 4;
    const int head_dim  = 128;
    const float scale   = 1.0f / sqrtf(128.0f);
    uint64_t rng        = 777;

    float q_grp[4 * 128];
    float out_arl[4 * 128];
    float out_ref[4 * 128];

    uint16_t *k_blocks[3], *v_blocks[3];
    for (int b = 0; b < 3; b++) {
        k_blocks[b] = (uint16_t *)arl_aligned_alloc64(256 * 128 * sizeof(uint16_t));
        v_blocks[b] = (uint16_t *)arl_aligned_alloc64(256 * 128 * sizeof(uint16_t));
    }

    float *K_f32 = (float *)malloc((size_t)seq_len * 128 * sizeof(float));
    float *V_f32 = (float *)malloc((size_t)seq_len * 128 * sizeof(float));

    for (int i = 0; i < 4 * 128; i++) q_grp[i] = frand_sym(&rng);
    for (int t = 0; t < seq_len; t++) {
        int b   = t / 256;
        int off = t % 256;
        for (int d = 0; d < 128; d++) {
            float kv = frand_sym(&rng);
            float vv = frand_sym(&rng);
            uint16_t kh = arl_f32_to_fp16(kv);
            uint16_t vh = arl_f32_to_fp16(vv);
            k_blocks[b][off * 128 + d] = kh;
            v_blocks[b][off * 128 + d] = vh;
            K_f32[t * 128 + d] = arl_fp16_to_f32(kh);
            V_f32[t * 128 + d] = arl_fp16_to_f32(vh);
        }
    }

    arl_gqa_online_attention_group(q_grp, k_blocks, v_blocks, out_arl, seq_len, gqa_ratio, head_dim, scale);

    /* Naive 2-pass softmax reference */
    float scores[600];
    for (int r = 0; r < gqa_ratio; r++) {
        float mx = -1e30f;
        for (int t = 0; t < seq_len; t++) {
            float dot = 0.0f;
            for (int d = 0; d < 128; d++) dot += q_grp[r * 128 + d] * K_f32[t * 128 + d];
            scores[t] = dot * scale;
            if (scores[t] > mx) mx = scores[t];
        }
        float sum = 0.0f;
        for (int t = 0; t < seq_len; t++) {
            scores[t] = expf(scores[t] - mx);
            sum += scores[t];
        }
        for (int d = 0; d < 128; d++) {
            float acc = 0.0f;
            for (int t = 0; t < seq_len; t++) acc += (scores[t] / sum) * V_f32[t * 128 + d];
            out_ref[r * 128 + d] = acc;
            TEST_ASSERT(fabsf(out_arl[r * 128 + d] - out_ref[r * 128 + d]) < 1e-4f,
                        "Blocked GQA online-softmax mismatch vs 2-pass reference");
        }
    }

    for (int b = 0; b < 3; b++) {
        arl_aligned_free64(k_blocks[b]);
        arl_aligned_free64(v_blocks[b]);
    }
    free(K_f32);
    free(V_f32);
    printf("  [PASS] Multi-block FP16 GQA online-softmax attention (seq_len=600 across 3 blocks)\n");
}

/* ============================================================================
 * 5. End-to-End Synthetic Multi-Shard .safetensors + tokenizer.json -> .q3bin
 *    -> Multi-Threaded Batched Prefill vs Single-Step Decode + KV Prefix Reuse
 * ============================================================================ */

typedef struct {
    const char *name;
    int         ndim;
    uint64_t    s0;
    uint64_t    s1;
    uint64_t    elem_count;
} synth_tensor_desc_t;

static int write_synth_safetensors_shard(
    const char                *path,
    const synth_tensor_desc_t *descs,
    int                        n_descs,
    uint64_t                  *rng
) {
    char hdr_json[16384];
    size_t pos = 0;
    pos += (size_t)snprintf(hdr_json + pos, sizeof(hdr_json) - pos, "{");

    uint64_t data_off = 0;
    for (int i = 0; i < n_descs; i++) {
        uint64_t bytes = descs[i].elem_count * 2ULL; /* BF16 */
        if (descs[i].ndim == 1) {
            pos += (size_t)snprintf(
                hdr_json + pos, sizeof(hdr_json) - pos,
                "%s\"%s\":{\"dtype\":\"BF16\",\"shape\":[%llu],\"data_offsets\":[%llu,%llu]}",
                (i > 0) ? "," : "", descs[i].name,
                (unsigned long long)descs[i].s0,
                (unsigned long long)data_off,
                (unsigned long long)(data_off + bytes)
            );
        } else {
            pos += (size_t)snprintf(
                hdr_json + pos, sizeof(hdr_json) - pos,
                "%s\"%s\":{\"dtype\":\"BF16\",\"shape\":[%llu,%llu],\"data_offsets\":[%llu,%llu]}",
                (i > 0) ? "," : "", descs[i].name,
                (unsigned long long)descs[i].s0,
                (unsigned long long)descs[i].s1,
                (unsigned long long)data_off,
                (unsigned long long)(data_off + bytes)
            );
        }
        data_off += bytes;
    }
    pos += (size_t)snprintf(hdr_json + pos, sizeof(hdr_json) - pos, "}");
    while (pos % 8 != 0) hdr_json[pos++] = ' ';

    FILE *fp = fopen(path, "wb");
    if (!fp) return -1;
    uint64_t hlen = (uint64_t)pos;
    fwrite(&hlen, 8, 1, fp);
    fwrite(hdr_json, 1, pos, fp);

    for (int i = 0; i < n_descs; i++) {
        uint16_t *bf = (uint16_t *)malloc((size_t)descs[i].elem_count * sizeof(uint16_t));
        int is_norm = (strstr(descs[i].name, "norm") != NULL);
        for (uint64_t e = 0; e < descs[i].elem_count; e++) {
            float v = is_norm ? (1.0f + 0.05f * frand_sym(rng)) : (0.08f * frand_sym(rng));
            bf[e] = f32_to_bf16_scalar(v);
        }
        fwrite(bf, sizeof(uint16_t), (size_t)descs[i].elem_count, fp);
        free(bf);
    }
    fclose(fp);
    return 0;
}

static void gpt2_byte_to_utf8(uint8_t b, char out[8]) {
    int direct = (b >= 33 && b <= 126) || (b >= 161 && b <= 172) || (b >= 174 && b <= 255);
    uint32_t cp = 0;
    if (direct) {
        cp = b;
    } else {
        int idx = 0;
        for (int k = 0; k < (int)b; k++) {
            int kd = (k >= 33 && k <= 126) || (k >= 161 && k <= 172) || (k >= 174 && k <= 255);
            if (!kd) idx++;
        }
        cp = 256u + (uint32_t)idx;
    }
    if (cp == '"' || cp == '\\') {
        snprintf(out, 8, "\\%c", (char)cp);
    } else {
        snprintf(out, 8, "\\u%04x", cp);
    }
}

static int write_synth_tokenizer_json(const char *path) {
    FILE *fp = fopen(path, "wb");
    if (!fp) return -1;

    fprintf(fp, "{\n  \"model\": {\n    \"vocab\": {\n");
    for (int b = 0; b < 256; b++) {
        char esc[8];
        gpt2_byte_to_utf8((uint8_t)b, esc);
        fprintf(fp, "      \"%s\": %d,\n", esc, b);
    }
    /* Merged tokens 256..259 ("he", "ll", "hell", "o ") */
    fprintf(fp, "      \"he\": 256,\n");
    fprintf(fp, "      \"ll\": 257,\n");
    fprintf(fp, "      \"hell\": 258,\n");
    fprintf(fp, "      \"\\u0120world\": 259,\n");
    fprintf(fp, "      \"\\u0120w\": 260,\n");
    fprintf(fp, "      \"\\u0120wo\": 261,\n");
    fprintf(fp, "      \"\\u0120wor\": 262,\n");
    fprintf(fp, "      \"\\u0120worl\": 263\n");
    fprintf(fp, "    },\n");

    /* Mix tuple-format and string-format merges to test both Hugging Face schemas! */
    fprintf(fp, "    \"merges\": [\n");
    fprintf(fp, "      [\"h\", \"e\"],\n");
    fprintf(fp, "      \"l l\",\n");
    fprintf(fp, "      [\"he\", \"ll\"],\n");
    fprintf(fp, "      [\"\\u0120\", \"w\"],\n");
    fprintf(fp, "      \"\\u0120w o\",\n");
    fprintf(fp, "      [\"\\u0120wo\", \"r\"],\n");
    fprintf(fp, "      \"\\u0120wor l\",\n");
    fprintf(fp, "      [\"\\u0120worl\", \"d\"]\n");
    fprintf(fp, "    ]\n  },\n");

    fprintf(fp, "  \"added_tokens\": [\n");
    fprintf(fp, "    {\"id\": 300, \"content\": \"<|endoftext|>\", \"special\": true},\n");
    fprintf(fp, "    {\"id\": 301, \"content\": \"<|im_start|>\", \"special\": true},\n");
    fprintf(fp, "    {\"id\": 302, \"content\": \"<|im_end|>\", \"special\": true},\n");
    fprintf(fp, "    {\"id\": 303, \"content\": \"<think>\", \"special\": true},\n");
    fprintf(fp, "    {\"id\": 304, \"content\": \"</think>\", \"special\": true}\n");
    fprintf(fp, "  ]\n}\n");

    fclose(fp);
    return 0;
}

static void test_end_to_end_pipeline(void) {
    const char *tmp_dir   = "q3_test_tmp_hf";
    const char *s1_path   = "q3_test_tmp_hf/model-00001-of-00002.safetensors";
    const char *s2_path   = "q3_test_tmp_hf/model-00002-of-00002.safetensors";
    const char *tok_path  = "q3_test_tmp_hf/tokenizer.json";
    const char *q3_path   = "q3_test_tmp_hf/synth.q3bin";

    MAKE_DIR(tmp_dir);

    /*
     * Miniature Qwen3 architecture with EXACT head_dim=128 & GQA 4:1 ratio (8Q / 2KV)
     * and vocab=320 (with unused padding slots 264..299 & 305..319, just like Qwen3-8B!)
     */
    qwen3_pack_spec_t spec;
    memset(&spec, 0, sizeof(spec));
    spec.vocab_size        = 320;
    spec.hidden_size       = 256;
    spec.intermediate_size = 512;
    spec.num_layers        = 2;
    spec.num_q_heads       = 8;
    spec.num_kv_heads      = 2;
    spec.head_dim          = 128;
    spec.max_seq_len       = 1024;
    spec.rms_eps           = 1e-6f;
    spec.rope_theta        = 1000000.0;
    spec.tok_endoftext     = 300;
    spec.tok_im_start      = 301;
    spec.tok_im_end        = 302;
    spec.tok_think_open    = 303;
    spec.tok_think_close   = 304;
    spec.flags             = 1u; /* mark test model */

    uint64_t rng = 424242;

    synth_tensor_desc_t shard1[] = {
        { "model.embed_tokens.weight",                        2, 320,  256, 320 * 256 },
        { "model.layers.0.input_layernorm.weight",            1, 256,    0, 256 },
        { "model.layers.0.self_attn.q_proj.weight",           2, 1024, 256, 1024 * 256 },
        { "model.layers.0.self_attn.k_proj.weight",           2, 256,  256, 256 * 256 },
        { "model.layers.0.self_attn.v_proj.weight",           2, 256,  256, 256 * 256 },
        { "model.layers.0.self_attn.q_norm.weight",           1, 128,    0, 128 },
        { "model.layers.0.self_attn.k_norm.weight",           1, 128,    0, 128 },
        { "model.layers.0.self_attn.o_proj.weight",           2, 256, 1024, 256 * 1024 },
        { "model.layers.0.post_attention_layernorm.weight",   1, 256,    0, 256 },
        { "model.layers.0.mlp.gate_proj.weight",              2, 512,  256, 512 * 256 },
        { "model.layers.0.mlp.up_proj.weight",                2, 512,  256, 512 * 256 },
        { "model.layers.0.mlp.down_proj.weight",              2, 256,  512, 256 * 512 }
    };

    synth_tensor_desc_t shard2[] = {
        { "model.layers.1.input_layernorm.weight",            1, 256,    0, 256 },
        { "model.layers.1.self_attn.q_proj.weight",           2, 1024, 256, 1024 * 256 },
        { "model.layers.1.self_attn.k_proj.weight",           2, 256,  256, 256 * 256 },
        { "model.layers.1.self_attn.v_proj.weight",           2, 256,  256, 256 * 256 },
        { "model.layers.1.self_attn.q_norm.weight",           1, 128,    0, 128 },
        { "model.layers.1.self_attn.k_norm.weight",           1, 128,    0, 128 },
        { "model.layers.1.self_attn.o_proj.weight",           2, 256, 1024, 256 * 1024 },
        { "model.layers.1.post_attention_layernorm.weight",   1, 256,    0, 256 },
        { "model.layers.1.mlp.gate_proj.weight",              2, 512,  256, 512 * 256 },
        { "model.layers.1.mlp.up_proj.weight",                2, 512,  256, 512 * 256 },
        { "model.layers.1.mlp.down_proj.weight",              2, 256,  512, 256 * 512 },
        { "model.norm.weight",                                1, 256,    0, 256 },
        { "lm_head.weight",                                   2, 320,  256, 320 * 256 }
    };

    TEST_ASSERT(write_synth_safetensors_shard(s1_path, shard1, (int)(sizeof(shard1)/sizeof(shard1[0])), &rng) == 0,
                "Failed writing synthetic shard 1");
    TEST_ASSERT(write_synth_safetensors_shard(s2_path, shard2, (int)(sizeof(shard2)/sizeof(shard2[0])), &rng) == 0,
                "Failed writing synthetic shard 2");
    TEST_ASSERT(write_synth_tokenizer_json(tok_path) == 0, "Failed writing synthetic tokenizer.json");

    TEST_ASSERT(qwen3_pack_hf_to_q3bin(tmp_dir, q3_path, &spec, 4, 0) == 0,
                "qwen3_pack_hf_to_q3bin failed on multi-shard input");

    qwen3_engine_t eng;
    TEST_ASSERT(qwen3_engine_load(&eng, q3_path, 4, 0, 0, 1) == 0, "qwen3_engine_load failed");

    /* Verify BPE merges + Special Tokens + Single-Digit Pre-Tokenization + Round-Trip */
    const char *sample = "<|im_start|>user\nhello world 2026!<|im_end|>\n<|im_start|>assistant\n<think>\n";
    uint32_t toks[128];
    int n_toks = qwen3_tokenizer_encode(&eng.tokenizer, sample, strlen(sample), 1, toks, 128);
    TEST_ASSERT(n_toks > 8, "Tokenizer produced too few tokens");
    TEST_ASSERT(toks[0] == 301, "Expected <|im_start|> (301) as token 0");
    TEST_ASSERT(toks[n_toks - 2] == 303, "Expected <think> (303) near end");

    /* Verify "hell" (258) and " world" (259) merged properly */
    int saw_hell = 0, saw_world = 0;
    char roundtrip[256];
    size_t rt_len = 0;
    for (int i = 0; i < n_toks; i++) {
        if (toks[i] == 258) saw_hell  = 1;
        if (toks[i] == 259) saw_world = 1;
        uint16_t pl = 0;
        const uint8_t *pb = qwen3_tokenizer_decode(&eng.tokenizer, toks[i], &pl);
        memcpy(roundtrip + rt_len, pb, pl);
        rt_len += pl;
    }
    roundtrip[rt_len] = '\0';
    TEST_ASSERT(saw_hell && saw_world, "BPE failed to apply string+tuple merge rules");
    TEST_ASSERT(strcmp(roundtrip, sample) == 0, "Lossless UTF-8 decode(encode(s)) == s failed");

    /*
     * CRITICAL INVARIANT:
     * Batched Prefill (qwen3_submit_sequence over n_toks) MUST produce the EXACT same
     * final logits as sequential token-by-token qwen3_forward_single(pos=0..n_toks-1)!
     */
    float logits_seq[320], logits_batch[320];
    qwen3_engine_reset_kv(&eng);
    for (int p = 0; p < n_toks; p++) {
        TEST_ASSERT(qwen3_forward_single(&eng, toks[p], p, p == n_toks - 1) == 0, "Sequential forward failed");
    }
    memcpy(logits_seq, eng.logits, 320 * sizeof(float));

    qwen3_engine_reset_kv(&eng);
    int reused = 0, prefilled = 0;
    TEST_ASSERT(qwen3_submit_sequence(&eng, toks, n_toks, &reused, &prefilled) == 0, "Batched prefill failed");
    TEST_ASSERT(reused == 0 && prefilled == n_toks, "Initial prefill token count mismatch");
    memcpy(logits_batch, eng.logits, 320 * sizeof(float));

    float max_logit_diff = 0.0f;
    for (int i = 0; i < 320; i++) {
        float d = fabsf(logits_seq[i] - logits_batch[i]);
        if (d > max_logit_diff) max_logit_diff = d;
    }
    TEST_ASSERT(max_logit_diff < 1e-4f, "Batched GEMM prefill logits diverged from sequential GEMV decode!");

    /* Verify Multi-Turn KV Prefix Reuse + Thinking-Budget Graceful Cap */
    qwen3_sampler_params_t samp;
    qwen3_sampler_init_defaults(&samp, 1, 12345);
    samp.temperature         = 0.0f; /* deterministic greedy */
    samp.max_thinking_tokens = 3;    /* force </think> after 3 thinking tokens */

    uint32_t gen_out[16];
    qwen3_perf_stats_t stats;
    int n_gen = qwen3_generate_from_tokens(
        &eng, toks, n_toks, 8, &samp, 1, NULL, NULL, gen_out, 16, &stats
    );
    TEST_ASSERT(n_gen == 8, "Expected 8 generated tokens");
    TEST_ASSERT(stats.reused_kv_tokens == n_toks - 1, "Expected multi-turn KV prefix reuse on repeated submit");

    int saw_think_close = 0;
    for (int i = 0; i < n_gen; i++) {
        if (gen_out[i] == 304) saw_think_close = 1;
    }
    TEST_ASSERT(saw_think_close, "Thinking-token cap failed to inject </think> (304)");

    qwen3_engine_free(&eng);

    remove(q3_path);
    remove(tok_path);
    remove(s2_path);
    remove(s1_path);
    RM_DIR(tmp_dir);

    printf("  [PASS] End-to-end 2-shard .safetensors + tokenizer.json -> .q3bin -> Prefill==Decode (max_diff=%.2e) + KV reuse + </think> cap\n",
           max_logit_diff);
}

int main(void) {
    arl_console_init_utf8();

    arl_cpu_isa_t isa;
    arl_detect_cpu_isa(&isa);
    printf("=== Qwen3-8B Arrow Lake C Engine Self-Test Suite ===\n");
    printf("Host CPU : %s\n", isa.brand[0] ? isa.brand : "x86_64");
    printf("ISA      : AVX2=%d FMA3=%d F16C=%d AVX-VNNI=%d AVX-VNNI-INT8=%d AVX-NE-CONVERT=%d\n\n",
           isa.has_avx2, isa.has_fma, isa.has_f16c,
           isa.has_avx_vnni, isa.has_avx_vnni_int8, isa.has_avx_ne_convert);

    test_alignment_invariants();
    test_half_conversions();
    test_vnni_gemv_gemm_kernels();
    test_blocked_gqa_online_softmax();
    test_end_to_end_pipeline();

    if (g_failures == 0) {
        printf("\n[ALL TESTS PASSED] 0 failures.\n");
        return 0;
    } else {
        fprintf(stderr, "\n[FAILED] %d test assertion(s) failed.\n", g_failures);
        return 1;
    }
}
