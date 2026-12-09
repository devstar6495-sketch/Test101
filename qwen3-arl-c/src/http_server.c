#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif

#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>

#include "../include/http_server.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ============================================================================
 * Minimal JSON Reader / Escaper for OpenAI /v1/chat/completions
 * ============================================================================ */

static const char *h_skip_ws(const char *p, const char *end) {
    while (p < end && (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n')) p++;
    return p;
}

static int h_hex(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

static const char *h_parse_str(const char *p, const char *end, char *dst, size_t cap, size_t *out_len) {
    p = h_skip_ws(p, end);
    if (p >= end || *p != '"') return NULL;
    p++;
    size_t n = 0;
    while (p < end) {
        char c = *p++;
        if (c == '"') {
            if (dst && cap > 0) dst[(n < cap) ? n : (cap - 1)] = '\0';
            if (out_len) *out_len = n;
            return p;
        }
        if (c == '\\' && p < end) {
            char e = *p++;
            if (e == 'u' && p + 4 <= end) {
                int a = h_hex(p[0]), b = h_hex(p[1]), d = h_hex(p[2]), f = h_hex(p[3]);
                if (a >= 0 && b >= 0 && d >= 0 && f >= 0) {
                    uint32_t cp = (uint32_t)((a << 12) | (b << 8) | (d << 4) | f);
                    p += 4;
                    if (cp <= 0x7Fu) {
                        if (dst && n + 1 < cap) dst[n] = (char)cp;
                        n++;
                    } else if (cp <= 0x7FFu) {
                        if (dst && n + 2 < cap) {
                            dst[n]     = (char)(0xC0u | (cp >> 6));
                            dst[n + 1] = (char)(0x80u | (cp & 0x3Fu));
                        }
                        n += 2;
                    } else {
                        if (dst && n + 3 < cap) {
                            dst[n]     = (char)(0xE0u | (cp >> 12));
                            dst[n + 1] = (char)(0x80u | ((cp >> 6) & 0x3Fu));
                            dst[n + 2] = (char)(0x80u | (cp & 0x3Fu));
                        }
                        n += 3;
                    }
                    continue;
                }
            }
            char m = e;
            if (e == 'n') m = '\n';
            else if (e == 'r') m = '\r';
            else if (e == 't') m = '\t';
            if (dst && n + 1 < cap) dst[n] = m;
            n++;
        } else {
            if (dst && n + 1 < cap) dst[n] = c;
            n++;
        }
    }
    return NULL;
}

static const char *h_skip_val(const char *p, const char *end) {
    p = h_skip_ws(p, end);
    if (p >= end) return NULL;
    if (*p == '"') return h_parse_str(p, end, NULL, 0, NULL);
    if (*p == '{' || *p == '[') {
        char op = *p, cl = (op == '{') ? '}' : ']';
        int d = 1;
        p++;
        while (p < end && d > 0) {
            if (*p == '"') { p = h_parse_str(p, end, NULL, 0, NULL); if (!p) return NULL; continue; }
            if (*p == op) d++; else if (*p == cl) d--;
            p++;
        }
        return (d == 0) ? p : NULL;
    }
    while (p < end && *p != ',' && *p != '}' && *p != ']' &&
           *p != ' ' && *p != '\t' && *p != '\r' && *p != '\n') p++;
    return p;
}

static const char *h_find_key(const char *obj, const char *end, const char *key) {
    const char *p = h_skip_ws(obj, end);
    if (!p || p >= end || *p != '{') return NULL;
    p++;
    char kbuf[128];
    for (;;) {
        p = h_skip_ws(p, end);
        if (!p || p >= end || *p == '}') return NULL;
        if (*p == ',') { p++; continue; }
        p = h_parse_str(p, end, kbuf, sizeof(kbuf), NULL);
        if (!p) return NULL;
        p = h_skip_ws(p, end);
        if (p >= end || *p != ':') return NULL;
        p = h_skip_ws(p + 1, end);
        if (strcmp(kbuf, key) == 0) return p;
        p = h_skip_val(p, end);
        if (!p) return NULL;
    }
}

static size_t json_escape_bytes(const uint8_t *src, size_t len, char *dst, size_t dst_cap) {
    size_t w = 0;
    for (size_t i = 0; i < len && w + 8 < dst_cap; i++) {
        uint8_t c = src[i];
        switch (c) {
            case '"':  dst[w++] = '\\'; dst[w++] = '"';  break;
            case '\\': dst[w++] = '\\'; dst[w++] = '\\'; break;
            case '\n': dst[w++] = '\\'; dst[w++] = 'n';  break;
            case '\r': dst[w++] = '\\'; dst[w++] = 'r';  break;
            case '\t': dst[w++] = '\\'; dst[w++] = 't';  break;
            default:
                if (c < 0x20u) {
                    w += (size_t)snprintf(dst + w, dst_cap - w, "\\u%04x", (unsigned)c);
                } else {
                    dst[w++] = (char)c;
                }
                break;
        }
    }
    dst[w] = '\0';
    return w;
}

/* ============================================================================
 * Socket Send Helpers & UTF-8 Multi-Byte Stream Coalescer
 * ============================================================================ */

static int send_all(SOCKET s, const char *buf, size_t len) {
    size_t sent = 0;
    while (sent < len) {
        int n = send(s, buf + sent, (int)(len - sent), 0);
        if (n <= 0) return -1;
        sent += (size_t)n;
    }
    return 0;
}

/* Determines how many complete UTF-8 bytes exist at the prefix of buf[0..len-1] */
static size_t utf8_complete_prefix_len(const uint8_t *buf, size_t len) {
    if (len == 0) return 0;
    size_t back = 0;
    while (back < len && back < 3 && (buf[len - 1 - back] & 0xC0u) == 0x80u) {
        back++;
    }
    if (back == len) return len;
    size_t lead_idx = len - 1 - back;
    uint8_t lead = buf[lead_idx];
    size_t needed = 1;
    if ((lead & 0x80u) == 0x00u)      needed = 1;
    else if ((lead & 0xE0u) == 0xC0u) needed = 2;
    else if ((lead & 0xF0u) == 0xE0u) needed = 3;
    else if ((lead & 0xF8u) == 0xF0u) needed = 4;
    if (lead_idx + needed > len) {
        return lead_idx; /* hold incomplete trailing codepoint for next token */
    }
    return len;
}

typedef struct {
    SOCKET  sock;
    int     is_sse;
    uint8_t utf8_carry[8];
    size_t  carry_len;
    char   *full_buf;
    size_t  full_len;
    size_t  full_cap;
} http_stream_state_t;

static int http_token_stream_cb(
    uint32_t       token_id,
    const uint8_t *utf8_bytes,
    uint16_t       utf8_len,
    int            in_thinking_block,
    void          *user_data
) {
    (void)token_id;
    (void)in_thinking_block;
    http_stream_state_t *st = (http_stream_state_t *)user_data;
    if (utf8_len == 0) return 0;

    if (!st->is_sse) {
        if (st->full_len + utf8_len + 1 > st->full_cap) {
            size_t ncap = (st->full_cap * 2) + utf8_len + 1024;
            char *nb = (char *)realloc(st->full_buf, ncap);
            if (!nb) return -1;
            st->full_buf = nb;
            st->full_cap = ncap;
        }
        memcpy(st->full_buf + st->full_len, utf8_bytes, utf8_len);
        st->full_len += utf8_len;
        st->full_buf[st->full_len] = '\0';
        return 0;
    }

    uint8_t combined[520];
    if (utf8_len > 500) utf8_len = 500;
    memcpy(combined, st->utf8_carry, st->carry_len);
    memcpy(combined + st->carry_len, utf8_bytes, utf8_len);
    size_t tot = st->carry_len + utf8_len;

    size_t ready = utf8_complete_prefix_len(combined, tot);
    size_t rem   = tot - ready;
    if (rem > 0) memcpy(st->utf8_carry, combined + ready, rem);
    st->carry_len = rem;

    if (ready == 0) return 0;

    char escaped[2048];
    json_escape_bytes(combined, ready, escaped, sizeof(escaped));

    char sse_frame[2560];
    int n = snprintf(
        sse_frame, sizeof(sse_frame),
        "data: {\"id\":\"chatcmpl-q3arl\",\"object\":\"chat.completion.chunk\","
        "\"model\":\"Qwen/Qwen3-8B\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"%s\"},\"finish_reason\":null}]}\r\n\r\n",
        escaped
    );
    if (n > 0) {
        return send_all(st->sock, sse_frame, (size_t)n);
    }
    return 0;
}

/* ============================================================================
 * Request Dispatcher
 * ============================================================================ */

static void send_json_response(SOCKET s, int status, const char *status_txt, const char *json_body) {
    char hdr[512];
    size_t blen = strlen(json_body);
    int hlen = snprintf(
        hdr, sizeof(hdr),
        "HTTP/1.1 %d %s\r\n"
        "Content-Type: application/json; charset=utf-8\r\n"
        "Access-Control-Allow-Origin: *\r\n"
        "Access-Control-Allow-Headers: Content-Type, Authorization\r\n"
        "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
        "Content-Length: %zu\r\n"
        "Connection: close\r\n\r\n",
        status, status_txt, blen
    );
    if (hlen > 0) send_all(s, hdr, (size_t)hlen);
    if (blen > 0) send_all(s, json_body, blen);
}

static void handle_chat_completions(
    SOCKET                        client,
    qwen3_engine_t               *eng,
    const qwen3_sampler_params_t *base_sampler,
    const char                   *body,
    size_t                        body_len
) {
    const char *end = body + body_len;
    qwen3_sampler_params_t samp = *base_sampler;
    int stream = 0;
    int max_tokens = 1024;
    int explicit_think = -1;

    const char *v;
    if ((v = h_find_key(body, end, "stream")) != NULL) {
        stream = (strncmp(v, "true", 4) == 0) ? 1 : 0;
    }
    if ((v = h_find_key(body, end, "max_tokens")) != NULL) {
        max_tokens = atoi(v);
        if (max_tokens <= 0) max_tokens = 1024;
    }
    if ((v = h_find_key(body, end, "temperature")) != NULL) {
        samp.temperature = (float)atof(v);
    }
    if ((v = h_find_key(body, end, "top_p")) != NULL) {
        samp.top_p = (float)atof(v);
    }
    if ((v = h_find_key(body, end, "top_k")) != NULL) {
        samp.top_k = atoi(v);
    }
    if ((v = h_find_key(body, end, "presence_penalty")) != NULL) {
        samp.presence_penalty = (float)atof(v);
    }
    if ((v = h_find_key(body, end, "enable_thinking")) != NULL) {
        explicit_think = (strncmp(v, "true", 4) == 0) ? 1 : 0;
    }

    const char *msgs = h_find_key(body, end, "messages");
    if (!msgs || *msgs != '[') {
        send_json_response(client, 400, "Bad Request", "{\"error\":{\"message\":\"Missing messages array\"}}");
        return;
    }

    size_t chat_cap = body_len * 2 + 8192;
    char *chatml = (char *)malloc(chat_cap);
    char *role   = (char *)malloc(64);
    char *content= (char *)malloc(body_len + 1024);
    if (!chatml || !role || !content) {
        free(chatml); free(role); free(content);
        send_json_response(client, 500, "Internal Server Error", "{\"error\":{\"message\":\"Out of memory\"}}");
        return;
    }
    size_t chat_len = 0;
    chatml[0] = '\0';

    int enable_think = (explicit_think >= 0) ? explicit_think : samp.enable_thinking;

    const char *mp = msgs + 1;
    const char *msgs_end = h_skip_val(msgs, end);
    while (mp && mp < msgs_end) {
        mp = h_skip_ws(mp, msgs_end);
        if (*mp == ']') break;
        if (*mp == ',') { mp++; continue; }
        if (*mp != '{') break;
        const char *m_end = h_skip_val(mp, msgs_end);
        if (!m_end) break;

        const char *rp = h_find_key(mp, m_end, "role");
        const char *cp = h_find_key(mp, m_end, "content");
        role[0] = '\0';
        content[0] = '\0';
        if (rp) h_parse_str(rp, m_end, role, 64, NULL);
        if (cp) h_parse_str(cp, m_end, content, body_len + 1024, NULL);

        /* Detect inline /think or /no_think tags in user turns */
        if (strcmp(role, "user") == 0) {
            if (strstr(content, "/think") != NULL) enable_think = 1;
            if (strstr(content, "/no_think") != NULL) enable_think = 0;
        }

        int n = snprintf(
            chatml + chat_len, chat_cap - chat_len,
            "<|im_start|>%s\n%s<|im_end|>\n",
            role[0] ? role : "user", content
        );
        if (n > 0 && chat_len + (size_t)n < chat_cap) chat_len += (size_t)n;
        mp = m_end;
    }

    const char *asst_prefix = enable_think
        ? "<|im_start|>assistant\n<think>\n"
        : "<|im_start|>assistant\n<think>\n\n</think>\n\n";
    int ap_n = snprintf(chatml + chat_len, chat_cap - chat_len, "%s", asst_prefix);
    if (ap_n > 0) chat_len += (size_t)ap_n;

    uint32_t *prompt_toks = (uint32_t *)malloc((size_t)eng->max_seq_len * sizeof(uint32_t));
    if (!prompt_toks) {
        free(chatml); free(role); free(content);
        send_json_response(client, 500, "Internal Server Error", "{\"error\":{\"message\":\"Out of memory\"}}");
        return;
    }

    int n_prompt = qwen3_tokenizer_encode(&eng->tokenizer, chatml, chat_len, 1, prompt_toks, eng->max_seq_len - 16);
    free(chatml);
    free(role);
    free(content);

    if (n_prompt <= 0) {
        free(prompt_toks);
        send_json_response(client, 400, "Bad Request", "{\"error\":{\"message\":\"Empty tokenized prompt\"}}");
        return;
    }

    http_stream_state_t st;
    memset(&st, 0, sizeof(st));
    st.sock   = client;
    st.is_sse = stream;

    if (stream) {
        const char *sse_hdr =
            "HTTP/1.1 200 OK\r\n"
            "Content-Type: text/event-stream; charset=utf-8\r\n"
            "Cache-Control: no-cache\r\n"
            "Connection: close\r\n"
            "Access-Control-Allow-Origin: *\r\n\r\n";
        send_all(client, sse_hdr, strlen(sse_hdr));
        if (enable_think) {
            const char *open_t =
                "data: {\"id\":\"chatcmpl-q3arl\",\"object\":\"chat.completion.chunk\","
                "\"model\":\"Qwen/Qwen3-8B\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"<think>\\n\"},\"finish_reason\":null}]}\r\n\r\n";
            send_all(client, open_t, strlen(open_t));
        }
    } else {
        st.full_cap = 4096;
        st.full_buf = (char *)malloc(st.full_cap);
        st.full_len = 0;
        if (enable_think && st.full_buf) {
            memcpy(st.full_buf, "<think>\n", 8);
            st.full_len = 8;
        }
        if (st.full_buf) st.full_buf[st.full_len] = '\0';
    }

    qwen3_perf_stats_t stats;
    samp.enable_thinking = enable_think;

    qwen3_generate_from_tokens(
        eng, prompt_toks, n_prompt, max_tokens, &samp, enable_think,
        http_token_stream_cb, &st, NULL, 0, &stats
    );
    free(prompt_toks);

    if (stream) {
        const char *done_frame =
            "data: {\"id\":\"chatcmpl-q3arl\",\"object\":\"chat.completion.chunk\","
            "\"model\":\"Qwen/Qwen3-8B\",\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"stop\"}]}\r\n\r\n"
            "data: [DONE]\r\n\r\n";
        send_all(client, done_frame, strlen(done_frame));
    } else {
        size_t esc_cap = st.full_len * 6 + 64;
        char *escaped = (char *)malloc(esc_cap);
        size_t resp_cap = esc_cap + 1024;
        char *resp = (char *)malloc(resp_cap);
        if (escaped && resp) {
            json_escape_bytes((const uint8_t *)(st.full_buf ? st.full_buf : ""), st.full_len, escaped, esc_cap);
            snprintf(
                resp, resp_cap,
                "{\"id\":\"chatcmpl-q3arl\",\"object\":\"chat.completion\",\"model\":\"Qwen/Qwen3-8B\","
                "\"choices\":[{\"index\":0,\"message\":{\"role\":\"assistant\",\"content\":\"%s\"},\"finish_reason\":\"stop\"}],"
                "\"usage\":{\"prompt_tokens\":%d,\"completion_tokens\":%d,\"total_tokens\":%d},"
                "\"x_arl_perf\":{\"reused_kv_tokens\":%d,\"prefill_tok_s\":%.2f,\"decode_tok_s\":%.2f}}",
                escaped, stats.prompt_tokens, stats.generated_tokens,
                stats.prompt_tokens + stats.generated_tokens,
                stats.reused_kv_tokens, stats.prefill_tok_s, stats.decode_tok_s
            );
            send_json_response(client, 200, "OK", resp);
        }
        free(escaped);
        free(resp);
        free(st.full_buf);
    }
}

int qwen3_run_http_server(
    qwen3_engine_t               *eng,
    const char                   *bind_ip,
    int                           port,
    const qwen3_sampler_params_t *default_sampler
) {
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) {
        fprintf(stderr, "[http] WSAStartup failed\n");
        return -1;
    }

    SOCKET listen_sock = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (listen_sock == INVALID_SOCKET) {
        WSACleanup();
        return -1;
    }

    BOOL opt = TRUE;
    setsockopt(listen_sock, SOL_SOCKET, SO_REUSEADDR, (const char *)&opt, sizeof(opt));

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_port   = htons((u_short)port);
    if (!bind_ip || strcmp(bind_ip, "0.0.0.0") == 0) {
        addr.sin_addr.s_addr = INADDR_ANY;
    } else {
        inet_pton(AF_INET, bind_ip, &addr.sin_addr);
    }

    if (bind(listen_sock, (struct sockaddr *)&addr, sizeof(addr)) == SOCKET_ERROR ||
        listen(listen_sock, SOMAXCONN) == SOCKET_ERROR) {
        fprintf(stderr, "[http] Failed to bind/listen on %s:%d\n", bind_ip ? bind_ip : "127.0.0.1", port);
        closesocket(listen_sock);
        WSACleanup();
        return -1;
    }

    printf("[http] Listening on http://%s:%d/v1/chat/completions (OpenAI-compatible SSE + JSON)\n",
           bind_ip ? bind_ip : "127.0.0.1", port);

    const size_t max_req = 4u * 1024u * 1024u;
    char *req_buf = (char *)malloc(max_req);
    if (!req_buf) {
        closesocket(listen_sock);
        WSACleanup();
        return -1;
    }

    for (;;) {
        SOCKET client = accept(listen_sock, NULL, NULL);
        if (client == INVALID_SOCKET) continue;

        BOOL nodelay = TRUE;
        setsockopt(client, IPPROTO_TCP, TCP_NODELAY, (const char *)&nodelay, sizeof(nodelay));

        /* Read full HTTP header + Content-Length payload cleanly across TCP segments */
        size_t received = 0;
        char *hdr_end = NULL;
        while (received + 1 < max_req) {
            int n = recv(client, req_buf + received, (int)(max_req - 1 - received), 0);
            if (n <= 0) break;
            received += (size_t)n;
            req_buf[received] = '\0';
            hdr_end = strstr(req_buf, "\r\n\r\n");
            if (hdr_end) break;
        }

        if (!hdr_end) {
            closesocket(client);
            continue;
        }

        size_t hdr_bytes = (size_t)(hdr_end - req_buf) + 4u;
        size_t content_len = 0;
        const char *cl_p = strstr(req_buf, "Content-Length:");
        if (!cl_p) cl_p = strstr(req_buf, "content-length:");
        if (cl_p && cl_p < hdr_end) {
            content_len = (size_t)strtoull(cl_p + 15, NULL, 10);
        }

        while (received < hdr_bytes + content_len && received + 1 < max_req) {
            int n = recv(client, req_buf + received, (int)(max_req - 1 - received), 0);
            if (n <= 0) break;
            received += (size_t)n;
            req_buf[received] = '\0';
        }

        if (strncmp(req_buf, "OPTIONS ", 8) == 0) {
            send_json_response(client, 200, "OK", "");
        } else if (strncmp(req_buf, "GET /health", 11) == 0) {
            send_json_response(client, 200, "OK",
                "{\"status\":\"ok\",\"model\":\"Qwen/Qwen3-8B\",\"target\":\"ASUS-G815LM-CoreUltra9-275HX\"}");
        } else if (strncmp(req_buf, "GET /v1/models", 14) == 0) {
            send_json_response(client, 200, "OK",
                "{\"object\":\"list\",\"data\":[{\"id\":\"Qwen/Qwen3-8B\",\"object\":\"model\",\"owned_by\":\"qwen3-arl-c\"}]}");
        } else if (strncmp(req_buf, "POST /v1/chat/completions", 25) == 0) {
            const char *body = req_buf + hdr_bytes;
            size_t blen = (received >= hdr_bytes) ? (received - hdr_bytes) : 0;
            handle_chat_completions(client, eng, default_sampler, body, blen);
        } else {
            send_json_response(client, 404, "Not Found", "{\"error\":{\"message\":\"Unknown endpoint\"}}");
        }

        shutdown(client, SD_BOTH);
        closesocket(client);
    }

    free(req_buf);
    closesocket(listen_sock);
    WSACleanup();
    return 0;
}
