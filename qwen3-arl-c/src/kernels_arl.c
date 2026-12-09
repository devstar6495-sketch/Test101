#include "../include/kernels_arl.h"
#include <immintrin.h>
#include <math.h>
#include <string.h>

#if defined(_MSC_VER)
#include <intrin.h>
#else
#include <cpuid.h>
#endif

/* ============================================================================
 * Arrow Lake Hardware Intrinsics Wrappers
 *   - Compiles directly to `vpdpbssd` (AVX-VNNI-INT8) and `vbcstnesh2ps`
 *     (AVX-NE-CONVERT) under `-march=arrowlake`.
 *   - Provides bit-for-bit identical AVX2+F16C fallbacks if compiled without
 *     `-march=arrowlake` on older x86_64 test hosts.
 * ============================================================================ */

ARL_INLINE __m256i arl_dpbssd_256(__m256i acc, __m256i a_s8, __m256i b_s8) {
#if defined(__AVXVNNIINT8__)
    return _mm256_dpbssd_epi32(acc, a_s8, b_s8);
#else
    /*
     * Bit-identical saturation-free AVX2 equivalent for a, b in [-127, +127]:
     *   abs(a) in [0..127] (unsigned), sign(b, a) in [-127..127] (signed).
     *   Max pair sum = 127*127 + 127*127 = 32,258 <= 32,767 (zero int16 saturation).
     */
    const __m256i ones16 = _mm256_set1_epi16(1);
    __m256i a_u8  = _mm256_abs_epi8(a_s8);
    __m256i b_sgn = _mm256_sign_epi8(b_s8, a_s8);
    __m256i p16   = _mm256_maddubs_epi16(a_u8, b_sgn);
    __m256i p32   = _mm256_madd_epi16(p16, ones16);
    return _mm256_add_epi32(acc, p32);
#endif
}

ARL_INLINE __m256 arl_bcst_fp16_256(const uint16_t *p_fp16) {
#if defined(__AVXNECONVERT__)
    return _mm256_bcstnesh_ps((const void *)p_fp16);
#elif defined(__F16C__)
    __m128i vh = _mm_set1_epi16((short)(*p_fp16));
    return _mm256_cvtph_ps(vh);
#else
    return _mm256_set1_ps(arl_fp16_to_f32(*p_fp16));
#endif
}

ARL_INLINE float arl_hsum256_ps(__m256 v) {
    __m128 lo = _mm256_castps256_ps128(v);
    __m128 hi = _mm256_extractf128_ps(v, 1);
    __m128 s  = _mm_add_ps(lo, hi);
    __m128 shuf = _mm_movehdup_ps(s);
    s = _mm_add_ps(s, shuf);
    shuf = _mm_movehl_ps(shuf, s);
    s = _mm_add_ss(s, shuf);
    return _mm_cvtss_f32(s);
}

ARL_INLINE __m256 arl_unpack_q4_to_s8(__m128i raw16, __m256i mask_0f, __m256i bias_8) {
    (void)raw16; (void)mask_0f; (void)bias_8;
    return _mm256_setzero_ps(); /* unused helper placeholder */
}

ARL_INLINE __m256i arl_unpack_q4_bytes(__m128i raw16, __m256i mask_0f, __m256i bias_8) {
    /*
     * Low 128-bit lane  (bytes  0..15): raw16 & 0x0F         -> u[0..15]
     * High 128-bit lane (bytes 16..31): (raw16 >> 4) & 0x0F  -> u[16..31]
     * Subtract 8 -> signed q[0..31] in [-8, +7].
     */
    __m128i hi_shift = _mm_srli_epi16(raw16, 4);
    __m256i combined = _mm256_set_m128i(hi_shift, raw16);
    __m256i nibbles  = _mm256_and_si256(combined, mask_0f);
    return _mm256_sub_epi8(nibbles, bias_8);
}

/* ============================================================================
 * FP16 / BF16 Conversions (F16C + AVX2)
 * ============================================================================ */

uint16_t arl_f32_to_fp16(float x) {
#if defined(__F16C__)
    __m128 vx = _mm_set_ss(x);
    __m128i vh = _mm_cvtps_ph(vx, _MM_FROUND_TO_NEAREST_INT);
    return (uint16_t)_mm_extract_epi16(vh, 0);
#else
    uint32_t f;
    memcpy(&f, &x, 4);
    uint32_t sign = (f >> 16) & 0x8000u;
    int32_t  exp  = (int32_t)((f >> 23) & 0xFFu) - 127 + 15;
    uint32_t mant = f & 0x007FFFFFu;
    if (exp <= 0) {
        if (exp < -10) return (uint16_t)sign;
        mant = (mant | 0x00800000u) >> (1 - exp);
        return (uint16_t)(sign | ((mant + 0x00001000u) >> 13));
    } else if (exp == 0xFF - 127 + 15) {
        return (uint16_t)(sign | 0x7C00u | (mant ? 0x0200u : 0u));
    } else if (exp > 30) {
        return (uint16_t)(sign | 0x7C00u);
    }
    return (uint16_t)(sign | ((uint32_t)exp << 10) | ((mant + 0x00001000u) >> 13));
#endif
}

float arl_fp16_to_f32(uint16_t h) {
#if defined(__F16C__)
    __m128i vh = _mm_cvtsi32_si128((int)h);
    __m128  vx = _mm256_castps256_ps128(_mm256_cvtph_ps(vh));
    return _mm_cvtss_f32(vx);
#else
    uint32_t sign = (uint32_t)(h & 0x8000u) << 16;
    uint32_t exp  = (h >> 10) & 0x1Fu;
    uint32_t mant = h & 0x03FFu;
    uint32_t f;
    if (exp == 0) {
        if (mant == 0) {
            f = sign;
        } else {
            exp = 1;
            while ((mant & 0x0400u) == 0) { mant <<= 1; exp--; }
            mant &= 0x03FFu;
            f = sign | ((exp + (127 - 15)) << 23) | (mant << 13);
        }
    } else if (exp == 31) {
        f = sign | 0x7F800000u | (mant << 13);
    } else {
        f = sign | ((exp + (127 - 15)) << 23) | (mant << 13);
    }
    float out;
    memcpy(&out, &f, 4);
    return out;
#endif
}

void arl_bf16_to_f32_vec(const uint16_t *ARL_RESTRICT src_bf16, float *ARL_RESTRICT dst_f32, size_t n) {
    size_t i = 0;
#if defined(__AVXNECONVERT__)
    for (; i + 16 <= n; i += 16) {
        /* AVX-NE-CONVERT hardware even/odd BF16 -> FP32 + linear interleave */
        const __m256bh *p = (const __m256bh *)(src_bf16 + i);
        __m256 even = _mm256_cvtneebf16_ps(p);
        __m256 odd  = _mm256_cvtneobf16_ps(p);
        __m256 lo   = _mm256_unpacklo_ps(even, odd);
        __m256 hi   = _mm256_unpackhi_ps(even, odd);
        __m256 r0   = _mm256_permute2f128_ps(lo, hi, 0x20);
        __m256 r1   = _mm256_permute2f128_ps(lo, hi, 0x31);
        _mm256_storeu_ps(dst_f32 + i,     r0);
        _mm256_storeu_ps(dst_f32 + i + 8, r1);
    }
#endif
    for (; i + 8 <= n; i += 8) {
        __m128i bf  = _mm_loadu_si128((const __m128i *)(src_bf16 + i));
        __m256i u32 = _mm256_slli_epi32(_mm256_cvtepu16_epi32(bf), 16);
        _mm256_storeu_ps(dst_f32 + i, _mm256_castsi256_ps(u32));
    }
    for (; i < n; i++) {
        uint32_t u = (uint32_t)src_bf16[i] << 16;
        memcpy(&dst_f32[i], &u, 4);
    }
}

void arl_f32_to_fp16_vec(const float *ARL_RESTRICT src_f32, uint16_t *ARL_RESTRICT dst_fp16, size_t n) {
    size_t i = 0;
#if defined(__F16C__)
    for (; i + 8 <= n; i += 8) {
        __m256  vf = _mm256_loadu_ps(src_f32 + i);
        __m128i vh = _mm256_cvtps_ph(vf, _MM_FROUND_TO_NEAREST_INT);
        _mm_storeu_si128((__m128i *)(dst_fp16 + i), vh);
    }
#endif
    for (; i < n; i++) {
        dst_fp16[i] = arl_f32_to_fp16(src_f32[i]);
    }
}

void arl_fp16_to_f32_vec(const uint16_t *ARL_RESTRICT src_fp16, float *ARL_RESTRICT dst_f32, size_t n) {
    size_t i = 0;
#if defined(__F16C__)
    for (; i + 8 <= n; i += 8) {
        __m128i vh = _mm_loadu_si128((const __m128i *)(src_fp16 + i));
        __m256  vf = _mm256_cvtph_ps(vh);
        _mm256_storeu_ps(dst_f32 + i, vf);
    }
#endif
    for (; i < n; i++) {
        dst_f32[i] = arl_fp16_to_f32(src_fp16[i]);
    }
}

/* ============================================================================
 * Offline & Runtime Quantizers
 * ============================================================================ */

void arl_quantize_row_q8_0(const float *ARL_RESTRICT src, block_q8_0_t *ARL_RESTRICT dst, int K) {
    const int nb = K / QK_BLOCK;
    for (int b = 0; b < nb; b++) {
        const float *xb = src + b * QK_BLOCK;
        float max_abs = 0.0f;
        for (int i = 0; i < QK_BLOCK; i++) {
            float a = fabsf(xb[i]);
            if (a > max_abs) max_abs = a;
        }
        float d = max_abs / 127.0f;
        uint16_t d_h = arl_f32_to_fp16(d);
        float d_actual = arl_fp16_to_f32(d_h);
        float inv_d = (d_actual > 0.0f) ? (1.0f / d_actual) : 0.0f;

        dst[b].d_fp16 = d_h;
        for (int i = 0; i < QK_BLOCK; i++) {
            int q = (int)lrintf(xb[i] * inv_d);
            if (q >  127) q =  127;
            if (q < -127) q = -127;
            dst[b].qs[i] = (int8_t)q;
        }
    }
}

void arl_quantize_row_q4_arl(const float *ARL_RESTRICT src, block_q4_arl_t *ARL_RESTRICT dst, int K) {
    const int nb = K / QK_BLOCK;
    for (int b = 0; b < nb; b++) {
        const float *xb = src + b * QK_BLOCK;
        float max_pos = 0.0f;
        float max_neg = 0.0f;
        for (int i = 0; i < QK_BLOCK; i++) {
            float v = xb[i];
            if (v > max_pos)  max_pos = v;
            if (-v > max_neg) max_neg = -v;
        }
        /* Asymmetric-bound symmetric scale avoids clipping +max_pos at +7 */
        float d_pos = max_pos / 7.0f;
        float d_neg = max_neg / 8.0f;
        float d = (d_pos > d_neg) ? d_pos : d_neg;
        uint16_t d_h = arl_f32_to_fp16(d);
        float d_actual = arl_fp16_to_f32(d_h);
        float inv_d = (d_actual > 0.0f) ? (1.0f / d_actual) : 0.0f;

        dst[b].d_fp16 = d_h;
        for (int i = 0; i < 16; i++) {
            int q0 = (int)lrintf(xb[i]      * inv_d) + 8;
            int q1 = (int)lrintf(xb[i + 16] * inv_d) + 8;
            if (q0 < 0) q0 = 0; else if (q0 > 15) q0 = 15;
            if (q1 < 0) q1 = 0; else if (q1 > 15) q1 = 15;
            dst[b].qs[i] = (uint8_t)((q0 & 0x0F) | ((q1 & 0x0F) << 4));
        }
    }
}

void arl_dequantize_row_q8_0(const block_q8_0_t *ARL_RESTRICT src, float *ARL_RESTRICT dst, int K) {
    const int nb = K / QK_BLOCK;
    for (int b = 0; b < nb; b++) {
        __m256 vd = arl_bcst_fp16_256(&src[b].d_fp16);
        const int8_t *qs = src[b].qs;
        for (int g = 0; g < 32; g += 8) {
            __m128i b8  = _mm_loadl_epi64((const __m128i *)(qs + g));
            __m256i i32 = _mm256_cvtepi8_epi32(b8);
            __m256  f32 = _mm256_mul_ps(_mm256_cvtepi32_ps(i32), vd);
            _mm256_storeu_ps(dst + b * QK_BLOCK + g, f32);
        }
    }
}

void arl_dequantize_row_q4_arl(const block_q4_arl_t *ARL_RESTRICT src, float *ARL_RESTRICT dst, int K) {
    const int nb = K / QK_BLOCK;
    const __m256i mask_0f = _mm256_set1_epi8(0x0F);
    const __m256i bias_8  = _mm256_set1_epi8(8);
    int8_t ARL_ALIGN64 tmp[32];

    for (int b = 0; b < nb; b++) {
        __m256  vd    = arl_bcst_fp16_256(&src[b].d_fp16);
        __m128i raw16 = _mm_loadu_si128((const __m128i *)src[b].qs);
        __m256i s8    = arl_unpack_q4_bytes(raw16, mask_0f, bias_8);
        _mm256_store_si256((__m256i *)tmp, s8);
        for (int g = 0; g < 32; g += 8) {
            __m128i b8  = _mm_loadl_epi64((const __m128i *)(tmp + g));
            __m256i i32 = _mm256_cvtepi8_epi32(b8);
            __m256  f32 = _mm256_mul_ps(_mm256_cvtepi32_ps(i32), vd);
            _mm256_storeu_ps(dst + b * QK_BLOCK + g, f32);
        }
    }
}

void arl_quantize_act_q8(
    const float *ARL_RESTRICT x,
    int8_t      *ARL_RESTRICT x_qs,
    float       *ARL_RESTRICT x_scales,
    int K
) {
    const int nb = K / QK_BLOCK;
    const __m256 sign_mask = _mm256_set1_ps(-0.0f);
    const __m256i min_s8   = _mm256_set1_epi8(-127);

    for (int b = 0; b < nb; b++) {
        const float *xb = x + b * QK_BLOCK;
        __m256 v0 = _mm256_loadu_ps(xb +  0);
        __m256 v1 = _mm256_loadu_ps(xb +  8);
        __m256 v2 = _mm256_loadu_ps(xb + 16);
        __m256 v3 = _mm256_loadu_ps(xb + 24);

        __m256 m0 = _mm256_max_ps(_mm256_andnot_ps(sign_mask, v0), _mm256_andnot_ps(sign_mask, v1));
        __m256 m1 = _mm256_max_ps(_mm256_andnot_ps(sign_mask, v2), _mm256_andnot_ps(sign_mask, v3));
        __m256 m  = _mm256_max_ps(m0, m1);

        /* Horizontal max of 8 floats */
        __m128 m128 = _mm_max_ps(_mm256_castps256_ps128(m), _mm256_extractf128_ps(m, 1));
        m128 = _mm_max_ps(m128, _mm_movehl_ps(m128, m128));
        m128 = _mm_max_ss(m128, _mm_movehdup_ps(m128));
        float max_abs = _mm_cvtss_f32(m128);

        float scale     = max_abs / 127.0f;
        float inv_scale = (max_abs > 0.0f) ? (127.0f / max_abs) : 0.0f;
        x_scales[b] = scale;

        __m256 vinv = _mm256_set1_ps(inv_scale);
        __m256i i0  = _mm256_cvtps_epi32(_mm256_mul_ps(v0, vinv));
        __m256i i1  = _mm256_cvtps_epi32(_mm256_mul_ps(v1, vinv));
        __m256i i2  = _mm256_cvtps_epi32(_mm256_mul_ps(v2, vinv));
        __m256i i3  = _mm256_cvtps_epi32(_mm256_mul_ps(v3, vinv));

        /* Pack int32 -> int16 -> int8 with 0xD8 cross-lane un-scrambling */
        __m256i p16_0 = _mm256_permute4x64_epi64(_mm256_packs_epi32(i0, i1), 0xD8);
        __m256i p16_1 = _mm256_permute4x64_epi64(_mm256_packs_epi32(i2, i3), 0xD8);
        __m256i p8    = _mm256_permute4x64_epi64(_mm256_packs_epi16(p16_0, p16_1), 0xD8);
        p8 = _mm256_max_epi8(p8, min_s8);

        _mm256_storeu_si256((__m256i *)(x_qs + b * QK_BLOCK), p8);
    }
}

/* ============================================================================
 * 4-Row Register-Blocked Q4_ARL x Q8 GEMV & GEMM (Arrow Lake AVX-VNNI-INT8)
 * ============================================================================ */

void arl_gemv_q4_rows(
    const block_q4_arl_t *ARL_RESTRICT W,
    const int8_t         *ARL_RESTRICT x_qs,
    const float          *ARL_RESTRICT x_scales,
    float                *ARL_RESTRICT y,
    int row_start,
    int row_end,
    int K,
    int accumulate
) {
    const int nb = K / QK_BLOCK;
    const __m256i mask_0f = _mm256_set1_epi8(0x0F);
    const __m256i bias_8  = _mm256_set1_epi8(8);
    const __m256i zero    = _mm256_setzero_si256();

    int r = row_start;
    for (; r + 4 <= row_end; r += 4) {
        const block_q4_arl_t *w0 = W + (size_t)(r + 0) * nb;
        const block_q4_arl_t *w1 = W + (size_t)(r + 1) * nb;
        const block_q4_arl_t *w2 = W + (size_t)(r + 2) * nb;
        const block_q4_arl_t *w3 = W + (size_t)(r + 3) * nb;

        __m256 acc0 = _mm256_setzero_ps();
        __m256 acc1 = _mm256_setzero_ps();
        __m256 acc2 = _mm256_setzero_ps();
        __m256 acc3 = _mm256_setzero_ps();

        for (int b = 0; b < nb; b++) {
            __m256i vx   = _mm256_loadu_si256((const __m256i *)(x_qs + b * QK_BLOCK));
            __m256  vd_x = _mm256_set1_ps(x_scales[b]);

            __m256i ws0 = arl_unpack_q4_bytes(_mm_loadu_si128((const __m128i *)w0[b].qs), mask_0f, bias_8);
            __m256i ws1 = arl_unpack_q4_bytes(_mm_loadu_si128((const __m128i *)w1[b].qs), mask_0f, bias_8);
            __m256i ws2 = arl_unpack_q4_bytes(_mm_loadu_si128((const __m128i *)w2[b].qs), mask_0f, bias_8);
            __m256i ws3 = arl_unpack_q4_bytes(_mm_loadu_si128((const __m128i *)w3[b].qs), mask_0f, bias_8);

            __m256i dp0 = arl_dpbssd_256(zero, ws0, vx);
            __m256i dp1 = arl_dpbssd_256(zero, ws1, vx);
            __m256i dp2 = arl_dpbssd_256(zero, ws2, vx);
            __m256i dp3 = arl_dpbssd_256(zero, ws3, vx);

            __m256 s0 = _mm256_mul_ps(arl_bcst_fp16_256(&w0[b].d_fp16), vd_x);
            __m256 s1 = _mm256_mul_ps(arl_bcst_fp16_256(&w1[b].d_fp16), vd_x);
            __m256 s2 = _mm256_mul_ps(arl_bcst_fp16_256(&w2[b].d_fp16), vd_x);
            __m256 s3 = _mm256_mul_ps(arl_bcst_fp16_256(&w3[b].d_fp16), vd_x);

            acc0 = _mm256_fmadd_ps(_mm256_cvtepi32_ps(dp0), s0, acc0);
            acc1 = _mm256_fmadd_ps(_mm256_cvtepi32_ps(dp1), s1, acc1);
            acc2 = _mm256_fmadd_ps(_mm256_cvtepi32_ps(dp2), s2, acc2);
            acc3 = _mm256_fmadd_ps(_mm256_cvtepi32_ps(dp3), s3, acc3);
        }

        float sum0 = arl_hsum256_ps(acc0);
        float sum1 = arl_hsum256_ps(acc1);
        float sum2 = arl_hsum256_ps(acc2);
        float sum3 = arl_hsum256_ps(acc3);

        if (accumulate) {
            y[r + 0] += sum0;
            y[r + 1] += sum1;
            y[r + 2] += sum2;
            y[r + 3] += sum3;
        } else {
            y[r + 0] = sum0;
            y[r + 1] = sum1;
            y[r + 2] = sum2;
            y[r + 3] = sum3;
        }
    }

    for (; r < row_end; r++) {
        const block_q4_arl_t *wr = W + (size_t)r * nb;
        __m256 acc = _mm256_setzero_ps();
        for (int b = 0; b < nb; b++) {
            __m256i vx   = _mm256_loadu_si256((const __m256i *)(x_qs + b * QK_BLOCK));
            __m256  vd_x = _mm256_set1_ps(x_scales[b]);
            __m256i ws   = arl_unpack_q4_bytes(_mm_loadu_si128((const __m128i *)wr[b].qs), mask_0f, bias_8);
            __m256i dp   = arl_dpbssd_256(zero, ws, vx);
            __m256  s    = _mm256_mul_ps(arl_bcst_fp16_256(&wr[b].d_fp16), vd_x);
            acc = _mm256_fmadd_ps(_mm256_cvtepi32_ps(dp), s, acc);
        }
        float sum = arl_hsum256_ps(acc);
        if (accumulate) y[r] += sum; else y[r] = sum;
    }
}

/*
 * Batched Prefill GEMM: unpacks each weight row block ONCE and multiplies across
 * M prompt tokens in 4-token x 2-row register tiles (reads DDR5 weights 1x instead of Mx!).
 */
void arl_gemm_q4_rows(
    const block_q4_arl_t *ARL_RESTRICT W,
    const int8_t         *ARL_RESTRICT X_qs,
    const float          *ARL_RESTRICT X_scales,
    float                *ARL_RESTRICT Y,
    int M,
    int N_stride,
    int row_start,
    int row_end,
    int K,
    int accumulate
) {
    const int nb = K / QK_BLOCK;
    const __m256i mask_0f = _mm256_set1_epi8(0x0F);
    const __m256i bias_8  = _mm256_set1_epi8(8);
    const __m256i zero    = _mm256_setzero_si256();

    int r = row_start;
    for (; r + 2 <= row_end; r += 2) {
        const block_q4_arl_t *w0 = W + (size_t)(r + 0) * nb;
        const block_q4_arl_t *w1 = W + (size_t)(r + 1) * nb;

        int m = 0;
        for (; m + 4 <= M; m += 4) {
            __m256 a00 = _mm256_setzero_ps(), a01 = _mm256_setzero_ps();
            __m256 a10 = _mm256_setzero_ps(), a11 = _mm256_setzero_ps();
            __m256 a20 = _mm256_setzero_ps(), a21 = _mm256_setzero_ps();
            __m256 a30 = _mm256_setzero_ps(), a31 = _mm256_setzero_ps();

            for (int b = 0; b < nb; b++) {
                __m256i ws0 = arl_unpack_q4_bytes(_mm_loadu_si128((const __m128i *)w0[b].qs), mask_0f, bias_8);
                __m256i ws1 = arl_unpack_q4_bytes(_mm_loadu_si128((const __m128i *)w1[b].qs), mask_0f, bias_8);
                __m256  dw0 = arl_bcst_fp16_256(&w0[b].d_fp16);
                __m256  dw1 = arl_bcst_fp16_256(&w1[b].d_fp16);

                const int8_t *x0 = X_qs + (size_t)(m + 0) * K + b * QK_BLOCK;
                const int8_t *x1 = X_qs + (size_t)(m + 1) * K + b * QK_BLOCK;
                const int8_t *x2 = X_qs + (size_t)(m + 2) * K + b * QK_BLOCK;
                const int8_t *x3 = X_qs + (size_t)(m + 3) * K + b * QK_BLOCK;

                __m256i vx0 = _mm256_loadu_si256((const __m256i *)x0);
                __m256i vx1 = _mm256_loadu_si256((const __m256i *)x1);
                __m256i vx2 = _mm256_loadu_si256((const __m256i *)x2);
                __m256i vx3 = _mm256_loadu_si256((const __m256i *)x3);

                __m256 dx0 = _mm256_set1_ps(X_scales[(size_t)(m + 0) * nb + b]);
                __m256 dx1 = _mm256_set1_ps(X_scales[(size_t)(m + 1) * nb + b]);
                __m256 dx2 = _mm256_set1_ps(X_scales[(size_t)(m + 2) * nb + b]);
                __m256 dx3 = _mm256_set1_ps(X_scales[(size_t)(m + 3) * nb + b]);

                a00 = _mm256_fmadd_ps(_mm256_cvtepi32_ps(arl_dpbssd_256(zero, ws0, vx0)), _mm256_mul_ps(dw0, dx0), a00);
                a01 = _mm256_fmadd_ps(_mm256_cvtepi32_ps(arl_dpbssd_256(zero, ws1, vx0)), _mm256_mul_ps(dw1, dx0), a01);
                a10 = _mm256_fmadd_ps(_mm256_cvtepi32_ps(arl_dpbssd_256(zero, ws0, vx1)), _mm256_mul_ps(dw0, dx1), a10);
                a11 = _mm256_fmadd_ps(_mm256_cvtepi32_ps(arl_dpbssd_256(zero, ws1, vx1)), _mm256_mul_ps(dw1, dx1), a11);
                a20 = _mm256_fmadd_ps(_mm256_cvtepi32_ps(arl_dpbssd_256(zero, ws0, vx2)), _mm256_mul_ps(dw0, dx2), a20);
                a21 = _mm256_fmadd_ps(_mm256_cvtepi32_ps(arl_dpbssd_256(zero, ws1, vx2)), _mm256_mul_ps(dw1, dx2), a21);
                a30 = _mm256_fmadd_ps(_mm256_cvtepi32_ps(arl_dpbssd_256(zero, ws0, vx3)), _mm256_mul_ps(dw0, dx3), a30);
                a31 = _mm256_fmadd_ps(_mm256_cvtepi32_ps(arl_dpbssd_256(zero, ws1, vx3)), _mm256_mul_ps(dw1, dx3), a31);
            }

            float v00 = arl_hsum256_ps(a00), v01 = arl_hsum256_ps(a01);
            float v10 = arl_hsum256_ps(a10), v11 = arl_hsum256_ps(a11);
            float v20 = arl_hsum256_ps(a20), v21 = arl_hsum256_ps(a21);
            float v30 = arl_hsum256_ps(a30), v31 = arl_hsum256_ps(a31);

            if (accumulate) {
                Y[(size_t)(m + 0) * N_stride + r + 0] += v00; Y[(size_t)(m + 0) * N_stride + r + 1] += v01;
                Y[(size_t)(m + 1) * N_stride + r + 0] += v10; Y[(size_t)(m + 1) * N_stride + r + 1] += v11;
                Y[(size_t)(m + 2) * N_stride + r + 0] += v20; Y[(size_t)(m + 2) * N_stride + r + 1] += v21;
                Y[(size_t)(m + 3) * N_stride + r + 0] += v30; Y[(size_t)(m + 3) * N_stride + r + 1] += v31;
            } else {
                Y[(size_t)(m + 0) * N_stride + r + 0] = v00; Y[(size_t)(m + 0) * N_stride + r + 1] = v01;
                Y[(size_t)(m + 1) * N_stride + r + 0] = v10; Y[(size_t)(m + 1) * N_stride + r + 1] = v11;
                Y[(size_t)(m + 2) * N_stride + r + 0] = v20; Y[(size_t)(m + 2) * N_stride + r + 1] = v21;
                Y[(size_t)(m + 3) * N_stride + r + 0] = v30; Y[(size_t)(m + 3) * N_stride + r + 1] = v31;
            }
        }

        for (; m < M; m++) {
            arl_gemv_q4_rows(
                W,
                X_qs + (size_t)m * K,
                X_scales + (size_t)m * nb,
                Y + (size_t)m * N_stride,
                r, r + 2, K, accumulate
            );
        }
    }

    for (; r < row_end; r++) {
        for (int m = 0; m < M; m++) {
            arl_gemv_q4_rows(
                W,
                X_qs + (size_t)m * K,
                X_scales + (size_t)m * nb,
                Y + (size_t)m * N_stride,
                r, r + 1, K, accumulate
            );
        }
    }
}

void arl_gemv_q8_rows(
    const block_q8_0_t   *ARL_RESTRICT W,
    const int8_t         *ARL_RESTRICT x_qs,
    const float          *ARL_RESTRICT x_scales,
    float                *ARL_RESTRICT y,
    int row_start,
    int row_end,
    int K
) {
    const int nb = K / QK_BLOCK;
    const __m256i zero = _mm256_setzero_si256();

    int r = row_start;
    for (; r + 4 <= row_end; r += 4) {
        const block_q8_0_t *w0 = W + (size_t)(r + 0) * nb;
        const block_q8_0_t *w1 = W + (size_t)(r + 1) * nb;
        const block_q8_0_t *w2 = W + (size_t)(r + 2) * nb;
        const block_q8_0_t *w3 = W + (size_t)(r + 3) * nb;

        __m256 acc0 = _mm256_setzero_ps();
        __m256 acc1 = _mm256_setzero_ps();
        __m256 acc2 = _mm256_setzero_ps();
        __m256 acc3 = _mm256_setzero_ps();

        for (int b = 0; b < nb; b++) {
            __m256i vx   = _mm256_loadu_si256((const __m256i *)(x_qs + b * QK_BLOCK));
            __m256  vd_x = _mm256_set1_ps(x_scales[b]);

            __m256i ws0 = _mm256_loadu_si256((const __m256i *)w0[b].qs);
            __m256i ws1 = _mm256_loadu_si256((const __m256i *)w1[b].qs);
            __m256i ws2 = _mm256_loadu_si256((const __m256i *)w2[b].qs);
            __m256i ws3 = _mm256_loadu_si256((const __m256i *)w3[b].qs);

            __m256i dp0 = arl_dpbssd_256(zero, ws0, vx);
            __m256i dp1 = arl_dpbssd_256(zero, ws1, vx);
            __m256i dp2 = arl_dpbssd_256(zero, ws2, vx);
            __m256i dp3 = arl_dpbssd_256(zero, ws3, vx);

            __m256 s0 = _mm256_mul_ps(arl_bcst_fp16_256(&w0[b].d_fp16), vd_x);
            __m256 s1 = _mm256_mul_ps(arl_bcst_fp16_256(&w1[b].d_fp16), vd_x);
            __m256 s2 = _mm256_mul_ps(arl_bcst_fp16_256(&w2[b].d_fp16), vd_x);
            __m256 s3 = _mm256_mul_ps(arl_bcst_fp16_256(&w3[b].d_fp16), vd_x);

            acc0 = _mm256_fmadd_ps(_mm256_cvtepi32_ps(dp0), s0, acc0);
            acc1 = _mm256_fmadd_ps(_mm256_cvtepi32_ps(dp1), s1, acc1);
            acc2 = _mm256_fmadd_ps(_mm256_cvtepi32_ps(dp2), s2, acc2);
            acc3 = _mm256_fmadd_ps(_mm256_cvtepi32_ps(dp3), s3, acc3);
        }

        y[r + 0] = arl_hsum256_ps(acc0);
        y[r + 1] = arl_hsum256_ps(acc1);
        y[r + 2] = arl_hsum256_ps(acc2);
        y[r + 3] = arl_hsum256_ps(acc3);
    }

    for (; r < row_end; r++) {
        const block_q8_0_t *wr = W + (size_t)r * nb;
        __m256 acc = _mm256_setzero_ps();
        for (int b = 0; b < nb; b++) {
            __m256i vx   = _mm256_loadu_si256((const __m256i *)(x_qs + b * QK_BLOCK));
            __m256  vd_x = _mm256_set1_ps(x_scales[b]);
            __m256i ws   = _mm256_loadu_si256((const __m256i *)wr[b].qs);
            __m256i dp   = arl_dpbssd_256(zero, ws, vx);
            __m256  s    = _mm256_mul_ps(arl_bcst_fp16_256(&wr[b].d_fp16), vd_x);
            acc = _mm256_fmadd_ps(_mm256_cvtepi32_ps(dp), s, acc);
        }
        y[r] = arl_hsum256_ps(acc);
    }
}

/* ============================================================================
 * Vectorized RMSNorm, Per-Head QK-RMSNorm + Split-Half RoPE, SwiGLU, GQA
 * ============================================================================ */

void arl_rmsnorm_f32(
    float       *out,
    const float *x,
    const float *ARL_RESTRICT weight,
    int dim,
    float eps
) {
    __m256 vsum = _mm256_setzero_ps();
    int i = 0;
    for (; i + 8 <= dim; i += 8) {
        __m256 vx = _mm256_loadu_ps(x + i);
        vsum = _mm256_fmadd_ps(vx, vx, vsum);
    }
    float ss = arl_hsum256_ps(vsum);
    for (; i < dim; i++) ss += x[i] * x[i];

    float inv_rms = 1.0f / sqrtf(ss / (float)dim + eps);
    __m256 vscale = _mm256_set1_ps(inv_rms);

    i = 0;
    for (; i + 8 <= dim; i += 8) {
        __m256 vx = _mm256_loadu_ps(x + i);
        __m256 vw = _mm256_loadu_ps(weight + i);
        _mm256_storeu_ps(out + i, _mm256_mul_ps(_mm256_mul_ps(vx, vscale), vw));
    }
    for (; i < dim; i++) {
        out[i] = (x[i] * inv_rms) * weight[i];
    }
}

void arl_qknorm_rope_heads(
    float       *ARL_RESTRICT heads,
    const float *ARL_RESTRICT norm_weight,
    const float *ARL_RESTRICT cos_half,
    const float *ARL_RESTRICT sin_half,
    int num_heads,
    int head_dim,
    float eps
) {
    const int half = head_dim / 2;
    for (int h = 0; h < num_heads; h++) {
        float *hd = heads + (size_t)h * head_dim;
        /* Step 1: Qwen3 per-head RMSNorm [head_dim=128] */
        arl_rmsnorm_f32(hd, hd, norm_weight, head_dim, eps);

        /* Step 2: GPT-NeoX split-half RoPE: rotate_half(x) = [-x2, x1] */
        int i = 0;
        for (; i + 8 <= half; i += 8) {
            __m256 x0 = _mm256_loadu_ps(hd + i);
            __m256 x1 = _mm256_loadu_ps(hd + half + i);
            __m256 c  = _mm256_loadu_ps(cos_half + i);
            __m256 s  = _mm256_loadu_ps(sin_half + i);

            __m256 y0 = _mm256_fmsub_ps(x0, c, _mm256_mul_ps(x1, s));
            __m256 y1 = _mm256_fmadd_ps(x1, c, _mm256_mul_ps(x0, s));

            _mm256_storeu_ps(hd + i,        y0);
            _mm256_storeu_ps(hd + half + i, y1);
        }
        for (; i < half; i++) {
            float x0 = hd[i];
            float x1 = hd[half + i];
            float c  = cos_half[i];
            float s  = sin_half[i];
            hd[i]        = x0 * c - x1 * s;
            hd[half + i] = x1 * c + x0 * s;
        }
    }
}

/* Fast Cephes-derived AVX2+FMA exp(x) accurate to ~1.5 ULP across [-88, +88] */
ARL_INLINE __m256 arl_exp256_ps(__m256 x) {
    const __m256 hi_clip = _mm256_set1_ps(88.3762626647949f);
    const __m256 lo_clip = _mm256_set1_ps(-88.3762626647949f);
    const __m256 log2e   = _mm256_set1_ps(1.44269504088896341f);
    const __m256 c1      = _mm256_set1_ps(0.693359375f);
    const __m256 c2      = _mm256_set1_ps(-2.12194440e-4f);

    const __m256 p0 = _mm256_set1_ps(1.9875691500e-4f);
    const __m256 p1 = _mm256_set1_ps(1.3981999507e-3f);
    const __m256 p2 = _mm256_set1_ps(8.3334519073e-3f);
    const __m256 p3 = _mm256_set1_ps(4.1665795894e-2f);
    const __m256 p4 = _mm256_set1_ps(1.6666665459e-1f);
    const __m256 p5 = _mm256_set1_ps(5.0000001201e-1f);
    const __m256 one = _mm256_set1_ps(1.0f);

    x = _mm256_min_ps(_mm256_max_ps(x, lo_clip), hi_clip);
    __m256 fx = _mm256_round_ps(_mm256_mul_ps(x, log2e), _MM_FROUND_TO_NEAREST_INT | _MM_FROUND_NO_EXC);
    x = _mm256_fnmadd_ps(fx, c1, x);
    x = _mm256_fnmadd_ps(fx, c2, x);

    __m256 z = _mm256_mul_ps(x, x);
    __m256 y = _mm256_fmadd_ps(p0, x, p1);
    y = _mm256_fmadd_ps(y, x, p2);
    y = _mm256_fmadd_ps(y, x, p3);
    y = _mm256_fmadd_ps(y, x, p4);
    y = _mm256_fmadd_ps(y, x, p5);
    y = _mm256_fmadd_ps(y, z, x);
    y = _mm256_add_ps(y, one);

    __m256i emm0 = _mm256_cvttps_epi32(fx);
    emm0 = _mm256_add_epi32(emm0, _mm256_set1_epi32(0x7F));
    emm0 = _mm256_slli_epi32(emm0, 23);
    return _mm256_mul_ps(y, _mm256_castsi256_ps(emm0));
}

void arl_swiglu_fused(
    float       *ARL_RESTRICT out,
    const float *ARL_RESTRICT gate_up,
    int start_idx,
    int end_idx,
    int inter_dim
) {
    const float *gate = gate_up;
    const float *up   = gate_up + inter_dim;
    const __m256 one      = _mm256_set1_ps(1.0f);
    const __m256 neg_zero = _mm256_set1_ps(-0.0f);

    int i = start_idx;
    for (; i + 8 <= end_idx; i += 8) {
        __m256 vg   = _mm256_loadu_ps(gate + i);
        __m256 vu   = _mm256_loadu_ps(up + i);
        __m256 nvg  = _mm256_xor_ps(vg, neg_zero);
        __m256 sig  = _mm256_div_ps(one, _mm256_add_ps(one, arl_exp256_ps(nvg)));
        __m256 silu = _mm256_mul_ps(vg, sig);
        _mm256_storeu_ps(out + i, _mm256_mul_ps(silu, vu));
    }
    for (; i < end_idx; i++) {
        float g = gate[i];
        float silu = g / (1.0f + expf(-g));
        out[i] = silu * up[i];
    }
}

void arl_gqa_online_attention_group(
    const float          *ARL_RESTRICT q_group,
    uint16_t *const      *ARL_RESTRICT k_block_ptrs,
    uint16_t *const      *ARL_RESTRICT v_block_ptrs,
    float                *ARL_RESTRICT out_group,
    int seq_len,
    int gqa_ratio,
    int head_dim,
    float scale
) {
    /*
     * Supports gqa_ratio <= 8 and head_dim <= 128 on stack (zero heap allocation).
     * For Qwen3-8B: gqa_ratio = 4, head_dim = 128.
     * Streams each FP16 K_t and V_t vector from L1/L2 cache ONCE and updates all
     * 4 grouped Query heads simultaneously (4x reduction in DDR5 KV bandwidth).
     */
    float ARL_ALIGN64 acc[8][128];
    float m_max[8];
    float l_sum[8];

    for (int r = 0; r < gqa_ratio; r++) {
        m_max[r] = -1e30f;
        l_sum[r] = 0.0f;
        memset(acc[r], 0, (size_t)head_dim * sizeof(float));
    }

    const int num_full_blocks = (seq_len + QWEN3_KV_BLOCK_TOKENS - 1) / QWEN3_KV_BLOCK_TOKENS;

    for (int blk = 0; blk < num_full_blocks; blk++) {
        const uint16_t *ARL_RESTRICT k_tile = k_block_ptrs[blk];
        const uint16_t *ARL_RESTRICT v_tile = v_block_ptrs[blk];
        int tok_count = seq_len - blk * QWEN3_KV_BLOCK_TOKENS;
        if (tok_count > QWEN3_KV_BLOCK_TOKENS) tok_count = QWEN3_KV_BLOCK_TOKENS;

        for (int t = 0; t < tok_count; t++) {
            const uint16_t *ARL_RESTRICT kt = k_tile + (size_t)t * head_dim;
            const uint16_t *ARL_RESTRICT vt = v_tile + (size_t)t * head_dim;

            float scores[8];
            if (gqa_ratio == 4 && head_dim == 128) {
                __m256 s0 = _mm256_setzero_ps();
                __m256 s1 = _mm256_setzero_ps();
                __m256 s2 = _mm256_setzero_ps();
                __m256 s3 = _mm256_setzero_ps();

                const float *q0 = q_group + 0 * 128;
                const float *q1 = q_group + 1 * 128;
                const float *q2 = q_group + 2 * 128;
                const float *q3 = q_group + 3 * 128;

                for (int d = 0; d < 128; d += 8) {
                    __m256 vk = _mm256_cvtph_ps(_mm_loadu_si128((const __m128i *)(kt + d)));
                    s0 = _mm256_fmadd_ps(_mm256_loadu_ps(q0 + d), vk, s0);
                    s1 = _mm256_fmadd_ps(_mm256_loadu_ps(q1 + d), vk, s1);
                    s2 = _mm256_fmadd_ps(_mm256_loadu_ps(q2 + d), vk, s2);
                    s3 = _mm256_fmadd_ps(_mm256_loadu_ps(q3 + d), vk, s3);
                }
                scores[0] = arl_hsum256_ps(s0) * scale;
                scores[1] = arl_hsum256_ps(s1) * scale;
                scores[2] = arl_hsum256_ps(s2) * scale;
                scores[3] = arl_hsum256_ps(s3) * scale;
            } else {
                for (int r = 0; r < gqa_ratio; r++) {
                    const float *qr = q_group + (size_t)r * head_dim;
                    __m256 sv = _mm256_setzero_ps();
                    int d = 0;
                    for (; d + 8 <= head_dim; d += 8) {
                        __m256 vk = _mm256_cvtph_ps(_mm_loadu_si128((const __m128i *)(kt + d)));
                        sv = _mm256_fmadd_ps(_mm256_loadu_ps(qr + d), vk, sv);
                    }
                    float sc = arl_hsum256_ps(sv);
                    for (; d < head_dim; d++) sc += qr[d] * arl_fp16_to_f32(kt[d]);
                    scores[r] = sc * scale;
                }
            }

            /* Online softmax rescale + V accumulation across grouped Q heads */
            float alpha[8];
            float p_val[8];
            for (int r = 0; r < gqa_ratio; r++) {
                float s = scores[r];
                if (s > m_max[r]) {
                    float a = expf(m_max[r] - s);
                    alpha[r] = a;
                    p_val[r] = 1.0f;
                    l_sum[r] = l_sum[r] * a + 1.0f;
                    m_max[r] = s;
                } else {
                    alpha[r] = 1.0f;
                    float p = expf(s - m_max[r]);
                    p_val[r] = p;
                    l_sum[r] += p;
                }
            }

            if (gqa_ratio == 4 && head_dim == 128) {
                __m256 va0 = _mm256_set1_ps(alpha[0]), vp0 = _mm256_set1_ps(p_val[0]);
                __m256 va1 = _mm256_set1_ps(alpha[1]), vp1 = _mm256_set1_ps(p_val[1]);
                __m256 va2 = _mm256_set1_ps(alpha[2]), vp2 = _mm256_set1_ps(p_val[2]);
                __m256 va3 = _mm256_set1_ps(alpha[3]), vp3 = _mm256_set1_ps(p_val[3]);

                for (int d = 0; d < 128; d += 8) {
                    __m256 vv = _mm256_cvtph_ps(_mm_loadu_si128((const __m128i *)(vt + d)));
                    _mm256_store_ps(acc[0] + d, _mm256_fmadd_ps(vp0, vv, _mm256_mul_ps(_mm256_load_ps(acc[0] + d), va0)));
                    _mm256_store_ps(acc[1] + d, _mm256_fmadd_ps(vp1, vv, _mm256_mul_ps(_mm256_load_ps(acc[1] + d), va1)));
                    _mm256_store_ps(acc[2] + d, _mm256_fmadd_ps(vp2, vv, _mm256_mul_ps(_mm256_load_ps(acc[2] + d), va2)));
                    _mm256_store_ps(acc[3] + d, _mm256_fmadd_ps(vp3, vv, _mm256_mul_ps(_mm256_load_ps(acc[3] + d), va3)));
                }
            } else {
                for (int r = 0; r < gqa_ratio; r++) {
                    __m256 va = _mm256_set1_ps(alpha[r]);
                    __m256 vp = _mm256_set1_ps(p_val[r]);
                    int d = 0;
                    for (; d + 8 <= head_dim; d += 8) {
                        __m256 vv = _mm256_cvtph_ps(_mm_loadu_si128((const __m128i *)(vt + d)));
                        _mm256_store_ps(acc[r] + d, _mm256_fmadd_ps(vp, vv, _mm256_mul_ps(_mm256_load_ps(acc[r] + d), va)));
                    }
                    for (; d < head_dim; d++) {
                        acc[r][d] = acc[r][d] * alpha[r] + p_val[r] * arl_fp16_to_f32(vt[d]);
                    }
                }
            }
        }
    }

    for (int r = 0; r < gqa_ratio; r++) {
        float inv_l = (l_sum[r] > 0.0f) ? (1.0f / l_sum[r]) : 0.0f;
        __m256 vinv = _mm256_set1_ps(inv_l);
        float *dst = out_group + (size_t)r * head_dim;
        int d = 0;
        for (; d + 8 <= head_dim; d += 8) {
            _mm256_storeu_ps(dst + d, _mm256_mul_ps(_mm256_load_ps(acc[r] + d), vinv));
        }
        for (; d < head_dim; d++) dst[d] = acc[r][d] * inv_l;
    }
}

/* ============================================================================
 * x86 CPUID Detection (Arrow Lake ISA Flags + Brand String)
 * ============================================================================ */

static void arl_cpuid_ex(int leaf, int subleaf, uint32_t regs[4]) {
#if defined(_MSC_VER)
    int info[4];
    __cpuidex(info, leaf, subleaf);
    for (int i = 0; i < 4; i++) regs[i] = (uint32_t)info[i];
#else
    __cpuid_count(leaf, subleaf, regs[0], regs[1], regs[2], regs[3]);
#endif
}

void arl_detect_cpu_isa(arl_cpu_isa_t *out) {
    memset(out, 0, sizeof(*out));
    uint32_t r[4] = {0};

    arl_cpuid_ex(1, 0, r);
    out->has_fma  = (r[2] >> 12) & 1;
    out->has_f16c = (r[2] >> 29) & 1;

    arl_cpuid_ex(7, 0, r);
    out->has_avx2 = (r[1] >> 5) & 1;

    /* CPUID.(EAX=07H, ECX=01H): EAX bit 4 = AVX-VNNI, EDX bit 4 = AVX-VNNI-INT8, EDX bit 5 = AVX-NE-CONVERT */
    arl_cpuid_ex(7, 1, r);
    out->has_avx_vnni      = (r[0] >> 4) & 1;
    out->has_avx_vnni_int8 = (r[3] >> 4) & 1;
    out->has_avx_ne_convert= (r[3] >> 5) & 1;

    uint32_t ext[4] = {0};
    arl_cpuid_ex(0x80000000, 0, ext);
    if (ext[0] >= 0x80000004u) {
        uint32_t b0[4], b1[4], b2[4];
        arl_cpuid_ex(0x80000002, 0, b0);
        arl_cpuid_ex(0x80000003, 0, b1);
        arl_cpuid_ex(0x80000004, 0, b2);
        memcpy(out->brand +  0, b0, 16);
        memcpy(out->brand + 16, b1, 16);
        memcpy(out->brand + 32, b2, 16);
        out->brand[48] = '\0';
    }
}
