#ifndef WIN32_PLATFORM_H
#define WIN32_PLATFORM_H

#include <stdint.h>
#include <stddef.h>
#include "qwen3_spec.h"

/* ============================================================================
 * Native Windows 11 Platform Layer for ASUS ROG Strix G18 (G815LM-TT129W)
 *   - Read-only NVMe file memory mapping + PrefetchVirtualMemory
 *   - Reserve-upfront / Commit-on-demand VirtualAlloc arena for 40K KV cache
 *   - Core Ultra 9 275HX topology discovery (8 Lion Cove P + 16 Skymont E)
 *   - EcoQoS unthrottling + Spin-then-WaitOnAddress atomic work-stealing pool
 * ============================================================================ */

typedef struct {
    void    *data;
    uint64_t size;
    void    *h_file;
    void    *h_mapping;
} arl_mmap_file_t;

int  arl_mmap_open_readonly(const char *utf8_path, arl_mmap_file_t *out, int prefetch);
void arl_mmap_close(arl_mmap_file_t *mf);

typedef struct {
    uint8_t *base;
    size_t   reserved_bytes;
    size_t   committed_bytes;
} arl_vm_arena_t;

int  arl_vm_init(arl_vm_arena_t *arena, size_t reserve_bytes);
int  arl_vm_ensure_committed(arl_vm_arena_t *arena, size_t needed_bytes);
void arl_vm_reset_decommit(arl_vm_arena_t *arena);
void arl_vm_free(arl_vm_arena_t *arena);

void *arl_aligned_alloc64(size_t bytes);
void  arl_aligned_free64(void *ptr);

/* --- High-Resolution Timer & Console Init --- */
uint64_t arl_time_ns(void);
double   arl_time_ms(void);
void     arl_console_init_utf8(void);

/* --- Core Ultra 9 275HX Hybrid Thread Pool --- */
typedef void (*arl_task_fn_t)(void *ctx, int start, int end, int thread_idx);

typedef struct {
    uint16_t group;
    uint64_t mask;
    uint8_t  efficiency_class;
    uint8_t  is_pcore;
} arl_core_info_t;

typedef struct arl_threadpool_s arl_threadpool_t;

arl_threadpool_t *arl_pool_create(int requested_threads, int pcores_only);
void              arl_pool_destroy(arl_threadpool_t *pool);

int  arl_pool_num_threads(const arl_threadpool_t *pool);
int  arl_pool_num_pcores(const arl_threadpool_t *pool);
int  arl_pool_num_ecores(const arl_threadpool_t *pool);

void arl_pool_parallel_for(
    arl_threadpool_t *pool,
    int               total_items,
    int               tile_size,
    int               max_active_threads, /* 0 = use all pool threads */
    arl_task_fn_t     fn,
    void             *ctx
);

#endif /* WIN32_PLATFORM_H */
