#ifndef RS_STDIO
#define RS_STDIO
typedef struct rs_file FILE;
extern FILE *stderr;
int fprintf(FILE *, const char *, ...);
int printf(const char *, ...);
#endif
