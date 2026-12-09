#include "../include/sampler.h"
#include <math.h>
#include <stdlib.h>
#include <string.h>

typedef struct {
    uint32_t id;
    float    val;
} q3_cand_t;

static inline float q3_rng_f32(uint64_t *state) {
    uint64_t x = *state;
    if (x == 0) x = 0x9E3779B97F4A7C15ULL;
    x ^= x >> 12;
    x ^= x << 25;
    x ^= x >> 27;
    *state = x;
    return (float)((x * 0x2545F4914F6CDD1DULL) >> 40) * (1.0f / 16777216.0f);
}

void qwen3_sampler_init_defaults(qwen3_sampler_params_t *p, int enable_thinking, uint64_t seed) {
    memset(p, 0, sizeof(*p));
    p->enable_thinking     = enable_thinking ? 1 : 0;
    p->temperature         = enable_thinking ? 0.60f : 0.70f;
    p->top_p               = enable_thinking ? 0.95f : 0.80f;
    p->top_k               = 20;
    p->min_p               = 0.0f;
    p->presence_penalty    = 0.0f;
    p->repetition_penalty  = 1.0f;
    p->penalty_window      = 512;
    p->max_thinking_tokens = 1024;
    p->rng_state           = seed ? seed : 0x20260815ULL;
}

static int cmp_cand_desc(const void *a, const void *b) {
    float va = ((const q3_cand_t *)a)->val;
    float vb = ((const q3_cand_t *)b)->val;
    if (vb > va) return 1;
    if (vb < va) return -1;
    return 0;
}

static void q3_apply_penalties(
    const qwen3_sampler_params_t *p,
    float                        *logits,
    int                           vocab_size,
    const uint32_t               *recent_tokens,
    int                           num_recent
) {
    if ((!recent_tokens || num_recent <= 0) ||
        (p->presence_penalty == 0.0f && (p->repetition_penalty == 1.0f || p->repetition_penalty <= 0.0f))) {
        return;
    }

    int start = 0;
    if (p->penalty_window > 0 && num_recent > p->penalty_window) {
        start = num_recent - p->penalty_window;
    }

    /* Bitset of size 151936 bits (~19 KB on stack) so each token is penalized at most once */
    uint64_t seen_bits[(QWEN3_VOCAB_SIZE + 63) / 64];
    size_t words = ((size_t)vocab_size + 63u) / 64u;
    if (words > sizeof(seen_bits) / sizeof(seen_bits[0])) {
        words = sizeof(seen_bits) / sizeof(seen_bits[0]);
    }
    memset(seen_bits, 0, words * sizeof(uint64_t));

    for (int i = start; i < num_recent; i++) {
        uint32_t tok = recent_tokens[i];
        if ((int)tok >= vocab_size) continue;
        size_t w = tok >> 6;
        uint64_t bit = 1ULL << (tok & 63u);
        if (w < words && (seen_bits[w] & bit) == 0) {
            seen_bits[w] |= bit;
            float l = logits[tok];
            if (p->repetition_penalty > 0.0f && p->repetition_penalty != 1.0f) {
                l = (l < 0.0f) ? (l * p->repetition_penalty) : (l / p->repetition_penalty);
            }
            l -= p->presence_penalty;
            logits[tok] = l;
        }
    }
}

uint32_t qwen3_sample_token(
    qwen3_sampler_params_t *p,
    float                  *logits,
    int                     vocab_size,
    const uint32_t         *recent_tokens,
    int                     num_recent
) {
    if (vocab_size <= 0) return 0;

    q3_apply_penalties(p, logits, vocab_size, recent_tokens, num_recent);

    /* Fast greedy path */
    if (p->temperature <= 1e-5f || p->top_k == 1) {
        uint32_t best_id = 0;
        float best_val   = logits[0];
        for (int i = 1; i < vocab_size; i++) {
            if (logits[i] > best_val) {
                best_val = logits[i];
                best_id  = (uint32_t)i;
            }
        }
        return best_id;
    }

    const float inv_temp = 1.0f / p->temperature;

    /*
     * Fast O(V) bounded min-insertion selection for top_k in [2..128]
     * (Qwen3 default is top_k = 20 -> avoids sorting all 151,936 logits!)
     */
    q3_cand_t stack_cands[128];
    q3_cand_t *cands = NULL;
    int n_cands = 0;
    int heap_cands = 0;

    if (p->top_k >= 2 && p->top_k <= 128) {
        const int K = p->top_k;
        cands = stack_cands;
        float min_val = -1e30f;
        int   min_idx = 0;

        for (int i = 0; i < vocab_size; i++) {
            float v = logits[i];
            if (n_cands < K) {
                cands[n_cands].id  = (uint32_t)i;
                cands[n_cands].val = v;
                n_cands++;
                if (n_cands == K) {
                    min_val = cands[0].val;
                    min_idx = 0;
                    for (int j = 1; j < K; j++) {
                        if (cands[j].val < min_val) { min_val = cands[j].val; min_idx = j; }
                    }
                }
            } else if (v > min_val) {
                cands[min_idx].id  = (uint32_t)i;
                cands[min_idx].val = v;
                min_val = cands[0].val;
                min_idx = 0;
                for (int j = 1; j < K; j++) {
                    if (cands[j].val < min_val) { min_val = cands[j].val; min_idx = j; }
                }
            }
        }
        qsort(cands, (size_t)n_cands, sizeof(q3_cand_t), cmp_cand_desc);
    } else {
        /* Full vocabulary path with logit floor pruning */
        float max_logit = logits[0];
        for (int i = 1; i < vocab_size; i++) {
            if (logits[i] > max_logit) max_logit = logits[i];
        }
        float cutoff = max_logit - 20.0f * p->temperature;
        if (p->min_p > 0.0f && p->min_p < 1.0f) {
            float mp_cut = max_logit + logf(p->min_p) * p->temperature;
            if (mp_cut > cutoff) cutoff = mp_cut;
        }

        cands = (q3_cand_t *)malloc((size_t)vocab_size * sizeof(q3_cand_t));
        if (!cands) return 0;
        heap_cands = 1;

        for (int i = 0; i < vocab_size; i++) {
            if (logits[i] >= cutoff) {
                cands[n_cands].id  = (uint32_t)i;
                cands[n_cands].val = logits[i];
                n_cands++;
            }
        }
        qsort(cands, (size_t)n_cands, sizeof(q3_cand_t), cmp_cand_desc);
        if (p->top_k > 0 && n_cands > p->top_k) n_cands = p->top_k;
    }

    /* Temperature + Softmax over surviving candidates */
    float max_v = cands[0].val * inv_temp;
    float prob_sum = 0.0f;
    for (int i = 0; i < n_cands; i++) {
        float pr = expf(cands[i].val * inv_temp - max_v);
        cands[i].val = pr;
        prob_sum += pr;
    }

    float inv_sum = 1.0f / prob_sum;
    for (int i = 0; i < n_cands; i++) cands[i].val *= inv_sum;

    /* Min-P filter */
    if (p->min_p > 0.0f) {
        float thresh = cands[0].val * p->min_p;
        int keep = 1;
        while (keep < n_cands && cands[keep].val >= thresh) keep++;
        n_cands = keep;
    }

    /* Top-P (nucleus) truncation */
    if (p->top_p > 0.0f && p->top_p < 1.0f) {
        float cum = 0.0f;
        int keep = 0;
        for (int i = 0; i < n_cands; i++) {
            cum += cands[i].val;
            keep = i + 1;
            if (cum >= p->top_p) break;
        }
        n_cands = keep;
    }

    /* Renormalize and sample */
    float final_sum = 0.0f;
    for (int i = 0; i < n_cands; i++) final_sum += cands[i].val;

    float coin = q3_rng_f32(&p->rng_state) * final_sum;
    float acc  = 0.0f;
    uint32_t chosen = cands[n_cands - 1].id;
    for (int i = 0; i < n_cands; i++) {
        acc += cands[i].val;
        if (coin <= acc) {
            chosen = cands[i].id;
            break;
        }
    }

    if (heap_cands) free(cands);
    return chosen;
}
