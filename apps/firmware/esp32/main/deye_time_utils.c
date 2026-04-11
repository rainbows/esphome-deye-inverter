#include <ctype.h>
#include <stdio.h>
#include <string.h>
#include <time.h>

#include "deye_time_utils.h"

void deye_time_now_iso8601(char *buffer, size_t buffer_size) {
  if (buffer == NULL || buffer_size == 0) {
    return;
  }

  time_t now = time(NULL);
  struct tm timestamp = {0};

#if defined(_POSIX_THREAD_SAFE_FUNCTIONS)
  gmtime_r(&now, &timestamp);
#else
  const struct tm *tmp = gmtime(&now);
  if (tmp != NULL) {
    timestamp = *tmp;
  }
#endif

  snprintf(
    buffer,
    buffer_size,
    "%04d-%02d-%02dT%02d:%02d:%02dZ",
    timestamp.tm_year + 1900,
    timestamp.tm_mon + 1,
    timestamp.tm_mday,
    timestamp.tm_hour,
    timestamp.tm_min,
    timestamp.tm_sec
  );
}

bool deye_time_is_canonical_iso8601_utc(const char *value) {
  if (value == NULL || strlen(value) != 20) {
    return false;
  }

  for (size_t index = 0; index < 20; ++index) {
    const char ch = value[index];
    switch (index) {
      case 4:
      case 7:
        if (ch != '-') {
          return false;
        }
        break;
      case 10:
        if (ch != 'T') {
          return false;
        }
        break;
      case 13:
      case 16:
        if (ch != ':') {
          return false;
        }
        break;
      case 19:
        if (ch != 'Z') {
          return false;
        }
        break;
      default:
        if (!isdigit((unsigned char)ch)) {
          return false;
        }
        break;
    }
  }

  return true;
}

bool deye_time_has_elapsed_iso8601_utc(const char *value) {
  if (!deye_time_is_canonical_iso8601_utc(value)) {
    return false;
  }

  char now[32] = {0};
  deye_time_now_iso8601(now, sizeof(now));
  return strcmp(now, value) >= 0;
}
