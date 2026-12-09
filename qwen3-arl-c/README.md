# `qwen3-arl-c` — Bespoke Pure-C `Qwen/Qwen3-8B` Engine for ASUS ROG Strix G18 (`G815LM-TT129W`)

A zero-dependency, single-model, single-hardware LLM inference engine written **100% from scratch in C11** and hardcoded specifically for:

- **Model**: [`Qwen/Qwen3-8B`](https://huggingface.co/Qwen/Qwen3-8B) (`36` layers, `d_model = 4096`, `ffn = 12288`, `32Q / 8KV` GQA `4:1`, `head_dim = 128`, per-head `q_norm` & `k_norm`, split-half RoPE `theta = 1,000,000`, `40,960` native context, `151,936` untied vocab, dual `/think` & `/no_think` ChatML).
- **Laptop**: **ASUS ROG Strix G18 (`G815LM-TT129W`)**
  - **CPU**: Intel Core Ultra 9 275HX (Arrow Lake-HX: **8 Lion Cove P-cores** w/ 3 MB L2 each + **16 Skymont E-cores** w/ 4 MB L2 per 4-core cluster + 36 MB shared L3).
  - **SIMD ISA**: **`AVX-VNNI-INT8`** (`vpdpbssd` signed `int8 × int8 → int32`), **`AVX-NE-CONVERT`** (`vbcstnesh2ps` / `vcvtneebf162ps`), **`F16C`**, **`AVX2`**, and **`FMA3`**.
  - **Memory**: **32 GB DDR5-5600** dual-channel (~89.6 GB/s theoretical peak).
  - **Storage & OS**: **1 TB PCIe 4.0 NVMe SSD**, **Windows 11 Home 64-bit native** (`MapViewOfFile`, `PrefetchVirtualMemory`, `VirtualAlloc` lazy page commit, `GetLogicalProcessorInformationEx` + `WaitOnAddress` + EcoQoS E-core unthrottling, `Winsock2`).

---

## Architecture Highlights

1. **Zero-Parse `.q3bin` Archive (`qwen3_pack.exe`)**:
   - Pure-C converter reads raw Hugging Face `model-00001-of-00005.safetensors` .. `model-00005-of-00005.safetensors` + `tokenizer.json` directly (zero Python/PyTorch required).
   - **Pre-fuses `Q+K+V`** (`[6144, 4096]`) and **`Gate+Up`** (`[24576, 4096]`) matrices so input activations are quantized once per sub-layer.
   - **Pre-swizzles 4-bit nibbles (`Q4_ARL`)** for 256-bit `AVX-VNNI-INT8` lanes (`~5.2 GB` total archive with `Q8_0` `embed_tokens` and untied `lm_head`). Every matrix row lands on an exact **64-byte hardware cache-line boundary** with zero padding bytes.
2. **Core Ultra 9 275HX `8P + 16E` Hybrid Scheduler (`win32_platform.c`)**:
   - Discovers physical Lion Cove P-cores vs Skymont E-cores via `GetLogicalProcessorInformationEx`, disables Windows 11 EcoQoS clock throttling on E-cores (`THREAD_POWER_THROTTLING_EXECUTION_SPEED`), and uses lock-free atomic tile work-stealing + spin-then-`WaitOnAddress` barriers.
   - Startup micro-autotuner (`qwen3_engine_autotune_decode`) benchmarks live DDR5-5600 GEMV latency across `{8P, 8P+4E, 8P+8E, 8P+16E}` to pick the fastest decode worker count for your active Armoury Crate thermal profile.
3. **Blocked FP16 KV Cache + 4-Head GQA Online Softmax (`engine.c`, `kernels_arl.c`)**:
   - Reserves `5.625 GB` virtual address space for the full `40,960`-token context (`MEM_RESERVE`) and commits physical DDR5 RAM lazily in `256`-token (`36 MB`) blocks (`MEM_COMMIT`).
   - Streams contiguous `64 KB` FP16 `K`/`V` tiles once per 4 grouped Query heads (`4×` reduction in DDR5 KV bandwidth) with multi-turn longest-common-prefix KV reuse.

---

## Quick Start on Windows 11 (`G815LM-TT129W`)

### 1. Install LLVM Clang for Windows (or Visual Studio Clang / MinGW-w64 GCC 14+)
```powershell
winget install LLVM.LLVM
```

### 2. Build Native Binaries (`-O3 -march=arrowlake -flto`)
```bat
build.bat
```
Produces:
- `bin\qwen3_test.exe` — Hardware ISA, `AVX-VNNI-INT8` kernel precision, and synthetic `.safetensors` → `.q3bin` self-test suite
- `bin\qwen3_pack.exe` — Pure-C Hugging Face `.safetensors` + `tokenizer.json` → `.q3bin` packer
- `bin\qwen3.exe` — Interactive REPL, benchmark profiler, single-shot runner, and local OpenAI HTTP server

### 3. Run Hardware & Kernel Verification (< 2 seconds)
```bat
bin\qwen3_test.exe
```

### 4. Download `Qwen/Qwen3-8B` & Pack to `.q3bin`
Download the `Qwen/Qwen3-8B` repository files (`model-00001-of-00005.safetensors` .. `00005`, `tokenizer.json`) into e.g. `C:\models\Qwen3-8B`, then run:
```bat
bin\qwen3_pack.exe C:\models\Qwen3-8B C:\models\qwen3_8b_arl.q3bin
```

### 5. Run Interactive Chat, Benchmark, or Local OpenAI Server
```bat
:: Interactive multi-turn REPL (/think, /no_think, /reset, /stats, /quit)
bin\qwen3.exe chat C:\models\qwen3_8b_arl.q3bin

:: Core Ultra 9 275HX + Dual-Channel DDR5-5600 throughput & bandwidth benchmark
bin\qwen3.exe bench C:\models\qwen3_8b_arl.q3bin

:: Local OpenAI-compatible HTTP server (SSE streaming + JSON)
bin\qwen3.exe serve C:\models\qwen3_8b_arl.q3bin --host 127.0.0.1 --port 8080
```
