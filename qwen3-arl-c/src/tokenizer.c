#include "../include/tokenizer.h"
#include <stdlib.h>
#include <string.h>
#include <stdio.h>

/* ============================================================================
 * Hash Helpers for BPE Merge Table
 * ============================================================================ */

static inline uint64_t q3_hash_pair(uint64_t key) {
    key ^= key >> 33;
    key *= 0xff51afd7ed558ccdULL;
    key ^= key >> 33;
    key *= 0xc4ceb9fe1a85ec53ULL;
    key ^= key >> 33;
    return key;
}

static void q3_ht_insert(
    q3_merge_ht_entry_t *ht,
    uint32_t             mask,
    uint32_t             left_id,
    uint32_t             right_id,
    uint32_t             rank,
    uint32_t             merged_id
) {
    uint64_t key = ((uint64_t)left_id << 32) | (uint64_t)right_id;
    uint32_t slot = (uint32_t)q3_hash_pair(key) & mask;
    while (ht[slot].key != UINT64_MAX) {
        if (ht[slot].key == key) return; /* keep earliest rank */
        slot = (slot + 1u) & mask;
    }
    ht[slot].key       = key;
    ht[slot].rank      = rank;
    ht[slot].merged_id = merged_id;
}

static inline int q3_ht_lookup(
    const q3_merge_ht_entry_t *ht,
    uint32_t                   mask,
    uint32_t                   left_id,
    uint32_t                   right_id,
    uint32_t                  *out_rank,
    uint32_t                  *out_merged
) {
    if (!ht) return 0;
    uint64_t key = ((uint64_t)left_id << 32) | (uint64_t)right_id;
    uint32_t slot = (uint32_t)q3_hash_pair(key) & mask;
    while (ht[slot].key != UINT64_MAX) {
        if (ht[slot].key == key) {
            *out_rank   = ht[slot].rank;
            *out_merged = ht[slot].merged_id;
            return 1;
        }
        slot = (slot + 1u) & mask;
    }
    return 0;
}

static int cmp_special_desc(const void *a, const void *b) {
    const q3_special_tok_t *sa = (const q3_special_tok_t *)a;
    const q3_special_tok_t *sb = (const q3_special_tok_t *)b;
    if (sb->len != sa->len) return (int)sb->len - (int)sa->len;
    return (sa->id < sb->id) ? -1 : 1;
}

/* ============================================================================
 * Blob Format:
 *   [vocab_size entries]: uint16_t len, uint8_t flags, uint8_t bytes[len]
 *   [aligned to 4 bytes]
 *   [num_merges entries]: q3_bpe_merge_t { left_id, right_id, merged_id }
 * ============================================================================ */

int qwen3_tokenizer_init_from_blob(
    qwen3_tokenizer_t *tok,
    const uint8_t     *blob,
    uint64_t           blob_size,
    uint32_t           vocab_size,
    uint32_t           num_merges,
    uint32_t           tok_eot,
    uint32_t           tok_im_start,
    uint32_t           tok_im_end,
    uint32_t           tok_think_open,
    uint32_t           tok_think_close
) {
    memset(tok, 0, sizeof(*tok));
    for (int i = 0; i < 256; i++) tok->byte_tokens[i] = -1;

    tok->vocab_size      = vocab_size;
    tok->num_merges      = num_merges;
    tok->tok_endoftext   = tok_eot;
    tok->tok_im_start    = tok_im_start;
    tok->tok_im_end      = tok_im_end;
    tok->tok_think_open  = tok_think_open;
    tok->tok_think_close = tok_think_close;

    tok->piece_bytes = (const uint8_t **)calloc(vocab_size, sizeof(uint8_t *));
    tok->piece_lens  = (uint16_t *)calloc(vocab_size, sizeof(uint16_t));
    tok->piece_flags = (uint8_t *)calloc(vocab_size, sizeof(uint8_t));
    if (!tok->piece_bytes || !tok->piece_lens || !tok->piece_flags) {
        qwen3_tokenizer_free(tok);
        return -1;
    }

    uint64_t pos = 0;
    uint32_t spec_count = 0;

    for (uint32_t id = 0; id < vocab_size; id++) {
        if (pos + 3 > blob_size) {
            qwen3_tokenizer_free(tok);
            return -1;
        }
        uint16_t plen;
        memcpy(&plen, blob + pos, 2);
        uint8_t flags = blob[pos + 2];
        pos += 3;

        if (pos + plen > blob_size) {
            qwen3_tokenizer_free(tok);
            return -1;
        }
        tok->piece_bytes[id] = blob + pos;
        tok->piece_lens[id]  = plen;
        tok->piece_flags[id] = flags;
        pos += plen;

        if ((flags & 1u) == 0 && plen == 1 && tok->byte_tokens[tok->piece_bytes[id][0]] < 0) {
            tok->byte_tokens[tok->piece_bytes[id][0]] = (int32_t)id;
        }
        if ((flags & 1u) != 0 && plen > 0) {
            spec_count++;
        }
    }

    if (spec_count > 0) {
        tok->specials = (q3_special_tok_t *)malloc(spec_count * sizeof(q3_special_tok_t));
        if (!tok->specials) {
            qwen3_tokenizer_free(tok);
            return -1;
        }
        uint32_t si = 0;
        for (uint32_t id = 0; id < vocab_size; id++) {
            if ((tok->piece_flags[id] & 1u) != 0 && tok->piece_lens[id] > 0) {
                tok->specials[si].id    = id;
                tok->specials[si].len   = tok->piece_lens[id];
                tok->specials[si].bytes = tok->piece_bytes[id];
                si++;
            }
        }
        tok->num_specials = si;
        qsort(tok->specials, tok->num_specials, sizeof(q3_special_tok_t), cmp_special_desc);
    }

    pos = (pos + 3ULL) & ~3ULL;
    if (num_merges > 0) {
        if (pos + (uint64_t)num_merges * sizeof(q3_bpe_merge_t) > blob_size) {
            qwen3_tokenizer_free(tok);
            return -1;
        }
        uint32_t cap = 1024u;
        while (cap < num_merges * 2u) cap <<= 1;
        tok->merge_ht = (q3_merge_ht_entry_t *)malloc((size_t)cap * sizeof(q3_merge_ht_entry_t));
        if (!tok->merge_ht) {
            qwen3_tokenizer_free(tok);
            return -1;
        }
        for (uint32_t i = 0; i < cap; i++) tok->merge_ht[i].key = UINT64_MAX;
        tok->merge_ht_mask = cap - 1u;

        const q3_bpe_merge_t *merges = (const q3_bpe_merge_t *)(blob + pos);
        for (uint32_t r = 0; r < num_merges; r++) {
            q3_ht_insert(tok->merge_ht, tok->merge_ht_mask,
                         merges[r].left_id, merges[r].right_id, r, merges[r].merged_id);
        }
    }
    return 0;
}

void qwen3_tokenizer_free(qwen3_tokenizer_t *tok) {
    if (!tok) return;
    free((void *)tok->piece_bytes);
    free(tok->piece_lens);
    free(tok->piece_flags);
    free(tok->specials);
    free(tok->merge_ht);
    memset(tok, 0, sizeof(*tok));
}

const uint8_t *qwen3_tokenizer_decode(
    const qwen3_tokenizer_t *tok,
    uint32_t                 token_id,
    uint16_t                *out_len
) {
    if (!tok || token_id >= tok->vocab_size) {
        if (out_len) *out_len = 0;
        return (const uint8_t *)"";
    }
    if (out_len) *out_len = tok->piece_lens[token_id];
    return tok->piece_bytes[token_id];
}

/* ============================================================================
 * UTF-8 Classification & Qwen3 Pre-Tokenizer Chunking
 *   Matches Qwen2.5 / Qwen3 regex:
 *   (?i:'s|'t|'re|'ve|'m|'ll|'d)|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+
 *   Crucial Qwen3 property: \p{N} matches ONE single digit per pre-token!
 * ============================================================================ */

static size_t q3_utf8_decode_cp(const uint8_t *s, size_t len, uint32_t *cp) {
    if (len == 0) { *cp = 0; return 0; }
    uint8_t b0 = s[0];
    if (b0 < 0x80u) { *cp = b0; return 1; }
    if ((b0 & 0xE0u) == 0xC0u && len >= 2 && (s[1] & 0xC0u) == 0x80u) {
        *cp = ((uint32_t)(b0 & 0x1Fu) << 6) | (uint32_t)(s[1] & 0x3Fu);
        return 2;
    }
    if ((b0 & 0xF0u) == 0xE0u && len >= 3 && (s[1] & 0xC0u) == 0x80u && (s[2] & 0xC0u) == 0x80u) {
        *cp = ((uint32_t)(b0 & 0x0Fu) << 12) | ((uint32_t)(s[1] & 0x3Fu) << 6) | (uint32_t)(s[2] & 0x3Fu);
        return 3;
    }
    if ((b0 & 0xF8u) == 0xF0u && len >= 4 &&
        (s[1] & 0xC0u) == 0x80u && (s[2] & 0xC0u) == 0x80u && (s[3] & 0xC0u) == 0x80u) {
        *cp = ((uint32_t)(b0 & 0x07u) << 18) | ((uint32_t)(s[1] & 0x3Fu) << 12) |
              ((uint32_t)(s[2] & 0x3Fu) << 6)  | (uint32_t)(s[3] & 0x3Fu);
        return 4;
    }
    *cp = b0;
    return 1;
}

static int q3_is_ws(uint32_t cp) {
    return cp == ' ' || cp == '\t' || cp == '\n' || cp == '\r' || cp == '\v' || cp == '\f' || cp == 0x00A0u || cp == 0x3000u;
}

static int q3_is_newline(uint32_t cp) {
    return cp == '\r' || cp == '\n';
}

static int q3_is_digit(uint32_t cp) {
    return (cp >= '0' && cp <= '9') || (cp >= 0xFF10u && cp <= 0xFF19u);
}

static int q3_is_letter(uint32_t cp) {
    if ((cp >= 'A' && cp <= 'Z') || (cp >= 'a' && cp <= 'z')) return 1;
    if (cp >= 0x00C0u && cp <= 0x02AFu && cp != 0x00D7u && cp != 0x00F7u) return 1;
    if (cp >= 0x0370u && cp <= 0x1FFFu) return 1;
    if (cp >= 0x3040u && cp <= 0x30FFu) return 1;
    if (cp >= 0x3400u && cp <= 0x9FFFu) return 1;
    if (cp >= 0xAC00u && cp <= 0xD7AFu) return 1;
    return 0;
}

static inline char q3_ascii_lower(uint8_t c) {
    return (c >= 'A' && c <= 'Z') ? (char)(c + 32) : (char)c;
}

/* Returns byte length of the next Qwen3 pre-token starting at s[0..len-1] */
static size_t q3_next_pretoken(const uint8_t *s, size_t len) {
    if (len == 0) return 0;

    /* 1. Contractions: (?i:'s|'t|'re|'ve|'m|'ll|'d) */
    if (s[0] == '\'' && len >= 2) {
        char c1 = q3_ascii_lower(s[1]);
        if (len >= 3) {
            char c2 = q3_ascii_lower(s[2]);
            if ((c1 == 'r' && c2 == 'e') || (c1 == 'v' && c2 == 'e') || (c1 == 'l' && c2 == 'l')) {
                return 3;
            }
        }
        if (c1 == 's' || c1 == 't' || c1 == 'm' || c1 == 'd') {
            return 2;
        }
    }

    uint32_t cp0 = 0;
    size_t n0 = q3_utf8_decode_cp(s, len, &cp0);

    /* 2. Single digit: \p{N} */
    if (q3_is_digit(cp0)) {
        return n0;
    }

    /* 3. [^\r\n\p{L}\p{N}]?\p{L}+ */
    if (q3_is_letter(cp0)) {
        size_t pos = n0;
        while (pos < len) {
            uint32_t cp = 0;
            size_t adv = q3_utf8_decode_cp(s + pos, len - pos, &cp);
            if (!q3_is_letter(cp)) break;
            pos += adv;
        }
        return pos;
    }
    if (!q3_is_newline(cp0) && !q3_is_digit(cp0) && n0 < len) {
        uint32_t cp1 = 0;
        size_t n1 = q3_utf8_decode_cp(s + n0, len - n0, &cp1);
        if (q3_is_letter(cp1)) {
            size_t pos = n0 + n1;
            while (pos < len) {
                uint32_t cp = 0;
                size_t adv = q3_utf8_decode_cp(s + pos, len - pos, &cp);
                if (!q3_is_letter(cp)) break;
                pos += adv;
            }
            return pos;
        }
    }

    /* 4. ?[^\s\p{L}\p{N}]+[\r\n]* */
    if (!q3_is_ws(cp0) && !q3_is_letter(cp0) && !q3_is_digit(cp0)) {
        size_t pos = n0;
        while (pos < len) {
            uint32_t cp = 0;
            size_t adv = q3_utf8_decode_cp(s + pos, len - pos, &cp);
            if (q3_is_ws(cp) || q3_is_letter(cp) || q3_is_digit(cp)) break;
            pos += adv;
        }
        while (pos < len && (s[pos] == '\r' || s[pos] == '\n')) pos++;
        return pos;
    }
    if (cp0 == ' ' && n0 < len) {
        uint32_t cp1 = 0;
        size_t n1 = q3_utf8_decode_cp(s + n0, len - n0, &cp1);
        if (!q3_is_ws(cp1) && !q3_is_letter(cp1) && !q3_is_digit(cp1)) {
            size_t pos = n0 + n1;
            while (pos < len) {
                uint32_t cp = 0;
                size_t adv = q3_utf8_decode_cp(s + pos, len - pos, &cp);
                if (q3_is_ws(cp) || q3_is_letter(cp) || q3_is_digit(cp)) break;
                pos += adv;
            }
            while (pos < len && (s[pos] == '\r' || s[pos] == '\n')) pos++;
            return pos;
        }
    }

    /* 5. Whitespace & Newlines: \s*[\r\n]+ | \s+(?!\S) | \s+ */
    if (q3_is_ws(cp0)) {
        size_t pos = 0;
        int saw_nl = 0;
        while (pos < len) {
            uint32_t cp = 0;
            size_t adv = q3_utf8_decode_cp(s + pos, len - pos, &cp);
            if (!q3_is_ws(cp)) break;
            if (q3_is_newline(cp)) saw_nl = 1;
            else if (saw_nl) break; /* stop after [\r\n]+ run */
            pos += adv;
        }
        if (saw_nl || pos == len) return pos;
        /* \s+(?!\S): if followed by non-whitespace and >1 spaces, leave last space attached to next word */
        if (pos > n0 && s[pos - 1] == ' ') {
            return pos - 1;
        }
        return pos;
    }

    return n0;
}

/* BPE encode a single pre-token chunk of raw bytes */
static int q3_bpe_encode_chunk(
    const qwen3_tokenizer_t *tok,
    const uint8_t           *chunk,
    size_t                   chunk_len,
    uint32_t                *out_tokens,
    int                      max_tokens
) {
    if (chunk_len == 0) return 0;

    uint32_t stack_buf[512];
    uint32_t *work = (chunk_len <= 512) ? stack_buf : (uint32_t *)malloc(chunk_len * sizeof(uint32_t));
    if (!work) return -1;

    int n = 0;
    for (size_t i = 0; i < chunk_len; i++) {
        int32_t id = tok->byte_tokens[chunk[i]];
        if (id >= 0) {
            work[n++] = (uint32_t)id;
        }
    }

    while (n >= 2 && tok->merge_ht != NULL) {
        uint32_t best_rank   = UINT32_MAX;
        uint32_t best_merged = 0;
        int      best_idx    = -1;

        for (int i = 0; i < n - 1; i++) {
            uint32_t r = 0, m = 0;
            if (q3_ht_lookup(tok->merge_ht, tok->merge_ht_mask, work[i], work[i + 1], &r, &m)) {
                if (r < best_rank) {
                    best_rank   = r;
                    best_merged = m;
                    best_idx    = i;
                }
            }
        }
        if (best_idx < 0) break;

        work[best_idx] = best_merged;
        for (int i = best_idx + 1; i < n - 1; i++) {
            work[i] = work[i + 1];
        }
        n--;
    }

    int written = (n <= max_tokens) ? n : max_tokens;
    for (int i = 0; i < written; i++) out_tokens[i] = work[i];
    if (work != stack_buf) free(work);
    return written;
}

static int q3_encode_ordinary_span(
    const qwen3_tokenizer_t *tok,
    const uint8_t           *s,
    size_t                   len,
    uint32_t                *out_tokens,
    int                      max_tokens
) {
    int total = 0;
    size_t pos = 0;
    while (pos < len && total < max_tokens) {
        size_t clen = q3_next_pretoken(s + pos, len - pos);
        if (clen == 0) clen = 1;
        int got = q3_bpe_encode_chunk(tok, s + pos, clen, out_tokens + total, max_tokens - total);
        if (got < 0) return -1;
        total += got;
        pos += clen;
    }
    return total;
}

int qwen3_tokenizer_encode(
    const qwen3_tokenizer_t *tok,
    const char              *text,
    size_t                   text_len,
    int                      allow_special,
    uint32_t                *out_tokens,
    int                      max_tokens
) {
    if (!tok || !text || max_tokens <= 0) return 0;
    const uint8_t *bytes = (const uint8_t *)text;

    if (!allow_special || tok->num_specials == 0) {
        return q3_encode_ordinary_span(tok, bytes, text_len, out_tokens, max_tokens);
    }

    int total = 0;
    size_t seg_start = 0;
    size_t i = 0;

    while (i < text_len && total < max_tokens) {
        const q3_special_tok_t *matched = NULL;
        /* Fast filter: Qwen special tokens start with '<' */
        if (bytes[i] == '<' || tok->num_specials <= 32) {
            for (uint32_t s = 0; s < tok->num_specials; s++) {
                uint16_t slen = tok->specials[s].len;
                if (i + slen <= text_len && memcmp(bytes + i, tok->specials[s].bytes, slen) == 0) {
                    matched = &tok->specials[s];
                    break;
                }
            }
        }
        if (matched) {
            if (i > seg_start) {
                int got = q3_encode_ordinary_span(
                    tok, bytes + seg_start, i - seg_start, out_tokens + total, max_tokens - total);
                if (got < 0) return -1;
                total += got;
            }
            if (total < max_tokens) {
                out_tokens[total++] = matched->id;
            }
            i += matched->len;
            seg_start = i;
        } else {
            i++;
        }
    }

    if (seg_start < text_len && total < max_tokens) {
        int got = q3_encode_ordinary_span(
            tok, bytes + seg_start, text_len - seg_start, out_tokens + total, max_tokens - total);
        if (got < 0) return -1;
        total += got;
    }
    return total;
}

int qwen3_format_chatml_turn(
    char       *dst,
    size_t      dst_cap,
    const char *system_prompt,
    const char *user_msg,
    int         enable_thinking
) {
    const char *think_suffix = enable_thinking
        ? "<think>\n"
        : "<think>\n\n</think>\n\n";

    int written;
    if (system_prompt && system_prompt[0] != '\0') {
        written = snprintf(
            dst, dst_cap,
            "<|im_start|>system\n%s<|im_end|>\n"
            "<|im_start|>user\n%s<|im_end|>\n"
            "<|im_start|>assistant\n%s",
            system_prompt, user_msg, think_suffix
        );
    } else {
        written = snprintf(
            dst, dst_cap,
            "<|im_start|>user\n%s<|im_end|>\n"
            "<|im_start|>assistant\n%s",
            user_msg, think_suffix
        );
    }
    if (written < 0 || (size_t)written >= dst_cap) return -1;
    return written;
}

/* ============================================================================
 * GPT-2 / Qwen Byte-Level Unicode -> Raw Byte Decoder
 *   Maps codepoints in bytes_to_unicode() back to exact uint8_t [0..255].
 * ============================================================================ */

static void q3_init_gpt2_u2b(int16_t u2b[324]) {
    for (int i = 0; i < 324; i++) u2b[i] = -1;
    int n = 0;
    for (int b = 0; b < 256; b++) {
        int direct = (b >= 33 && b <= 126) || (b >= 161 && b <= 172) || (b >= 174 && b <= 255);
        if (direct) {
            u2b[b] = (int16_t)b;
        } else {
            u2b[256 + n] = (int16_t)b;
            n++;
        }
    }
}

int qwen3_gpt2_piece_to_bytes(
    const char *utf8_piece,
    size_t      piece_len,
    uint8_t    *out_bytes,
    size_t      out_cap
) {
    static int16_t u2b[324];
    static int inited = 0;
    if (!inited) {
        q3_init_gpt2_u2b(u2b);
        inited = 1;
    }

    size_t pos = 0;
    size_t out_n = 0;
    const uint8_t *s = (const uint8_t *)utf8_piece;

    while (pos < piece_len) {
        uint32_t cp = 0;
        size_t adv = q3_utf8_decode_cp(s + pos, piece_len - pos, &cp);
        if (adv == 0) break;
        pos += adv;

        if (cp < 324u && u2b[cp] >= 0) {
            if (out_n >= out_cap) return -1;
            out_bytes[out_n++] = (uint8_t)u2b[cp];
        } else {
            /* Fallback: preserve literal UTF-8 bytes (e.g., added special tokens) */
            if (out_n + adv > out_cap) return -1;
            memcpy(out_bytes + out_n, s + pos - adv, adv);
            out_n += adv;
        }
    }
    return (int)out_n;
}
