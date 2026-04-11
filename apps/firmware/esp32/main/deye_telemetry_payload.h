#ifndef DEYE_TELEMETRY_PAYLOAD_H
#define DEYE_TELEMETRY_PAYLOAD_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "deye_profile_types.h"

typedef enum {
  DEYE_SAMPLE_NUMBER = 0,
  DEYE_SAMPLE_BOOL = 1,
  DEYE_SAMPLE_STRING = 2
} deye_sample_kind_t;

typedef struct {
  const deye_profile_descriptor_t *descriptor;
  deye_sample_kind_t kind;
  union {
    float number_value;
    bool bool_value;
    const char *string_value;
  } value;
} deye_metric_sample_t;

char *deye_telemetry_build_raw_json(
  const char *profile_key,
  const char *message_id,
  const char *sent_at,
  uint32_t sample_window_ms,
  uint32_t seq,
  const deye_metric_sample_t *samples,
  size_t sample_count
);
char *deye_telemetry_build_state_json(
  const char *profile_key,
  const char *updated_at,
  const deye_metric_sample_t *samples,
  size_t sample_count
);
char *deye_telemetry_build_status_json(
  const char *status,
  const char *reported_at,
  const char *profile_key,
  const char *network,
  const char *boot_reason
);

#endif
