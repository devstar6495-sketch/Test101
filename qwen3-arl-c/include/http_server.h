#ifndef QWEN3_HTTP_SERVER_H
#define QWEN3_HTTP_SERVER_H

#include "engine.h"
#include "sampler.h"

/* ============================================================================
 * Native Winsock2 OpenAI-Compatible HTTP/1.1 Server (Zero External Libraries)
 *   - GET  /health
 *   - GET  /v1/models
 *   - POST /v1/chat/completions (SSE streaming & non-streaming JSON + CORS)
 * ============================================================================ */

int qwen3_run_http_server(
    qwen3_engine_t               *eng,
    const char                   *bind_ip,
    int                           port,
    const qwen3_sampler_params_t *default_sampler
);

#endif /* QWEN3_HTTP_SERVER_H */
