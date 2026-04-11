#ifndef DEYE_TIME_UTILS_H
#define DEYE_TIME_UTILS_H

#include <stdbool.h>
#include <stddef.h>

void deye_time_now_iso8601(char *buffer, size_t buffer_size);
bool deye_time_is_canonical_iso8601_utc(const char *value);
bool deye_time_has_elapsed_iso8601_utc(const char *value);

#endif
