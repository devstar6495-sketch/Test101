#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif

#include <windows.h>
#include <synchapi.h>
#include <malloc.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <immintrin.h>

#include "../include/win32_platform.h"

/* ============================================================================
 * Dynamic Win32 Helper Signatures (compatible across all Clang/MinGW SDKs)
 * ============================================================================ */

typedef struct {
    void  *VirtualAddress;
    SIZE_T NumberOfBytes;
} ARL_WIN32_MEMORY_RANGE_ENTRY;

typedef BOOL (WINAPI *pfn_PrefetchVirtualMemory_t)(
    HANDLE hProcess,
    ULONG_PTR NumberOfEntries,
    ARL_WIN32_MEMORY_RANGE_ENTRY *VirtualAddresses,
    ULONG Flags
);

typedef struct {
    ULONG Version;
    ULONG ControlMask;
    ULONG StateMask;
} ARL_THREAD_POWER_THROTTLING_STATE;

#define ARL_THREAD_POWER_THROTTLING_CURRENT_VERSION 1
#define ARL_THREAD_POWER_THROTTLING_EXECUTION_SPEED 0x1
#define ARL_ThreadPowerThrottling                   0

typedef BOOL (WINAPI *pfn_SetThreadInformation_t)(
    HANDLE hThread,
    int    ThreadInformationClass,
    void  *ThreadInformation,
    DWORD  ThreadInformationSize
);

static void arl_disable_thread_ecoqos(HANDLE hThread) {
    HMODULE hKernel = GetModuleHandleA("kernel32.dll");
    if (!hKernel) return;
    pfn_SetThreadInformation_t pSetInfo =
        (pfn_SetThreadInformation_t)(void *)GetProcAddress(hKernel, "SetThreadInformation");
    if (pSetInfo) {
        ARL_THREAD_POWER_THROTTLING_STATE st;
        st.Version     = ARL_THREAD_POWER_THROTTLING_CURRENT_VERSION;
        st.ControlMask = ARL_THREAD_POWER_THROTTLING_EXECUTION_SPEED;
        st.StateMask   = 0; /* Explicitly disable EcoQoS E-core clock throttling */
        pSetInfo(hThread, ARL_ThreadPowerThrottling, &st, sizeof(st));
    }
}

/* ============================================================================
 * Read-Only NVMe File Mapping + Optional PrefetchVirtualMemory
 * ============================================================================ */

int arl_mmap_open_readonly(const char *utf8_path, arl_mmap_file_t *out, int prefetch) {
    memset(out, 0, sizeof(*out));
    if (!utf8_path || !utf8_path[0]) return -1;

    int wlen = MultiByteToWideChar(CP_UTF8, 0, utf8_path, -1, NULL, 0);
    if (wlen <= 0) return -1;
    wchar_t *wpath = (wchar_t *)malloc((size_t)wlen * sizeof(wchar_t));
    if (!wpath) return -1;
    MultiByteToWideChar(CP_UTF8, 0, utf8_path, -1, wpath, wlen);

    HANDLE hFile = CreateFileW(
        wpath,
        GENERIC_READ,
        FILE_SHARE_READ,
        NULL,
        OPEN_EXISTING,
        FILE_ATTRIBUTE_NORMAL,
        NULL
    );
    free(wpath);
    if (hFile == INVALID_HANDLE_VALUE) return -1;

    LARGE_INTEGER fsize;
    if (!GetFileSizeEx(hFile, &fsize) || fsize.QuadPart <= 0) {
        CloseHandle(hFile);
        return -1;
    }

    HANDLE hMap = CreateFileMappingW(hFile, NULL, PAGE_READONLY, 0, 0, NULL);
    if (!hMap) {
        CloseHandle(hFile);
        return -1;
    }

    void *view = MapViewOfFile(hMap, FILE_MAP_READ, 0, 0, 0);
    if (!view) {
        CloseHandle(hMap);
        CloseHandle(hFile);
        return -1;
    }

    if (prefetch) {
        HMODULE hKernel = GetModuleHandleA("kernel32.dll");
        if (hKernel) {
            pfn_PrefetchVirtualMemory_t pPrefetch =
                (pfn_PrefetchVirtualMemory_t)(void *)GetProcAddress(hKernel, "PrefetchVirtualMemory");
            if (pPrefetch) {
                ARL_WIN32_MEMORY_RANGE_ENTRY range;
                range.VirtualAddress = view;
                range.NumberOfBytes  = (SIZE_T)fsize.QuadPart;
                pPrefetch(GetCurrentProcess(), 1, &range, 0);
            }
        }
    }

    out->data      = view;
    out->size      = (uint64_t)fsize.QuadPart;
    out->h_file    = (void *)hFile;
    out->h_mapping = (void *)hMap;
    return 0;
}

void arl_mmap_close(arl_mmap_file_t *mf) {
    if (!mf) return;
    if (mf->data)      UnmapViewOfFile(mf->data);
    if (mf->h_mapping) CloseHandle((HANDLE)mf->h_mapping);
    if (mf->h_file)    CloseHandle((HANDLE)mf->h_file);
    memset(mf, 0, sizeof(*mf));
}

/* ============================================================================
 * Lazy Reserve/Commit VirtualAlloc Arena for 40,960-Token Blocked KV Cache
 * ============================================================================ */

#define ARL_COMMIT_GRANULARITY (2ULL * 1024ULL * 1024ULL) /* 2 MB commit chunks */

int arl_vm_init(arl_vm_arena_t *arena, size_t reserve_bytes) {
    memset(arena, 0, sizeof(*arena));
    size_t aligned = (reserve_bytes + ARL_COMMIT_GRANULARITY - 1) & ~(ARL_COMMIT_GRANULARITY - 1);
    void *p = VirtualAlloc(NULL, aligned, MEM_RESERVE, PAGE_NOACCESS);
    if (!p) return -1;
    arena->base            = (uint8_t *)p;
    arena->reserved_bytes  = aligned;
    arena->committed_bytes = 0;
    return 0;
}

int arl_vm_ensure_committed(arl_vm_arena_t *arena, size_t needed_bytes) {
    if (needed_bytes <= arena->committed_bytes) return 0;
    if (needed_bytes > arena->reserved_bytes)   return -1;

    size_t target = (needed_bytes + ARL_COMMIT_GRANULARITY - 1) & ~(ARL_COMMIT_GRANULARITY - 1);
    if (target > arena->reserved_bytes) target = arena->reserved_bytes;

    size_t delta = target - arena->committed_bytes;
    void *ok = VirtualAlloc(arena->base + arena->committed_bytes, delta, MEM_COMMIT, PAGE_READWRITE);
    if (!ok) return -1;
    arena->committed_bytes = target;
    return 0;
}

void arl_vm_reset_decommit(arl_vm_arena_t *arena) {
    if (arena && arena->base && arena->committed_bytes > 0) {
        VirtualFree(arena->base, arena->committed_bytes, MEM_DECOMMIT);
        arena->committed_bytes = 0;
    }
}

void arl_vm_free(arl_vm_arena_t *arena) {
    if (arena && arena->base) {
        VirtualFree(arena->base, 0, MEM_RELEASE);
    }
    if (arena) memset(arena, 0, sizeof(*arena));
}

void *arl_aligned_alloc64(size_t bytes) {
    size_t sz = (bytes == 0) ? 64 : ((bytes + 63u) & ~63u);
    void *p = _aligned_malloc(sz, 64);
    if (p) memset(p, 0, sz);
    return p;
}

void arl_aligned_free64(void *ptr) {
    if (ptr) _aligned_free(ptr);
}

/* ============================================================================
 * High-Resolution QPC Timer & UTF-8 Console Setup
 * ============================================================================ */

uint64_t arl_time_ns(void) {
    static LARGE_INTEGER freq = {0};
    if (freq.QuadPart == 0) {
        QueryPerformanceFrequency(&freq);
    }
    LARGE_INTEGER now;
    QueryPerformanceCounter(&now);
    /* Avoid 64-bit overflow across multi-hour uptime */
    uint64_t sec = (uint64_t)(now.QuadPart / freq.QuadPart);
    uint64_t rem = (uint64_t)(now.QuadPart % freq.QuadPart);
    return sec * 1000000000ULL + (rem * 1000000000ULL) / (uint64_t)freq.QuadPart;
}

double arl_time_ms(void) {
    return (double)arl_time_ns() * 1e-6;
}

void arl_console_init_utf8(void) {
    SetConsoleOutputCP(CP_UTF8);
    SetConsoleCP(CP_UTF8);
    HANDLE hOut = GetStdHandle(STD_OUTPUT_HANDLE);
    if (hOut != INVALID_HANDLE_VALUE) {
        DWORD mode = 0;
        if (GetConsoleMode(hOut, &mode)) {
            SetConsoleMode(hOut, mode | ENABLE_VIRTUAL_TERMINAL_PROCESSING);
        }
    }
}

/* ============================================================================
 * Core Ultra 9 275HX Topology Discovery (8 Lion Cove P + 16 Skymont E)
 * and Spin + WaitOnAddress Work-Stealing Thread Pool
 * ============================================================================ */

#define ARL_SPIN_ITERS 4096

typedef struct {
    arl_threadpool_t *pool;
    int               thread_idx;
    arl_core_info_t   core;
} arl_worker_arg_t;

struct arl_threadpool_s {
    int               num_threads;
    int               num_pcores;
    int               num_ecores;
    HANDLE            threads[ARL_MAX_THREADS];
    arl_worker_arg_t  args[ARL_MAX_THREADS];

    /* Cache-line isolated dispatch state */
    ARL_ALIGN64 volatile LONG generation;
    ARL_ALIGN64 volatile LONG next_item;
    ARL_ALIGN64 volatile LONG active_remaining;

    volatile int      shutdown;
    int               total_items;
    int               tile_size;
    int               active_workers;
    arl_task_fn_t     fn;
    void             *ctx;
};

static int arl_discover_hybrid_cores(arl_core_info_t *cores, int max_cores) {
    DWORD len = 0;
    GetLogicalProcessorInformationEx(RelationProcessorCore, NULL, &len);
    if (len == 0) return 0;

    uint8_t *buf = (uint8_t *)malloc(len);
    if (!buf) return 0;

    if (!GetLogicalProcessorInformationEx(
            RelationProcessorCore,
            (PSYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX)buf,
            &len)) {
        free(buf);
        return 0;
    }

    arl_core_info_t raw[64];
    int count = 0;
    uint8_t max_eff = 0;

    DWORD offset = 0;
    while (offset < len && count < 64) {
        PSYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX info =
            (PSYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX)(buf + offset);
        if (info->Relationship == RelationProcessorCore && info->Processor.GroupCount >= 1) {
            uint64_t full_mask = (uint64_t)info->Processor.GroupMask[0].Mask;
            /* Pick lowest set logical processor bit per physical core */
            uint64_t single_bit = full_mask & (~full_mask + 1ULL);
            raw[count].group            = info->Processor.GroupMask[0].Group;
            raw[count].mask             = single_bit ? single_bit : full_mask;
            raw[count].efficiency_class = info->Processor.EfficiencyClass;
            raw[count].is_pcore         = 0;
            if (info->Processor.EfficiencyClass > max_eff) {
                max_eff = info->Processor.EfficiencyClass;
            }
            count++;
        }
        offset += info->Size;
    }
    free(buf);

    /*
     * Sort Lion Cove P-cores (EfficiencyClass == max_eff) FIRST [0..7],
     * followed by Skymont E-cores [8..23].
     * If OS reports uniform EfficiencyClass == 0 (e.g. VM), treat first 8 as P-cores.
     */
    int out_idx = 0;
    if (max_eff > 0) {
        for (int i = 0; i < count && out_idx < max_cores; i++) {
            if (raw[i].efficiency_class == max_eff) {
                raw[i].is_pcore = 1;
                cores[out_idx++] = raw[i];
            }
        }
        for (int i = 0; i < count && out_idx < max_cores; i++) {
            if (raw[i].efficiency_class != max_eff) {
                raw[i].is_pcore = 0;
                cores[out_idx++] = raw[i];
            }
        }
    } else {
        for (int i = 0; i < count && out_idx < max_cores; i++) {
            raw[i].is_pcore = (i < ARL_EXPECTED_PCORES) ? 1 : 0;
            cores[out_idx++] = raw[i];
        }
    }
    return out_idx;
}

static void arl_pin_thread_to_core(HANDLE hThread, const arl_core_info_t *core) {
    if (core->mask != 0) {
        GROUP_AFFINITY ga;
        memset(&ga, 0, sizeof(ga));
        ga.Group = core->group;
        ga.Mask  = (KAFFINITY)core->mask;
        SetThreadGroupAffinity(hThread, &ga, NULL);
    }
    arl_disable_thread_ecoqos(hThread);
    SetThreadPriority(hThread, THREAD_PRIORITY_ABOVE_NORMAL);
}

static void arl_execute_work_loop(arl_threadpool_t *pool, int tid) {
    const int total = pool->total_items;
    const int step  = pool->tile_size;
    arl_task_fn_t fn = pool->fn;
    void *ctx        = pool->ctx;

    for (;;) {
        LONG start = InterlockedExchangeAdd(&pool->next_item, (LONG)step);
        if (start >= (LONG)total) break;
        int end = (int)start + step;
        if (end > total) end = total;
        fn(ctx, (int)start, end, tid);
    }
}

static DWORD WINAPI arl_worker_entry(LPVOID param) {
    arl_worker_arg_t *arg  = (arl_worker_arg_t *)param;
    arl_threadpool_t *pool = arg->pool;
    const int tid          = arg->thread_idx;

    arl_pin_thread_to_core(GetCurrentThread(), &arg->core);
    /* Flush denormals to zero in worker threads for SIMD stability */
    _MM_SET_FLUSH_ZERO_MODE(_MM_FLUSH_ZERO_ON);
    _MM_SET_DENORMALS_ZERO_MODE(_MM_DENORMALS_ZERO_ON);

    LONG seen_gen = 0;
    for (;;) {
        LONG cur_gen = pool->generation;
        if (cur_gen == seen_gen) {
            int spun = 0;
            while ((cur_gen = pool->generation) == seen_gen && spun < ARL_SPIN_ITERS) {
                _mm_pause();
                spun++;
            }
            while ((cur_gen = pool->generation) == seen_gen) {
                LONG cmp = seen_gen;
                WaitOnAddress((volatile VOID *)&pool->generation, &cmp, sizeof(LONG), INFINITE);
            }
        }
        seen_gen = cur_gen;
        if (pool->shutdown) break;

        if (tid < pool->active_workers) {
            arl_execute_work_loop(pool, tid);
        }
        if (InterlockedDecrement(&pool->active_remaining) == 0) {
            WakeByAddressAll((PVOID)&pool->active_remaining);
        }
    }
    return 0;
}

arl_threadpool_t *arl_pool_create(int requested_threads, int pcores_only) {
    arl_threadpool_t *pool = (arl_threadpool_t *)arl_aligned_alloc64(sizeof(arl_threadpool_t));
    if (!pool) return NULL;

    SetPriorityClass(GetCurrentProcess(), ABOVE_NORMAL_PRIORITY_CLASS);
    _MM_SET_FLUSH_ZERO_MODE(_MM_FLUSH_ZERO_ON);
    _MM_SET_DENORMALS_ZERO_MODE(_MM_DENORMALS_ZERO_ON);

    arl_core_info_t cores[ARL_MAX_THREADS];
    int detected = arl_discover_hybrid_cores(cores, ARL_MAX_THREADS);
    if (detected <= 0) {
        detected = 1;
        memset(&cores[0], 0, sizeof(cores[0]));
        cores[0].is_pcore = 1;
    }

    int pcount = 0, ecount = 0;
    for (int i = 0; i < detected; i++) {
        if (cores[i].is_pcore) pcount++; else ecount++;
    }

    int target = detected;
    if (pcores_only && pcount > 0) target = pcount;
    if (requested_threads > 0 && requested_threads < target) target = requested_threads;
    if (target > ARL_MAX_THREADS) target = ARL_MAX_THREADS;
    if (target < 1) target = 1;

    pool->num_threads = target;
    pool->num_pcores  = (target < pcount) ? target : pcount;
    pool->num_ecores  = (target > pcount) ? (target - pcount) : 0;

    /* Pin caller / coordinator thread (tid 0) to Lion Cove P-core 0 */
    pool->args[0].pool       = pool;
    pool->args[0].thread_idx = 0;
    pool->args[0].core       = cores[0];
    arl_pin_thread_to_core(GetCurrentThread(), &cores[0]);

    for (int t = 1; t < target; t++) {
        pool->args[t].pool       = pool;
        pool->args[t].thread_idx = t;
        pool->args[t].core       = cores[t];
        pool->threads[t] = CreateThread(NULL, 0, arl_worker_entry, &pool->args[t], 0, NULL);
    }
    return pool;
}

void arl_pool_destroy(arl_threadpool_t *pool) {
    if (!pool) return;
    pool->shutdown = 1;
    InterlockedIncrement(&pool->generation);
    WakeByAddressAll((PVOID)&pool->generation);

    for (int t = 1; t < pool->num_threads; t++) {
        if (pool->threads[t]) {
            WaitForSingleObject(pool->threads[t], INFINITE);
            CloseHandle(pool->threads[t]);
        }
    }
    arl_aligned_free64(pool);
}

int arl_pool_num_threads(const arl_threadpool_t *pool) { return pool ? pool->num_threads : 1; }
int arl_pool_num_pcores(const arl_threadpool_t *pool)  { return pool ? pool->num_pcores  : 1; }
int arl_pool_num_ecores(const arl_threadpool_t *pool)  { return pool ? pool->num_ecores  : 0; }

void arl_pool_parallel_for(
    arl_threadpool_t *pool,
    int               total_items,
    int               tile_size,
    int               max_active_threads,
    arl_task_fn_t     fn,
    void             *ctx
) {
    if (total_items <= 0) return;
    if (tile_size < 1) tile_size = 1;

    int total_tiles = (total_items + tile_size - 1) / tile_size;
    int workers = pool ? pool->num_threads : 1;
    if (max_active_threads > 0 && max_active_threads < workers) {
        workers = max_active_threads;
    }
    if (total_tiles < workers) workers = total_tiles;

    if (!pool || workers <= 1) {
        fn(ctx, 0, total_items, 0);
        return;
    }

    pool->total_items      = total_items;
    pool->tile_size        = tile_size;
    pool->active_workers   = workers;
    pool->fn               = fn;
    pool->ctx              = ctx;
    pool->next_item        = 0;
    pool->active_remaining = (LONG)(pool->num_threads - 1);

    MemoryBarrier();
    InterlockedIncrement(&pool->generation);
    WakeByAddressAll((PVOID)&pool->generation);

    /* Coordinator executes tiles on Lion Cove P-core 0 alongside workers */
    arl_execute_work_loop(pool, 0);

    /* Spin briefly then WaitOnAddress until remaining workers finish */
    int spun = 0;
    while (pool->active_remaining > 0 && spun < ARL_SPIN_ITERS) {
        _mm_pause();
        spun++;
    }
    LONG rem;
    while ((rem = pool->active_remaining) > 0) {
        WaitOnAddress((volatile VOID *)&pool->active_remaining, &rem, sizeof(LONG), 1);
    }
}
