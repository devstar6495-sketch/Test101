#include "../include/engine.h"
#include "../include/http_server.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ============================================================================
 * qwen3.exe — ASUS ROG Strix G18 (G815LM-TT129W) Qwen/Qwen3-8B C Engine
 *   Subcommands:
 *     chat  <model.q3bin> [options]
 *     run   <model.q3bin> -p "prompt" [options]
 *     bench <model.q3bin> [options]
 *     serve <model.q3bin> [--host 127.0.0.1] [--port 8080] [options]
 * ============================================================================ */

typedef struct {
    int prev_in_think;
} cli_print_state_t;

static int cli_stream_cb(
    uint32_t       token_id,
    const uint8_t *utf8_bytes,
    uint16_t       utf8_len,
    int            in_thinking_block,
    void          *user_data
) {
    (void)token_id;
    cli_print_state_t *st = (cli_print_state_t *)user_data;
    if (in_thinking_block && !st->prev_in_think) {
        printf("\033[90m"); /* Dim ANSI gray for <think> reasoning trace */
    } else if (!in_thinking_block && st->prev_in_think) {
        printf("\033[0m");
    }
    st->prev_in_think = in_thinking_block;

    if (utf8_len > 0) {
        fwrite(utf8_bytes, 1, utf8_len, stdout);
        fflush(stdout);
    }
    return 0;
}

static void print_hardware_banner(const qwen3_engine_t *eng) {
    arl_cpu_isa_t isa;
    arl_detect_cpu_isa(&isa);
    printf("\033[1;36m=== Qwen/Qwen3-8B Bespoke Arrow Lake C Engine (ASUS G815LM-TT129W) ===\033[0m\n");
    printf("  CPUDetected    : %s\n", isa.brand[0] ? isa.brand : "x86_64");
    printf("  ISA Extensions : AVX2=%d FMA3=%d F16C=%d AVX-VNNI=%d AVX-VNNI-INT8=%d AVX-NE-CONVERT=%d\n",
           isa.has_avx2, isa.has_fma, isa.has_f16c,
           isa.has_avx_vnni, isa.has_avx_vnni_int8, isa.has_avx_ne_convert);
    printf("  Hybrid Pool    : %d Total (%d Lion Cove P-cores + %d Skymont E-cores) | Prefill=%d, Decode=%d\n",
           arl_pool_num_threads(eng->pool),
           arl_pool_num_pcores(eng->pool),
           arl_pool_num_ecores(eng->pool),
           eng->prefill_workers,
           eng->decode_workers);
    printf("  Model Archive  : %.2f GB mapped (Q4_ARL layers + Q8_0 embed/lm_head) | Max Context=%d (%.2f GB max FP16 KV)\n\n",
           (double)eng->mmap_file.size / (1024.0 * 1024.0 * 1024.0),
           eng->max_seq_len,
           (double)eng->kv_arena.reserved_bytes / (1024.0 * 1024.0 * 1024.0));
}

static void print_usage(const char *prog) {
    printf("Usage:\n");
    printf("  %s chat  <model.q3bin> [options]\n", prog);
    printf("  %s run   <model.q3bin> -p \"<prompt>\" [options]\n", prog);
    printf("  %s bench <model.q3bin> [options]\n", prog);
    printf("  %s serve <model.q3bin> [--host 127.0.0.1] [--port 8080] [options]\n\n", prog);
    printf("Options:\n");
    printf("  --think              Enable Qwen3 <think> reasoning trace by default (default: /no_think)\n");
    printf("  --max-think N        Cap thinking trace at N tokens (default: 1024, 0 = unlimited)\n");
    printf("  --max-tokens N       Max tokens generated per reply (default: 1024)\n");
    printf("  --temp F             Sampling temperature (default: 0.7 /no_think, 0.6 /think)\n");
    printf("  --top-p F            Nucleus sampling top-p (default: 0.8 /no_think, 0.95 /think)\n");
    printf("  --top-k N            Top-k candidates (default: 20)\n");
    printf("  --min-p F            Min-p threshold (default: 0.0)\n");
    printf("  --threads N          Override total worker threads (default: auto 24 8P+16E)\n");
    printf("  --pcores-only        Pin strictly to the 8 Lion Cove P-cores\n");
    printf("  --no-prefetch        Skip NVMe PrefetchVirtualMemory on startup\n");
    printf("  --system \"<text>\"    Custom system prompt\n");
    printf("  --seed N             PRNG seed\n");
}

static int run_benchmark(qwen3_engine_t *eng) {
    printf("[bench] Running Core Ultra 9 275HX + Dual-Channel DDR5-5600 Hardware Benchmark...\n");
    const int pf_len  = 64;
    const int dec_len = 32;

    uint32_t prompt[64];
    for (int i = 0; i < pf_len; i++) {
        prompt[i] = (uint32_t)((i * 131 + 42) % (eng->vocab_size - 256));
    }

    qwen3_engine_reset_kv(eng);

    /* Warmup single step */
    qwen3_forward_single(eng, prompt[0], 0, 1);
    qwen3_engine_reset_kv(eng);

    /* 1. Batched Prefill Benchmark (M = 64) */
    double t0 = arl_time_ms();
    int reused = 0, prefilled = 0;
    if (qwen3_submit_sequence(eng, prompt, pf_len, &reused, &prefilled) != 0) return 1;
    double pf_ms = arl_time_ms() - t0;
    double pf_tps = ((double)pf_len * 1000.0) / pf_ms;

    /* 2. Single-Token Autoregressive Decode Benchmark (32 steps) */
    double td0 = arl_time_ms();
    for (int s = 0; s < dec_len; s++) {
        uint32_t tok = prompt[s % pf_len];
        if (qwen3_forward_single(eng, tok, eng->kv_pos, 1) != 0) return 1;
    }
    double dec_ms  = arl_time_ms() - td0;
    double dec_tps = ((double)dec_len * 1000.0) / dec_ms;

    /* Effective DDR5 bandwidth: per token reads all layer weights + lm_head */
    double active_model_gb = (double)(eng->mmap_file.size - eng->hdr->embed_tokens_off) /
                             (1024.0 * 1024.0 * 1024.0);
    /* Subtract embed_tokens table size since only 1 row of embed_tokens is touched per decode */
    double embed_gb = ((double)eng->vocab_size * (double)(eng->hidden_size / QK_BLOCK) * sizeof(block_q8_0_t)) /
                      (1024.0 * 1024.0 * 1024.0);
    double streamed_gb_per_tok = active_model_gb - embed_gb;
    if (streamed_gb_per_tok < 0.0) streamed_gb_per_tok = 0.0;
    double eff_bw_gbs = streamed_gb_per_tok * dec_tps;

    printf("\n\033[1;32m--- Benchmark Results ---\033[0m\n");
    printf("  Prefill (%d tokens, %d threads) : %8.2f ms  ->  \033[1m%6.2f tok/s\033[0m\n",
           pf_len, eng->prefill_workers, pf_ms, pf_tps);
    printf("  Decode  (%d tokens, %d threads) : %8.2f ms  ->  \033[1m%6.2f tok/s\033[0m (%.2f ms/tok)\n",
           dec_len, eng->decode_workers, dec_ms, dec_tps, dec_ms / (double)dec_len);
    printf("  Effective DDR5 Read Bandwidth   : \033[1m%6.2f GB/s\033[0m (%.1f%% of 89.6 GB/s DDR5-5600 theoretical peak)\n",
           eff_bw_gbs, (eff_bw_gbs / 89.6) * 100.0);
    printf("  Committed KV Physical RAM       : %6.2f MB\n",
           (double)eng->kv_arena.committed_bytes / (1024.0 * 1024.0));
    return 0;
}

static int run_interactive_chat(
    qwen3_engine_t         *eng,
    qwen3_sampler_params_t *samp,
    const char             *system_prompt,
    int                     max_new_tokens
) {
    printf("Interactive Chat Ready. Commands: \033[33m/think\033[0m, \033[33m/no_think\033[0m, "
           "\033[33m/reset\033[0m, \033[33m/stats\033[0m, \033[33m/quit\033[0m\n\n");

    uint32_t *conv_tokens = (uint32_t *)malloc((size_t)eng->max_seq_len * sizeof(uint32_t));
    uint32_t *turn_tokens = (uint32_t *)malloc(16384u * sizeof(uint32_t));
    uint32_t *gen_tokens  = (uint32_t *)malloc((size_t)max_new_tokens * sizeof(uint32_t));
    char     *line_buf    = (char *)malloc(32768u);
    char     *turn_chatml = (char *)malloc(65536u);

    if (!conv_tokens || !turn_tokens || !gen_tokens || !line_buf || !turn_chatml) {
        free(conv_tokens); free(turn_tokens); free(gen_tokens); free(line_buf); free(turn_chatml);
        return 1;
    }

    int conv_len   = 0;
    int first_turn = 1;
    qwen3_perf_stats_t last_stats;
    memset(&last_stats, 0, sizeof(last_stats));

    for (;;) {
        printf("\033[1;32m[%s] You > \033[0m", samp->enable_thinking ? "think" : "fast");
        fflush(stdout);

        if (!fgets(line_buf, 32768, stdin)) break;
        size_t len = strlen(line_buf);
        while (len > 0 && (line_buf[len - 1] == '\n' || line_buf[len - 1] == '\r')) {
            line_buf[--len] = '\0';
        }
        if (len == 0) continue;

        if (strcmp(line_buf, "/quit") == 0 || strcmp(line_buf, "/exit") == 0) break;
        if (strcmp(line_buf, "/think") == 0) {
            samp->enable_thinking = 1;
            samp->temperature     = 0.60f;
            samp->top_p           = 0.95f;
            printf("  -> Switched to Qwen3 Thinking Mode (<think>...</think>, temp=0.6, top_p=0.95)\n\n");
            continue;
        }
        if (strcmp(line_buf, "/no_think") == 0) {
            samp->enable_thinking = 0;
            samp->temperature     = 0.70f;
            samp->top_p           = 0.80f;
            printf("  -> Switched to Qwen3 Instant Mode (/no_think, temp=0.7, top_p=0.80)\n\n");
            continue;
        }
        if (strcmp(line_buf, "/reset") == 0) {
            qwen3_engine_reset_kv(eng);
            conv_len   = 0;
            first_turn = 1;
            printf("  -> Cleared conversation & released physical KV RAM back to Windows.\n\n");
            continue;
        }
        if (strcmp(line_buf, "/stats") == 0) {
            printf("  KV Tokens: %d / %d | KV Committed: %.1f MB | Last Prefill: %.1f tok/s | Last Decode: %.2f tok/s\n\n",
                   eng->kv_pos, eng->max_seq_len,
                   (double)eng->kv_arena.committed_bytes / (1024.0 * 1024.0),
                   last_stats.prefill_tok_s, last_stats.decode_tok_s);
            continue;
        }

        int chatml_len = qwen3_format_chatml_turn(
            turn_chatml, 65536u,
            first_turn ? system_prompt : NULL,
            line_buf,
            samp->enable_thinking
        );
        if (chatml_len < 0) continue;

        int n_turn = qwen3_tokenizer_encode(
            &eng->tokenizer, turn_chatml, (size_t)chatml_len, 1, turn_tokens, 16384
        );
        if (n_turn <= 0 || conv_len + n_turn + max_new_tokens >= eng->max_seq_len) {
            printf("  [Context full — use /reset]\n");
            continue;
        }

        memcpy(conv_tokens + conv_len, turn_tokens, (size_t)n_turn * sizeof(uint32_t));
        conv_len += n_turn;
        first_turn = 0;

        printf("\033[1;34mQwen3 > \033[0m");
        if (samp->enable_thinking) {
            printf("\033[90m<think>\n");
        }
        fflush(stdout);

        cli_print_state_t pst = { .prev_in_think = samp->enable_thinking };
        int n_gen = qwen3_generate_from_tokens(
            eng, conv_tokens, conv_len, max_new_tokens, samp, samp->enable_thinking,
            cli_stream_cb, &pst, gen_tokens, max_new_tokens, &last_stats
        );
        printf("\033[0m\n");

        if (n_gen > 0) {
            memcpy(conv_tokens + conv_len, gen_tokens, (size_t)n_gen * sizeof(uint32_t));
            conv_len += n_gen;
        }
        /* Append <|im_end|>\n to close assistant turn in conversation history */
        if (conv_len + 2 < eng->max_seq_len) {
            conv_tokens[conv_len++] = eng->tokenizer.tok_im_end;
            int32_t nl = eng->tokenizer.byte_tokens['\n'];
            if (nl >= 0) conv_tokens[conv_len++] = (uint32_t)nl;
        }

        printf("\033[90m  [reused %d KV | prefill %d tok @ %.1f tok/s | decode %d tok @ %.2f tok/s]\033[0m\n\n",
               last_stats.reused_kv_tokens, last_stats.prefilled_tokens,
               last_stats.prefill_tok_s, last_stats.generated_tokens, last_stats.decode_tok_s);
    }

    free(conv_tokens);
    free(turn_tokens);
    free(gen_tokens);
    free(line_buf);
    free(turn_chatml);
    return 0;
}

int main(int argc, char **argv) {
    arl_console_init_utf8();

    if (argc < 3) {
        print_usage(argv[0]);
        return 1;
    }

    const char *mode       = argv[1];
    const char *model_path = argv[2];

    int         enable_think = 0;
    int         has_temp     = 0;
    float       custom_temp  = 0.7f;
    int         has_top_p    = 0;
    float       custom_top_p = 0.8f;
    int         top_k        = 20;
    float       min_p        = 0.0f;
    int         max_think    = 1024;
    int         max_tokens   = 1024;
    int         threads      = 0;
    int         pcores_only  = 0;
    int         prefetch_ssd = 1;
    uint64_t    seed         = 0;
    const char *prompt_str   = NULL;
    const char *system_str   = "You are a helpful, concise assistant.";
    const char *bind_host    = "127.0.0.1";
    int         bind_port    = 8080;

    for (int i = 3; i < argc; i++) {
        if (strcmp(argv[i], "--think") == 0) enable_think = 1;
        else if (strcmp(argv[i], "--max-think") == 0 && i + 1 < argc) max_think = atoi(argv[++i]);
        else if (strcmp(argv[i], "--max-tokens") == 0 && i + 1 < argc) max_tokens = atoi(argv[++i]);
        else if (strcmp(argv[i], "--temp") == 0 && i + 1 < argc) { custom_temp = (float)atof(argv[++i]); has_temp = 1; }
        else if (strcmp(argv[i], "--top-p") == 0 && i + 1 < argc) { custom_top_p = (float)atof(argv[++i]); has_top_p = 1; }
        else if (strcmp(argv[i], "--top-k") == 0 && i + 1 < argc) top_k = atoi(argv[++i]);
        else if (strcmp(argv[i], "--min-p") == 0 && i + 1 < argc) min_p = (float)atof(argv[++i]);
        else if (strcmp(argv[i], "--threads") == 0 && i + 1 < argc) threads = atoi(argv[++i]);
        else if (strcmp(argv[i], "--pcores-only") == 0) pcores_only = 1;
        else if (strcmp(argv[i], "--no-prefetch") == 0) prefetch_ssd = 0;
        else if (strcmp(argv[i], "--seed") == 0 && i + 1 < argc) seed = strtoull(argv[++i], NULL, 10);
        else if ((strcmp(argv[i], "-p") == 0 || strcmp(argv[i], "--prompt") == 0) && i + 1 < argc) prompt_str = argv[++i];
        else if (strcmp(argv[i], "--system") == 0 && i + 1 < argc) system_str = argv[++i];
        else if (strcmp(argv[i], "--host") == 0 && i + 1 < argc) bind_host = argv[++i];
        else if (strcmp(argv[i], "--port") == 0 && i + 1 < argc) bind_port = atoi(argv[++i]);
    }

    qwen3_sampler_params_t samp;
    qwen3_sampler_init_defaults(&samp, enable_think, seed);
    if (has_temp)  samp.temperature = custom_temp;
    if (has_top_p) samp.top_p       = custom_top_p;
    samp.top_k               = top_k;
    samp.min_p               = min_p;
    samp.max_thinking_tokens = max_think;

    qwen3_engine_t eng;
    if (qwen3_engine_load(&eng, model_path, threads, pcores_only, prefetch_ssd, 1) != 0) {
        return 1;
    }

    print_hardware_banner(&eng);

    int rc = 0;
    if (strcmp(mode, "bench") == 0) {
        rc = run_benchmark(&eng);
    } else if (strcmp(mode, "serve") == 0) {
        rc = qwen3_run_http_server(&eng, bind_host, bind_port, &samp);
    } else if (strcmp(mode, "chat") == 0) {
        rc = run_interactive_chat(&eng, &samp, system_str, max_tokens);
    } else if (strcmp(mode, "run") == 0) {
        if (!prompt_str) {
            fprintf(stderr, "ERROR: 'run' mode requires -p \"<prompt>\"\n");
            qwen3_engine_free(&eng);
            return 1;
        }
        size_t chat_cap = strlen(prompt_str) + strlen(system_str) + 512;
        char *chatml = (char *)malloc(chat_cap);
        uint32_t *toks = (uint32_t *)malloc((size_t)eng.max_seq_len * sizeof(uint32_t));
        int clen = qwen3_format_chatml_turn(chatml, chat_cap, system_str, prompt_str, samp.enable_thinking);
        int n_p  = qwen3_tokenizer_encode(&eng.tokenizer, chatml, (size_t)clen, 1, toks, eng.max_seq_len - 16);

        if (samp.enable_thinking) printf("\033[90m<think>\n");
        cli_print_state_t pst = { .prev_in_think = samp.enable_thinking };
        qwen3_perf_stats_t stats;
        qwen3_generate_from_tokens(&eng, toks, n_p, max_tokens, &samp, samp.enable_thinking,
                                   cli_stream_cb, &pst, NULL, 0, &stats);
        printf("\033[0m\n\n\033[90m[prefill %d tok @ %.1f tok/s | decode %d tok @ %.2f tok/s]\033[0m\n",
               stats.prefilled_tokens, stats.prefill_tok_s, stats.generated_tokens, stats.decode_tok_s);
        free(chatml);
        free(toks);
    } else {
        fprintf(stderr, "Unknown subcommand '%s'\n", mode);
        print_usage(argv[0]);
        rc = 1;
    }

    qwen3_engine_free(&eng);
    return rc;
}
