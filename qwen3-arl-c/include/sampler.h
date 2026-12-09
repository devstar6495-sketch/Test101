#ifndef QWEN3_SAMPLER_H
#define QWEN3_SAMPLER_H

#include <stdint.h>
#include "qwen3_spec.h"

/* ============================================================================
 * Qwen/Qwen3-8B Official Sampler + Thinking-Budget Controller
 *   Recommended Qwen3 defaults:
 *     - Non-thinking (/no_think): temp = 0.7, top_p = 0.80, top_k = 20, min_p = 0.0
 *     - Thinking     (/think)   : temp = 0.6, top_p = 0.95, top_k = 20, min_p = 0.0
 * ============================================================================ */

typedef struct {
    float    temperature;
    int      top_k;
    float    top_p;
    float    min_p;
    float    presence_penalty;
    float    repetition_penalty;
    int      penalty_window;
    int      enable_thinking;
    int      max_thinking_tokens; /* 0 = unlimited; >0 = gracefully closes </think> */
    uint64_t rng_state;
} qwen3_sampler_params_t;

void     qwen3_sampler_init_defaults(qwen3_sampler_params_t *p, int enable_thinking, uint64_t seed);
uint32_t qwen3_sample_token(
    qwen3_sampler_params_t *p,
    float                  *logits, /* [vocab_size], modified in-place */
    int                     vocab_size,
    const uint32_t         *recent_tokens,
    int                     num_recent
);

#endif /* QWEN3_SAMPLER_H */
