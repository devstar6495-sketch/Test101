#include "../include/packer.h"
#include "../include/win32_platform.h"
#include "../include/kernels_arl.h"
#include "../include/tokenizer.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <ctype.h>

/* ============================================================================
 * Default Exact Qwen/Qwen3-8B Specification
 * ============================================================================ */

void qwen3_pack_spec_init_8b(qwen3_pack_spec_t *spec) {
    memset(spec, 0, sizeof(*spec));
    spec->vocab_size        = QWEN3_VOCAB_SIZE;
    spec->hidden_size       = QWEN3_HIDDEN_SIZE;
    spec->intermediate_size = QWEN3_INTERMEDIATE_SIZE;
    spec->num_layers        = QWEN3_NUM_LAYERS;
    spec->num_q_heads       = QWEN3_NUM_Q_HEADS;
    spec->num_kv_heads      = QWEN3_NUM_KV_HEADS;
    spec->head_dim          = QWEN3_HEAD_DIM;
    spec->max_seq_len       = QWEN3_MAX_SEQ_LEN;
    spec->rms_eps           = QWEN3_RMS_EPS;
    spec->rope_theta        = QWEN3_ROPE_THETA;
    spec->tok_endoftext     = QWEN3_TOK_ENDOFTEXT;
    spec->tok_im_start      = QWEN3_TOK_IM_START;
    spec->tok_im_end        = QWEN3_TOK_IM_END;
    spec->tok_think_open    = QWEN3_TOK_THINK_OPEN;
    spec->tok_think_close   = QWEN3_TOK_THINK_CLOSE;
    spec->flags             = 0;
}

/* ============================================================================
 * Minimal Streaming JSON Primitives (Zero External Libraries)
 * ============================================================================ */

static const char *js_skip_ws(const char *p, const char *end) {
    while (p < end && (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n')) p++;
    return p;
}

static int js_hex_val(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

static size_t js_encode_utf8(uint32_t cp, char *out) {
    if (cp <= 0x7Fu) {
        out[0] = (char)cp;
        return 1;
    } else if (cp <= 0x7FFu) {
        out[0] = (char)(0xC0u | (cp >> 6));
        out[1] = (char)(0x80u | (cp & 0x3Fu));
        return 2;
    } else if (cp <= 0xFFFFu) {
        out[0] = (char)(0xE0u | (cp >> 12));
        out[1] = (char)(0x80u | ((cp >> 6) & 0x3Fu));
        out[2] = (char)(0x80u | (cp & 0x3Fu));
        return 3;
    } else {
        out[0] = (char)(0xF0u | (cp >> 18));
        out[1] = (char)(0x80u | ((cp >> 12) & 0x3Fu));
        out[2] = (char)(0x80u | ((cp >> 6) & 0x3Fu));
        out[3] = (char)(0x80u | (cp & 0x3Fu));
        return 4;
    }
}

/* Parses a JSON string literal starting at '"' and writes unescaped UTF-8 into dst */
static const char *js_parse_str(const char *p, const char *end, char *dst, size_t dst_cap, size_t *out_len) {
    p = js_skip_ws(p, end);
    if (p >= end || *p != '"') return NULL;
    p++;

    size_t n = 0;
    while (p < end) {
        char c = *p++;
        if (c == '"') {
            if (dst && dst_cap > 0) dst[(n < dst_cap) ? n : (dst_cap - 1)] = '\0';
            if (out_len) *out_len = n;
            return p;
        }
        if (c == '\\') {
            if (p >= end) return NULL;
            char esc = *p++;
            if (esc == 'u') {
                if (p + 4 > end) return NULL;
                int h0 = js_hex_val(p[0]), h1 = js_hex_val(p[1]), h2 = js_hex_val(p[2]), h3 = js_hex_val(p[3]);
                if (h0 < 0 || h1 < 0 || h2 < 0 || h3 < 0) return NULL;
                uint32_t cp = (uint32_t)((h0 << 12) | (h1 << 8) | (h2 << 4) | h3);
                p += 4;
                /* UTF-16 surrogate pair handling */
                if (cp >= 0xD800u && cp <= 0xDBFFu && p + 6 <= end && p[0] == '\\' && p[1] == 'u') {
                    int l0 = js_hex_val(p[2]), l1 = js_hex_val(p[3]), l2 = js_hex_val(p[4]), l3 = js_hex_val(p[5]);
                    if (l0 >= 0 && l1 >= 0 && l2 >= 0 && l3 >= 0) {
                        uint32_t low = (uint32_t)((l0 << 12) | (l1 << 8) | (l2 << 4) | l3);
                        if (low >= 0xDC00u && low <= 0xDFFFu) {
                            cp = 0x10000u + (((cp - 0xD800u) << 10) | (low - 0xDC00u));
                            p += 6;
                        }
                    }
                }
                char u8[4];
                size_t ul = js_encode_utf8(cp, u8);
                if (dst && n + ul < dst_cap) memcpy(dst + n, u8, ul);
                n += ul;
                continue;
            }
            char mapped = esc;
            switch (esc) {
                case 'n':  mapped = '\n'; break;
                case 'r':  mapped = '\r'; break;
                case 't':  mapped = '\t'; break;
                case 'b':  mapped = '\b'; break;
                case 'f':  mapped = '\f'; break;
                case '"':  mapped = '"';  break;
                case '\\': mapped = '\\'; break;
                case '/':  mapped = '/';  break;
                default: break;
            }
            if (dst && n + 1 < dst_cap) dst[n] = mapped;
            n++;
        } else {
            if (dst && n + 1 < dst_cap) dst[n] = c;
            n++;
        }
    }
    return NULL;
}

static const char *js_parse_u64(const char *p, const char *end, uint64_t *val) {
    p = js_skip_ws(p, end);
    if (p >= end || (*p != '-' && (*p < '0' || *p > '9'))) return NULL;
    if (*p == '-') p++;
    uint64_t v = 0;
    while (p < end && *p >= '0' && *p <= '9') {
        v = v * 10ULL + (uint64_t)(*p - '0');
        p++;
    }
    /* Skip optional fractional/exponent part */
    while (p < end && (*p == '.' || *p == 'e' || *p == 'E' || *p == '+' || *p == '-' || (*p >= '0' && *p <= '9'))) {
        p++;
    }
    if (val) *val = v;
    return p;
}

/* Skips any balanced JSON value (string, number, bool, null, array, object) */
static const char *js_skip_value(const char *p, const char *end) {
    p = js_skip_ws(p, end);
    if (p >= end) return NULL;
    if (*p == '"') {
        return js_parse_str(p, end, NULL, 0, NULL);
    }
    if (*p == '{' || *p == '[') {
        char open = *p;
        char close = (open == '{') ? '}' : ']';
        int depth = 1;
        p++;
        while (p < end && depth > 0) {
            if (*p == '"') {
                p = js_parse_str(p, end, NULL, 0, NULL);
                if (!p) return NULL;
                continue;
            }
            if (*p == open) depth++;
            else if (*p == close) depth--;
            p++;
        }
        return (depth == 0) ? p : NULL;
    }
    while (p < end && *p != ',' && *p != '}' && *p != ']' &&
           *p != ' ' && *p != '\t' && *p != '\r' && *p != '\n') {
        p++;
    }
    return p;
}

/* Finds a top-level key inside a JSON object pointing right at '{' */
static const char *js_find_obj_key(const char *obj_p, const char *end, const char *target_key) {
    const char *p = js_skip_ws(obj_p, end);
    if (!p || p >= end || *p != '{') return NULL;
    p++;
    char key_buf[256];
    for (;;) {
        p = js_skip_ws(p, end);
        if (!p || p >= end) return NULL;
        if (*p == '}') return NULL;
        if (*p == ',') { p++; continue; }

        size_t klen = 0;
        p = js_parse_str(p, end, key_buf, sizeof(key_buf), &klen);
        if (!p) return NULL;
        p = js_skip_ws(p, end);
        if (p >= end || *p != ':') return NULL;
        p++;
        p = js_skip_ws(p, end);
        if (strcmp(key_buf, target_key) == 0) {
            return p;
        }
        p = js_skip_value(p, end);
        if (!p) return NULL;
    }
}

/* ============================================================================
 * Multi-Shard .safetensors Directory Indexer
 * ============================================================================ */

#define MAX_SHARDS  16
#define MAX_TENSORS 1024

typedef enum {
    ST_BF16 = 1,
    ST_F16  = 2,
    ST_F32  = 3
} st_dtype_t;

typedef struct {
    char       name[128];
    int        shard_idx;
    st_dtype_t dtype;
    uint64_t   shape[2];
    int        ndim;
    uint64_t   data_begin;
    uint64_t   data_end;
} st_tensor_entry_t;

typedef struct {
    arl_mmap_file_t   shards[MAX_SHARDS];
    uint64_t          shard_data_base[MAX_SHARDS];
    int               num_shards;
    st_tensor_entry_t tensors[MAX_TENSORS];
    int               num_tensors;
} st_archive_t;

static int st_add_shard(st_archive_t *ar, const char *path) {
    if (ar->num_shards >= MAX_SHARDS) return -1;
    int sidx = ar->num_shards;
    if (arl_mmap_open_readonly(path, &ar->shards[sidx], 0) != 0) {
        return -1;
    }
    if (ar->shards[sidx].size < 16) {
        arl_mmap_close(&ar->shards[sidx]);
        return -1;
    }

    uint64_t hdr_len = 0;
    memcpy(&hdr_len, ar->shards[sidx].data, 8);
    if (8ULL + hdr_len > ar->shards[sidx].size) {
        arl_mmap_close(&ar->shards[sidx]);
        return -1;
    }

    ar->shard_data_base[sidx] = 8ULL + hdr_len;
    ar->num_shards++;

    const char *p   = (const char *)ar->shards[sidx].data + 8;
    const char *end = p + hdr_len;
    p = js_skip_ws(p, end);
    if (p >= end || *p != '{') return -1;
    p++;

    char tname[128];
    while (p < end) {
        p = js_skip_ws(p, end);
        if (p >= end || *p == '}') break;
        if (*p == ',') { p++; continue; }

        size_t nlen = 0;
        p = js_parse_str(p, end, tname, sizeof(tname), &nlen);
        if (!p) return -1;
        p = js_skip_ws(p, end);
        if (p >= end || *p != ':') return -1;
        p++;
        p = js_skip_ws(p, end);

        if (strcmp(tname, "__metadata__") == 0) {
            p = js_skip_value(p, end);
            if (!p) return -1;
            continue;
        }

        if (ar->num_tensors >= MAX_TENSORS) return -1;
        st_tensor_entry_t *te = &ar->tensors[ar->num_tensors];
        memset(te, 0, sizeof(*te));
        snprintf(te->name, sizeof(te->name), "%s", tname);
        te->shard_idx = sidx;

        const char *obj_end = js_skip_value(p, end);
        if (!obj_end) return -1;

        const char *dt_p = js_find_obj_key(p, obj_end, "dtype");
        const char *sh_p = js_find_obj_key(p, obj_end, "shape");
        const char *of_p = js_find_obj_key(p, obj_end, "data_offsets");
        if (!dt_p || !sh_p || !of_p) return -1;

        char dt_str[16] = {0};
        if (!js_parse_str(dt_p, obj_end, dt_str, sizeof(dt_str), NULL)) return -1;
        if (strcmp(dt_str, "BF16") == 0)      te->dtype = ST_BF16;
        else if (strcmp(dt_str, "F16") == 0)  te->dtype = ST_F16;
        else if (strcmp(dt_str, "F32") == 0)  te->dtype = ST_F32;
        else {
            fprintf(stderr, "[pack] Unsupported safetensors dtype '%s' on '%s'\n", dt_str, tname);
            return -1;
        }

        sh_p = js_skip_ws(sh_p, obj_end);
        if (*sh_p != '[') return -1;
        sh_p++;
        while (sh_p < obj_end) {
            sh_p = js_skip_ws(sh_p, obj_end);
            if (*sh_p == ']') { sh_p++; break; }
            if (*sh_p == ',') { sh_p++; continue; }
            uint64_t dim = 0;
            sh_p = js_parse_u64(sh_p, obj_end, &dim);
            if (!sh_p) return -1;
            if (te->ndim < 2) te->shape[te->ndim] = dim;
            te->ndim++;
        }

        of_p = js_skip_ws(of_p, obj_end);
        if (*of_p != '[') return -1;
        of_p++;
        of_p = js_parse_u64(of_p, obj_end, &te->data_begin);
        if (!of_p) return -1;
        of_p = js_skip_ws(of_p, obj_end);
        if (*of_p == ',') of_p++;
        of_p = js_parse_u64(of_p, obj_end, &te->data_end);
        if (!of_p) return -1;

        ar->num_tensors++;
        p = obj_end;
    }
    return 0;
}

static void st_close_all(st_archive_t *ar) {
    for (int i = 0; i < ar->num_shards; i++) {
        arl_mmap_close(&ar->shards[i]);
    }
    memset(ar, 0, sizeof(*ar));
}

static const st_tensor_entry_t *st_find_tensor(const st_archive_t *ar, const char *name) {
    for (int i = 0; i < ar->num_tensors; i++) {
        if (strcmp(ar->tensors[i].name, name) == 0) return &ar->tensors[i];
    }
    return NULL;
}

static const uint8_t *st_tensor_raw_ptr(const st_archive_t *ar, const st_tensor_entry_t *te) {
    const uint8_t *base = (const uint8_t *)ar->shards[te->shard_idx].data;
    return base + ar->shard_data_base[te->shard_idx] + te->data_begin;
}

static int st_discover_shards(st_archive_t *ar, const char *dir_path) {
    char path[1024];
    snprintf(path, sizeof(path), "%s/model.safetensors", dir_path);
    if (st_add_shard(ar, path) == 0) return 0;

    /* Try sharded model-00001-of-000NN.safetensors (Qwen/Qwen3-8B uses 5 shards) */
    for (int total = 1; total <= MAX_SHARDS; total++) {
        snprintf(path, sizeof(path), "%s/model-00001-of-%05d.safetensors", dir_path, total);
        if (st_add_shard(ar, path) == 0) {
            for (int idx = 2; idx <= total; idx++) {
                snprintf(path, sizeof(path), "%s/model-%05d-of-%05d.safetensors", dir_path, idx, total);
                if (st_add_shard(ar, path) != 0) return -1;
            }
            return 0;
        }
    }
    return -1;
}

/* ============================================================================
 * Pure-C Hugging Face `tokenizer.json` Compiler -> Embedded .q3bin Blob
 *   Supports BOTH `"merges": ["a b", ...]` and `"merges": [["a", "b"], ...]`!
 * ============================================================================ */

typedef struct {
    uint64_t hash;
    uint32_t str_off;
    uint16_t str_len;
    uint32_t tok_id;
    int      occupied;
} vocab_str_ht_t;

static uint64_t fnv1a_bytes(const char *s, size_t n) {
    uint64_t h = 1469598103934665603ULL;
    for (size_t i = 0; i < n; i++) {
        h ^= (uint8_t)s[i];
        h *= 1099511628211ULL;
    }
    return h;
}

static void vht_put(vocab_str_ht_t *ht, uint32_t mask, const char *pool, uint32_t off, uint16_t len, uint32_t id) {
    uint64_t h = fnv1a_bytes(pool + off, len);
    uint32_t slot = (uint32_t)h & mask;
    while (ht[slot].occupied) {
        if (ht[slot].hash == h && ht[slot].str_len == len &&
            memcmp(pool + ht[slot].str_off, pool + off, len) == 0) {
            ht[slot].tok_id = id;
            return;
        }
        slot = (slot + 1u) & mask;
    }
    ht[slot].hash     = h;
    ht[slot].str_off  = off;
    ht[slot].str_len  = len;
    ht[slot].tok_id   = id;
    ht[slot].occupied = 1;
}

static int vht_get(const vocab_str_ht_t *ht, uint32_t mask, const char *pool, const char *s, size_t len, uint32_t *out_id) {
    uint64_t h = fnv1a_bytes(s, len);
    uint32_t slot = (uint32_t)h & mask;
    while (ht[slot].occupied) {
        if (ht[slot].hash == h && ht[slot].str_len == len &&
            memcmp(pool + ht[slot].str_off, s, len) == 0) {
            *out_id = ht[slot].tok_id;
            return 1;
        }
        slot = (slot + 1u) & mask;
    }
    return 0;
}

static int compile_tokenizer_json_to_blob(
    const char *hf_dir,
    uint32_t    vocab_size,
    uint8_t   **out_blob,
    uint64_t   *out_blob_size,
    uint32_t   *out_num_merges
) {
    char path[1024];
    snprintf(path, sizeof(path), "%s/tokenizer.json", hf_dir);

    arl_mmap_file_t mf;
    if (arl_mmap_open_readonly(path, &mf, 0) != 0) {
        fprintf(stderr, "[pack] ERROR: Could not open '%s'\n", path);
        return -1;
    }

    const char *json = (const char *)mf.data;
    const char *end  = json + mf.size;

    uint8_t  **raw_pieces = (uint8_t **)calloc(vocab_size, sizeof(uint8_t *));
    uint16_t  *raw_lens   = (uint16_t *)calloc(vocab_size, sizeof(uint16_t));
    uint8_t   *raw_flags  = (uint8_t *)calloc(vocab_size, sizeof(uint8_t));

    /* String pool of original GPT-2 encoded vocab keys so merges resolve O(1) */
    size_t str_cap = (size_t)vocab_size * 16u + 65536u;
    char  *str_pool = (char *)malloc(str_cap);
    size_t str_used = 0;

    uint32_t ht_cap = 1024u;
    while (ht_cap < vocab_size * 2u) ht_cap <<= 1;
    vocab_str_ht_t *vht = (vocab_str_ht_t *)calloc(ht_cap, sizeof(vocab_str_ht_t));
    uint32_t ht_mask = ht_cap - 1u;

    if (!raw_pieces || !raw_lens || !raw_flags || !str_pool || !vht) {
        arl_mmap_close(&mf);
        free(raw_pieces); free(raw_lens); free(raw_flags); free(str_pool); free(vht);
        return -1;
    }

    const char *model_obj = js_find_obj_key(json, end, "model");
    if (!model_obj) {
        fprintf(stderr, "[pack] ERROR: Missing 'model' object in tokenizer.json\n");
        arl_mmap_close(&mf);
        return -1;
    }
    const char *model_end = js_skip_value(model_obj, end);
    const char *vocab_obj = js_find_obj_key(model_obj, model_end, "vocab");
    if (!vocab_obj || *vocab_obj != '{') {
        fprintf(stderr, "[pack] ERROR: Missing 'model.vocab' in tokenizer.json\n");
        arl_mmap_close(&mf);
        return -1;
    }

    /* 1. Parse model.vocab: { "piece": id, ... } */
    const char *vp = vocab_obj + 1;
    char piece_buf[2048];
    uint8_t decoded_buf[2048];

    while (vp < model_end) {
        vp = js_skip_ws(vp, model_end);
        if (*vp == '}') break;
        if (*vp == ',') { vp++; continue; }

        size_t plen = 0;
        vp = js_parse_str(vp, model_end, piece_buf, sizeof(piece_buf), &plen);
        if (!vp || plen >= sizeof(piece_buf)) break;
        vp = js_skip_ws(vp, model_end);
        if (*vp != ':') break;
        vp++;
        uint64_t tid64 = 0;
        vp = js_parse_u64(vp, model_end, &tid64);
        if (!vp) break;

        if (tid64 < vocab_size) {
            uint32_t id = (uint32_t)tid64;
            if (str_used + plen + 1 > str_cap) {
                str_cap *= 2;
                str_pool = (char *)realloc(str_pool, str_cap);
            }
            uint32_t off = (uint32_t)str_used;
            memcpy(str_pool + off, piece_buf, plen);
            str_used += plen;
            vht_put(vht, ht_mask, str_pool, off, (uint16_t)plen, id);

            int dec_len = qwen3_gpt2_piece_to_bytes(piece_buf, plen, decoded_buf, sizeof(decoded_buf));
            if (dec_len < 0) dec_len = 0;
            raw_pieces[id] = (uint8_t *)malloc((size_t)(dec_len > 0 ? dec_len : 1));
            if (dec_len > 0) memcpy(raw_pieces[id], decoded_buf, (size_t)dec_len);
            raw_lens[id]  = (uint16_t)dec_len;
            raw_flags[id] = 0;
        }
    }

    /* 2. Parse added_tokens: [ { "id": ..., "content": "...", "special": true/false }, ... ] */
    const char *added_arr = js_find_obj_key(json, end, "added_tokens");
    if (added_arr && *added_arr == '[') {
        const char *ap = added_arr + 1;
        const char *added_end = js_skip_value(added_arr, end);
        while (ap < added_end) {
            ap = js_skip_ws(ap, added_end);
            if (*ap == ']') break;
            if (*ap == ',') { ap++; continue; }
            if (*ap != '{') break;

            const char *item_end = js_skip_value(ap, added_end);
            if (!item_end) break;

            const char *id_p   = js_find_obj_key(ap, item_end, "id");
            const char *cnt_p  = js_find_obj_key(ap, item_end, "content");
            const char *spec_p = js_find_obj_key(ap, item_end, "special");

            uint64_t tid64 = UINT64_MAX;
            size_t clen = 0;
            if (id_p && cnt_p && js_parse_u64(id_p, item_end, &tid64) &&
                js_parse_str(cnt_p, item_end, piece_buf, sizeof(piece_buf), &clen)) {
                if (tid64 < vocab_size) {
                    uint32_t id = (uint32_t)tid64;
                    free(raw_pieces[id]);
                    raw_pieces[id] = (uint8_t *)malloc(clen > 0 ? clen : 1);
                    if (clen > 0) memcpy(raw_pieces[id], piece_buf, clen);
                    raw_lens[id] = (uint16_t)clen;

                    int is_spec = 1;
                    if (spec_p && strncmp(spec_p, "false", 5) == 0) is_spec = 1; /* added tokens match literally */
                    raw_flags[id] = (uint8_t)(is_spec ? 1u : 0u);
                }
            }
            ap = item_end;
        }
    }

    /* 3. Parse model.merges (both "A B" and ["A", "B"] formats!) */
    const char *merges_arr = js_find_obj_key(model_obj, model_end, "merges");
    size_t merge_cap = 16384;
    q3_bpe_merge_t *merges = (q3_bpe_merge_t *)malloc(merge_cap * sizeof(q3_bpe_merge_t));
    uint32_t num_merges = 0;

    if (merges_arr && *merges_arr == '[') {
        const char *mp = merges_arr + 1;
        const char *merges_end = js_skip_value(merges_arr, model_end);
        char left_s[1024], right_s[1024], cat_s[2048];

        while (mp < merges_end) {
            mp = js_skip_ws(mp, merges_end);
            if (*mp == ']') break;
            if (*mp == ',') { mp++; continue; }

            size_t llen = 0, rlen = 0;
            if (*mp == '[') {
                /* Tuple format: ["left", "right"] */
                mp++;
                mp = js_parse_str(mp, merges_end, left_s, sizeof(left_s), &llen);
                if (!mp) break;
                mp = js_skip_ws(mp, merges_end);
                if (*mp == ',') mp++;
                mp = js_parse_str(mp, merges_end, right_s, sizeof(right_s), &rlen);
                if (!mp) break;
                mp = js_skip_ws(mp, merges_end);
                if (*mp == ']') mp++;
            } else if (*mp == '"') {
                /* Space-delimited format: "left right" */
                size_t tot = 0;
                mp = js_parse_str(mp, merges_end, cat_s, sizeof(cat_s), &tot);
                if (!mp) break;
                const char *sp = (const char *)memchr(cat_s, ' ', tot);
                if (!sp) continue;
                llen = (size_t)(sp - cat_s);
                rlen = tot - llen - 1;
                if (llen >= sizeof(left_s) || rlen >= sizeof(right_s)) continue;
                memcpy(left_s, cat_s, llen);
                memcpy(right_s, sp + 1, rlen);
            } else {
                mp = js_skip_value(mp, merges_end);
                if (!mp) break;
                continue;
            }

            if (llen + rlen >= sizeof(cat_s)) continue;
            memcpy(cat_s, left_s, llen);
            memcpy(cat_s + llen, right_s, rlen);

            uint32_t lid = 0, rid = 0, mid = 0;
            if (vht_get(vht, ht_mask, str_pool, left_s, llen, &lid) &&
                vht_get(vht, ht_mask, str_pool, right_s, rlen, &rid) &&
                vht_get(vht, ht_mask, str_pool, cat_s, llen + rlen, &mid)) {
                if (num_merges >= merge_cap) {
                    merge_cap *= 2;
                    merges = (q3_bpe_merge_t *)realloc(merges, merge_cap * sizeof(q3_bpe_merge_t));
                }
                merges[num_merges].left_id   = lid;
                merges[num_merges].right_id  = rid;
                merges[num_merges].merged_id = mid;
                num_merges++;
            }
        }
    }

    /* 4. Serialize contiguous binary tokenizer blob */
    uint64_t pieces_bytes = 0;
    for (uint32_t id = 0; id < vocab_size; id++) {
        pieces_bytes += 3ULL + (uint64_t)raw_lens[id];
    }
    uint64_t aligned_pieces = (pieces_bytes + 3ULL) & ~3ULL;
    uint64_t total_blob = aligned_pieces + (uint64_t)num_merges * sizeof(q3_bpe_merge_t);

    uint8_t *blob = (uint8_t *)calloc(1, (size_t)total_blob);
    uint64_t pos = 0;
    for (uint32_t id = 0; id < vocab_size; id++) {
        uint16_t l = raw_lens[id];
        memcpy(blob + pos, &l, 2);
        blob[pos + 2] = raw_flags[id];
        pos += 3;
        if (l > 0 && raw_pieces[id]) {
            memcpy(blob + pos, raw_pieces[id], l);
            pos += l;
        }
        free(raw_pieces[id]);
    }
    pos = (pos + 3ULL) & ~3ULL;
    if (num_merges > 0) {
        memcpy(blob + pos, merges, (size_t)num_merges * sizeof(q3_bpe_merge_t));
    }

    free(raw_pieces);
    free(raw_lens);
    free(raw_flags);
    free(str_pool);
    free(vht);
    free(merges);
    arl_mmap_close(&mf);

    *out_blob      = blob;
    *out_blob_size = total_blob;
    *out_num_merges= num_merges;
    return 0;
}

/* ============================================================================
 * Parallel Row Conversion & Quantization Workers
 * ============================================================================ */

static void convert_src_row_to_f32(
    const uint8_t *src_base,
    st_dtype_t     dtype,
    size_t         row_idx,
    size_t         cols,
    float         *dst_f32
) {
    if (dtype == ST_BF16) {
        const uint16_t *p = (const uint16_t *)src_base + row_idx * cols;
        arl_bf16_to_f32_vec(p, dst_f32, cols);
    } else if (dtype == ST_F16) {
        const uint16_t *p = (const uint16_t *)src_base + row_idx * cols;
        arl_fp16_to_f32_vec(p, dst_f32, cols);
    } else {
        const float *p = (const float *)src_base + row_idx * cols;
        memcpy(dst_f32, p, cols * sizeof(float));
    }
}

typedef struct {
    const uint8_t  *src_base;
    st_dtype_t      dtype;
    int             cols;
    block_q4_arl_t *dst_q4;
    block_q8_0_t   *dst_q8;
} pack_quant_ctx_t;

static void task_quant_rows(void *vctx, int start, int end, int tid) {
    (void)tid;
    const pack_quant_ctx_t *c = (const pack_quant_ctx_t *)vctx;
    float *row_f32 = (float *)arl_aligned_alloc64((size_t)c->cols * sizeof(float));
    if (!row_f32) return;

    int nb = c->cols / QK_BLOCK;
    for (int r = start; r < end; r++) {
        convert_src_row_to_f32(c->src_base, c->dtype, (size_t)r, (size_t)c->cols, row_f32);
        if (c->dst_q4) {
            arl_quantize_row_q4_arl(row_f32, c->dst_q4 + (size_t)r * (size_t)nb, c->cols);
        } else if (c->dst_q8) {
            arl_quantize_row_q8_0(row_f32, c->dst_q8 + (size_t)r * (size_t)nb, c->cols);
        }
    }
    arl_aligned_free64(row_f32);
}

static int write_exact_bytes(FILE *fp, const void *buf, size_t len) {
    const uint8_t *p = (const uint8_t *)buf;
    while (len > 0) {
        size_t chunk = (len > (64u * 1024u * 1024u)) ? (64u * 1024u * 1024u) : len;
        if (fwrite(p, 1, chunk, fp) != chunk) return -1;
        p   += chunk;
        len -= chunk;
    }
    return 0;
}

static int pad_file_to(FILE *fp, uint64_t *cur_off, uint64_t align) {
    uint64_t target = q3_align_up(*cur_off, align);
    uint8_t zeros[ARL_PAGE_ALIGN];
    memset(zeros, 0, sizeof(zeros));
    while (*cur_off < target) {
        uint64_t rem = target - *cur_off;
        size_t step = (rem > sizeof(zeros)) ? sizeof(zeros) : (size_t)rem;
        if (fwrite(zeros, 1, step, fp) != step) return -1;
        *cur_off += step;
    }
    return 0;
}

static int pack_write_f32_1d(
    FILE               *fp,
    uint64_t           *cur_off,
    const st_archive_t *ar,
    const char         *tname,
    uint32_t            expected_len,
    uint64_t           *out_off
) {
    const st_tensor_entry_t *te = st_find_tensor(ar, tname);
    if (!te || te->ndim != 1 || te->shape[0] != expected_len) {
        fprintf(stderr, "[pack] ERROR: Tensor '%s' missing or shape mismatch (expected [%u])\n",
                tname, expected_len);
        return -1;
    }
    if (pad_file_to(fp, cur_off, ARL_CACHELINE_BYTES) != 0) return -1;
    *out_off = *cur_off;

    float *tmp = (float *)malloc((size_t)expected_len * sizeof(float));
    if (!tmp) return -1;
    convert_src_row_to_f32(st_tensor_raw_ptr(ar, te), te->dtype, 0, expected_len, tmp);

    int rc = write_exact_bytes(fp, tmp, (size_t)expected_len * sizeof(float));
    free(tmp);
    if (rc != 0) return -1;
    *cur_off += (uint64_t)expected_len * sizeof(float);
    return 0;
}

static int pack_write_q8_2d(
    FILE               *fp,
    uint64_t           *cur_off,
    arl_threadpool_t   *pool,
    const st_archive_t *ar,
    const char         *tname,
    uint32_t            rows,
    uint32_t            cols,
    uint64_t           *out_off
) {
    const st_tensor_entry_t *te = st_find_tensor(ar, tname);
    if (!te || te->ndim != 2 || te->shape[0] != rows || te->shape[1] != cols) {
        fprintf(stderr, "[pack] ERROR: Tensor '%s' missing or shape mismatch (expected [%u, %u])\n",
                tname, rows, cols);
        return -1;
    }
    if (pad_file_to(fp, cur_off, ARL_CACHELINE_BYTES) != 0) return -1;
    *out_off = *cur_off;

    const int chunk_rows = 4096;
    size_t nb = cols / QK_BLOCK;
    block_q8_0_t *buf = (block_q8_0_t *)malloc((size_t)chunk_rows * nb * sizeof(block_q8_0_t));
    if (!buf) return -1;

    size_t elem_bytes = (te->dtype == ST_F32) ? 4u : 2u;
    const uint8_t *raw = st_tensor_raw_ptr(ar, te);

    for (uint32_t r0 = 0; r0 < rows; r0 += (uint32_t)chunk_rows) {
        uint32_t cnt = (rows - r0 > (uint32_t)chunk_rows) ? (uint32_t)chunk_rows : (rows - r0);
        pack_quant_ctx_t qctx = {
            .src_base = raw + (size_t)r0 * (size_t)cols * elem_bytes,
            .dtype    = te->dtype,
            .cols     = (int)cols,
            .dst_q4   = NULL,
            .dst_q8   = buf
        };
        arl_pool_parallel_for(pool, (int)cnt, 16, 0, task_quant_rows, &qctx);
        size_t bytes = (size_t)cnt * nb * sizeof(block_q8_0_t);
        if (write_exact_bytes(fp, buf, bytes) != 0) { free(buf); return -1; }
        *cur_off += bytes;
    }

    free(buf);
    return 0;
}

static int pack_append_q4_matrix(
    FILE               *fp,
    uint64_t           *cur_off,
    arl_threadpool_t   *pool,
    const st_archive_t *ar,
    const char         *tname,
    uint32_t            rows,
    uint32_t            cols
) {
    const st_tensor_entry_t *te = st_find_tensor(ar, tname);
    if (!te || te->ndim != 2 || te->shape[0] != rows || te->shape[1] != cols) {
        fprintf(stderr, "[pack] ERROR: Tensor '%s' missing or shape mismatch (expected [%u, %u])\n",
                tname, rows, cols);
        return -1;
    }

    size_t nb = cols / QK_BLOCK;
    size_t total_bytes = (size_t)rows * nb * sizeof(block_q4_arl_t);
    block_q4_arl_t *buf = (block_q4_arl_t *)malloc(total_bytes);
    if (!buf) return -1;

    pack_quant_ctx_t qctx = {
        .src_base = st_tensor_raw_ptr(ar, te),
        .dtype    = te->dtype,
        .cols     = (int)cols,
        .dst_q4   = buf,
        .dst_q8   = NULL
    };
    arl_pool_parallel_for(pool, (int)rows, 16, 0, task_quant_rows, &qctx);

    int rc = write_exact_bytes(fp, buf, total_bytes);
    free(buf);
    if (rc != 0) return -1;
    *cur_off += total_bytes;
    return 0;
}

/* ============================================================================
 * Main Packer Pipeline
 * ============================================================================ */

int qwen3_pack_hf_to_q3bin(
    const char              *hf_dir_path,
    const char              *out_q3bin_path,
    const qwen3_pack_spec_t *spec,
    int                      num_threads,
    int                      verbose
) {
    double t0 = arl_time_ms();
    st_archive_t ar;
    memset(&ar, 0, sizeof(ar));

    if (st_discover_shards(&ar, hf_dir_path) != 0) {
        fprintf(stderr, "[pack] ERROR: No valid .safetensors shards found in '%s'\n", hf_dir_path);
        st_close_all(&ar);
        return -1;
    }
    if (verbose) {
        printf("[pack] Indexed %d .safetensors shard(s) (%d tensors)\n", ar.num_shards, ar.num_tensors);
    }

    uint8_t *tok_blob = NULL;
    uint64_t tok_size = 0;
    uint32_t n_merges = 0;
    if (compile_tokenizer_json_to_blob(hf_dir_path, spec->vocab_size, &tok_blob, &tok_size, &n_merges) != 0) {
        st_close_all(&ar);
        return -1;
    }
    if (verbose) {
        printf("[pack] Compiled tokenizer.json: %u vocab, %u BPE merges (%.2f MB blob)\n",
               spec->vocab_size, n_merges, (double)tok_size / (1024.0 * 1024.0));
    }

    FILE *fp = fopen(out_q3bin_path, "wb");
    if (!fp) {
        fprintf(stderr, "[pack] ERROR: Cannot open '%s' for writing\n", out_q3bin_path);
        free(tok_blob);
        st_close_all(&ar);
        return -1;
    }

    arl_threadpool_t *pool = arl_pool_create(num_threads, 0);

    q3bin_header_t hdr;
    memset(&hdr, 0, sizeof(hdr));
    hdr.magic             = Q3BIN_MAGIC;
    hdr.version           = Q3BIN_VERSION;
    hdr.flags             = spec->flags;
    hdr.vocab_size        = spec->vocab_size;
    hdr.hidden_size       = spec->hidden_size;
    hdr.intermediate_size = spec->intermediate_size;
    hdr.num_layers        = spec->num_layers;
    hdr.num_q_heads       = spec->num_q_heads;
    hdr.num_kv_heads      = spec->num_kv_heads;
    hdr.head_dim          = spec->head_dim;
    hdr.max_seq_len       = spec->max_seq_len;
    hdr.rms_eps           = spec->rms_eps;
    hdr.rope_theta        = spec->rope_theta;
    hdr.tok_endoftext     = spec->tok_endoftext;
    hdr.tok_im_start      = spec->tok_im_start;
    hdr.tok_im_end        = spec->tok_im_end;
    hdr.tok_think_open    = spec->tok_think_open;
    hdr.tok_think_close   = spec->tok_think_close;
    hdr.num_merges        = n_merges;

    /* Reserve page-aligned header space at start of file */
    uint64_t cur_off = sizeof(hdr);
    if (write_exact_bytes(fp, &hdr, sizeof(hdr)) != 0 ||
        pad_file_to(fp, &cur_off, ARL_PAGE_ALIGN) != 0) {
        goto fail;
    }

    /* 1. Write Tokenizer Blob */
    hdr.tokenizer_blob_off  = cur_off;
    hdr.tokenizer_blob_size = tok_size;
    if (write_exact_bytes(fp, tok_blob, (size_t)tok_size) != 0) goto fail;
    cur_off += tok_size;
    free(tok_blob);
    tok_blob = NULL;

    /* 2. Write Q8_0 embed_tokens [vocab_size, hidden_size] */
    if (verbose) printf("[pack] Quantizing model.embed_tokens.weight (Q8_0)...\n");
    if (pack_write_q8_2d(fp, &cur_off, pool, &ar, "model.embed_tokens.weight",
                         spec->vocab_size, spec->hidden_size, &hdr.embed_tokens_off) != 0) {
        goto fail;
    }

    /* 3. Write 36 Transformer Layers (Fused QKV + Fused GateUp in VNNI Q4_ARL) */
    const uint32_t q_dim  = spec->num_q_heads  * spec->head_dim;
    const uint32_t kv_dim = spec->num_kv_heads * spec->head_dim;

    for (uint32_t l = 0; l < spec->num_layers; l++) {
        if (verbose) {
            printf("\r[pack] Packing layer %2u / %2u (fused QKV + QK-Norm + fused GateUp Q4_ARL)...",
                   l + 1, spec->num_layers);
            fflush(stdout);
        }
        char name[128];

        snprintf(name, sizeof(name), "model.layers.%u.input_layernorm.weight", l);
        if (pack_write_f32_1d(fp, &cur_off, &ar, name, spec->hidden_size, &hdr.layers[l].input_norm_off) != 0) goto fail;

        /* Fused Q + K + V contiguous rows */
        if (pad_file_to(fp, &cur_off, ARL_CACHELINE_BYTES) != 0) goto fail;
        hdr.layers[l].wqkv_off = cur_off;

        snprintf(name, sizeof(name), "model.layers.%u.self_attn.q_proj.weight", l);
        if (pack_append_q4_matrix(fp, &cur_off, pool, &ar, name, q_dim, spec->hidden_size) != 0) goto fail;
        snprintf(name, sizeof(name), "model.layers.%u.self_attn.k_proj.weight", l);
        if (pack_append_q4_matrix(fp, &cur_off, pool, &ar, name, kv_dim, spec->hidden_size) != 0) goto fail;
        snprintf(name, sizeof(name), "model.layers.%u.self_attn.v_proj.weight", l);
        if (pack_append_q4_matrix(fp, &cur_off, pool, &ar, name, kv_dim, spec->hidden_size) != 0) goto fail;

        snprintf(name, sizeof(name), "model.layers.%u.self_attn.q_norm.weight", l);
        if (pack_write_f32_1d(fp, &cur_off, &ar, name, spec->head_dim, &hdr.layers[l].q_norm_off) != 0) goto fail;

        snprintf(name, sizeof(name), "model.layers.%u.self_attn.k_norm.weight", l);
        if (pack_write_f32_1d(fp, &cur_off, &ar, name, spec->head_dim, &hdr.layers[l].k_norm_off) != 0) goto fail;

        if (pad_file_to(fp, &cur_off, ARL_CACHELINE_BYTES) != 0) goto fail;
        hdr.layers[l].wo_off = cur_off;
        snprintf(name, sizeof(name), "model.layers.%u.self_attn.o_proj.weight", l);
        if (pack_append_q4_matrix(fp, &cur_off, pool, &ar, name, spec->hidden_size, q_dim) != 0) goto fail;

        snprintf(name, sizeof(name), "model.layers.%u.post_attention_layernorm.weight", l);
        if (pack_write_f32_1d(fp, &cur_off, &ar, name, spec->hidden_size, &hdr.layers[l].post_attn_norm_off) != 0) goto fail;

        /* Fused Gate + Up contiguous rows */
        if (pad_file_to(fp, &cur_off, ARL_CACHELINE_BYTES) != 0) goto fail;
        hdr.layers[l].w_gate_up_off = cur_off;

        snprintf(name, sizeof(name), "model.layers.%u.mlp.gate_proj.weight", l);
        if (pack_append_q4_matrix(fp, &cur_off, pool, &ar, name, spec->intermediate_size, spec->hidden_size) != 0) goto fail;
        snprintf(name, sizeof(name), "model.layers.%u.mlp.up_proj.weight", l);
        if (pack_append_q4_matrix(fp, &cur_off, pool, &ar, name, spec->intermediate_size, spec->hidden_size) != 0) goto fail;

        if (pad_file_to(fp, &cur_off, ARL_CACHELINE_BYTES) != 0) goto fail;
        hdr.layers[l].w_down_off = cur_off;
        snprintf(name, sizeof(name), "model.layers.%u.mlp.down_proj.weight", l);
        if (pack_append_q4_matrix(fp, &cur_off, pool, &ar, name, spec->hidden_size, spec->intermediate_size) != 0) goto fail;
    }
    if (verbose) printf("\n");

    /* 4. Final RMSNorm + Untied Q8_0 lm_head [vocab_size, hidden_size] */
    if (pack_write_f32_1d(fp, &cur_off, &ar, "model.norm.weight", spec->hidden_size, &hdr.final_norm_off) != 0) goto fail;

    if (verbose) printf("[pack] Quantizing lm_head.weight (Q8_0)...\n");
    if (pack_write_q8_2d(fp, &cur_off, pool, &ar, "lm_head.weight",
                         spec->vocab_size, spec->hidden_size, &hdr.lm_head_off) != 0) {
        goto fail;
    }

    if (pad_file_to(fp, &cur_off, ARL_PAGE_ALIGN) != 0) goto fail;
    hdr.total_file_bytes = cur_off;

    /* Seek back to byte 0 and write finalized header */
    if (fseek(fp, 0, SEEK_SET) != 0 || write_exact_bytes(fp, &hdr, sizeof(hdr)) != 0) {
        goto fail;
    }

    fclose(fp);
    arl_pool_destroy(pool);
    st_close_all(&ar);

    if (verbose) {
        printf("[pack] Done in %.2f s -> '%s' (%.2f GB)\n",
               (arl_time_ms() - t0) / 1000.0,
               out_q3bin_path,
               (double)hdr.total_file_bytes / (1024.0 * 1024.0 * 1024.0));
    }
    return 0;

fail:
    fclose(fp);
    free(tok_blob);
    arl_pool_destroy(pool);
    st_close_all(&ar);
    return -1;
}
