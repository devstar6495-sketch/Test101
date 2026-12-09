#ifndef QWEN3_TOKENIZER_H
#define QWEN3_TOKENIZER_H

#include <stdint.h>
#include <stddef.h>
#include "qwen3_spec.h"

/* ============================================================================
 * Qwen/Qwen3-8B Exact Byte-Level BPE Tokenizer + ChatML Formatter
 *   - Zero runtime unicode-to-byte conversion: pieces are pre-decoded raw bytes
 *   - O(1) 64-bit open-addressed hash table for adjacent BPE pair merge lookup
 *   - Longest-match special-token splitter (<|im_start|>, <|im_end|>, <think>...)
 *   - Qwen3 pre-tokenization splitter (contractions, UTF-8 letters, single digits)
 * ============================================================================ */

typedef struct {
    uint32_t left_id;
    uint32_t right_id;
    uint32_t merged_id;
} q3_bpe_merge_t;

typedef struct {
    uint64_t key;       /* ((uint64_t)left_id << 32) | right_id; UINT64_MAX = empty */
    uint32_t rank;
    uint32_t merged_id;
} q3_merge_ht_entry_t;

typedef struct {
    uint32_t id;
    uint16_t len;
    const uint8_t *bytes;
} q3_special_tok_t;

typedef struct {
    uint32_t  vocab_size;
    uint32_t  num_merges;

    /* Pointers directly into memory-mapped .q3bin tokenizer blob */
    const uint8_t **piece_bytes;
    uint16_t       *piece_lens;
    uint8_t        *piece_flags; /* bit 0 = special / added token */

    /* Direct single-byte -> token ID lookup [0..255] */
    int32_t         byte_tokens[256];

    /* Special tokens sorted by descending length for greedy exact matching */
    q3_special_tok_t *specials;
    uint32_t          num_specials;

    /* Open-addressed hash table for merge pair -> (rank, merged_id) */
    q3_merge_ht_entry_t *merge_ht;
    uint32_t             merge_ht_mask;

    uint32_t tok_endoftext;
    uint32_t tok_im_start;
    uint32_t tok_im_end;
    uint32_t tok_think_open;
    uint32_t tok_think_close;
} qwen3_tokenizer_t;

int  qwen3_tokenizer_init_from_blob(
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
);

void qwen3_tokenizer_free(qwen3_tokenizer_t *tok);

/*
 * Encodes UTF-8 string into token IDs.
 * If allow_special != 0, recognizes special tokens like <|im_start|>, <|im_end|>, <think>, </think>.
 * Returns number of tokens written (up to max_tokens), or -1 on error.
 */
int qwen3_tokenizer_encode(
    const qwen3_tokenizer_t *tok,
    const char              *text,
    size_t                   text_len,
    int                      allow_special,
    uint32_t                *out_tokens,
    int                      max_tokens
);

/* Returns raw UTF-8 bytes and sets *out_len for a single token ID */
const uint8_t *qwen3_tokenizer_decode(
    const qwen3_tokenizer_t *tok,
    uint32_t                 token_id,
    uint16_t                *out_len
);

/*
 * Appends a formatted ChatML turn to an existing UTF-8 conversation buffer:
 *   [optional <|im_start|>system\n{sys}<|im_end|>\n]
 *   <|im_start|>user\n{user_msg}<|im_end|>\n
 *   <|im_start|>assistant\n
 *   If enable_thinking == 0: appends "<think>\n\n</think>\n\n" (Qwen3 /no_think fast reply)
 *   If enable_thinking != 0: appends "<think>\n" (Qwen3 /think reasoning trace)
 */
int qwen3_format_chatml_turn(
    char       *dst,
    size_t      dst_cap,
    const char *system_prompt, /* NULL if none or subsequent turn */
    const char *user_msg,
    int         enable_thinking
);

/* GPT-2 / Qwen Byte-to-Unicode inverse helper used by offline packer & tests */
int qwen3_gpt2_piece_to_bytes(
    const char *utf8_piece,
    size_t      piece_len,
    uint8_t    *out_bytes,
    size_t      out_cap
);

#endif /* QWEN3_TOKENIZER_H */
