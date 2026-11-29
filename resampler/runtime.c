#include "stdlib.h"
#include "string.h"
#include "stdio.h"
#include "libresample.h"

extern unsigned char __heap_base;
static unsigned int heap;
static unsigned int high;
FILE *stderr;

void *malloc(size_t count) {
    if (!heap) heap = (unsigned int)&__heap_base;
    if (!count || count > 16 * 1024 * 1024) return NULL;
    unsigned int start = (heap + 15) & ~15u;
    unsigned int end = start + count;
    unsigned int pages = __builtin_wasm_memory_size(0);
    unsigned int wanted = (end + 65535) / 65536;
    if (wanted > pages && __builtin_wasm_memory_grow(0, wanted - pages) == (size_t)-1) return NULL;
    heap = end;
    if (end > high) high = end;
    return (void *)start;
}
void free(void *pointer) { (void)pointer; }
void *memcpy(void *out, const void *in, size_t count) {
    unsigned char *destination = out;
    const unsigned char *source = in;
    for (size_t i = 0; i < count; i++) destination[i] = source[i];
    return out;
}
void *memset(void *out, int value, size_t count) {
    unsigned char *destination = out;
    for (size_t i = 0; i < count; i++) destination[i] = (unsigned char)value;
    return out;
}
int fprintf(FILE *file, const char *format, ...) { (void)file; (void)format; return 0; }
int printf(const char *format, ...) { (void)format; return 0; }

void *rs_alloc(unsigned int count) { return malloc(count); }
void rs_reset(void) {
    unsigned int base = (unsigned int)&__heap_base;
    if (high > base) memset((void *)base, 0, high - base);
    heap = base;
    high = base;
}
int rs_whole(int quality, float *input, int count, float *output, int capacity) {
    if (count < 1 || count > 960000 || !input || !output || capacity < 1) return -1;
    double factor = 11025.0 / 16000.0;
    void *handle = resample_open(quality != 0, factor, factor);
    if (!handle) return -2;
    int used = 0;
    int result = resample_process(handle, factor, input, count, 1, &used, output, capacity);
    resample_close(handle);
    if (used != count) return -3;
    return result;
}
