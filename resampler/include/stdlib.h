#ifndef RS_STDLIB
#define RS_STDLIB
typedef unsigned int size_t;
#define NULL ((void *)0)
void *malloc(size_t);
void free(void *);
#endif
