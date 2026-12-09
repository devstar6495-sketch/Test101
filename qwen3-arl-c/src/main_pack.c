#include "../include/packer.h"
#include "../include/win32_platform.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void print_pack_usage(const char *prog) {
    printf("Qwen/Qwen3-8B Pure-C Safetensors -> .q3bin Packer (Arrow Lake AVX-VNNI-INT8)\n");
    printf("Usage:\n");
    printf("  %s <hf_qwen3_8b_dir> <output.q3bin> [--threads N]\n\n", prog);
    printf("Example:\n");
    printf("  %s C:\\models\\Qwen3-8B C:\\models\\qwen3_8b_arl.q3bin\n", prog);
}

int main(int argc, char **argv) {
    arl_console_init_utf8();

    if (argc < 3) {
        print_pack_usage(argv[0]);
        return 1;
    }

    const char *hf_dir   = argv[1];
    const char *out_file = argv[2];
    int threads = 0;

    for (int i = 3; i < argc; i++) {
        if (strcmp(argv[i], "--threads") == 0 && i + 1 < argc) {
            threads = atoi(argv[++i]);
        }
    }

    qwen3_pack_spec_t spec;
    qwen3_pack_spec_init_8b(&spec);

    printf("=== Qwen/Qwen3-8B -> Arrow Lake .q3bin Packer ===\n");
    printf("Input HF folder : %s\n", hf_dir);
    printf("Output archive  : %s\n", out_file);

    if (qwen3_pack_hf_to_q3bin(hf_dir, out_file, &spec, threads, 1) != 0) {
        fprintf(stderr, "Packing failed.\n");
        return 1;
    }
    return 0;
}
