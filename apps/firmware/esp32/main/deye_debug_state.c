#include <stdio.h>
#include <string.h>

#include "deye_debug_state.h"

static deye_debug_state_t STATE = {0};

static void copy_string(char *target, size_t capacity, const char *value) {
  if (target == NULL || capacity == 0) {
    return;
  }

  if (value == NULL) {
    target[0] = '\0';
    return;
  }

  strncpy(target, value, capacity - 1);
  target[capacity - 1] = '\0';
}

static void format_hex_bytes(char *target, size_t capacity, const uint8_t *buffer, size_t length) {
  if (target == NULL || capacity == 0) {
    return;
  }

  target[0] = '\0';
  if (buffer == NULL || length == 0) {
    return;
  }

  size_t cursor = 0;
  for (size_t index = 0; index < length && cursor + 4 < capacity; ++index) {
    const int written = snprintf(
      target + cursor,
      capacity - cursor,
      index == 0 ? "%02X" : " %02X",
      buffer[index]
    );

    if (written < 0 || (size_t)written >= (capacity - cursor)) {
      break;
    }

    cursor += (size_t)written;
  }
}

static deye_debug_metric_t *find_or_allocate_metric(const char *key) {
  if (key == NULL || key[0] == '\0') {
    return NULL;
  }

  for (size_t index = 0; index < STATE.metric_count; ++index) {
    if (strcmp(STATE.metrics[index].key, key) == 0) {
      return &STATE.metrics[index];
    }
  }

  if (STATE.metric_count >= DEYE_DEBUG_METRIC_CAPACITY) {
    return &STATE.metrics[STATE.metric_count - 1];
  }

  deye_debug_metric_t *metric = &STATE.metrics[STATE.metric_count++];
  memset(metric, 0, sizeof(*metric));
  copy_string(metric->key, sizeof(metric->key), key);
  return metric;
}

void deye_debug_state_reset(void) {
  memset(&STATE, 0, sizeof(STATE));
}

void deye_debug_state_record_metric_number(const char *key, float value, const char *updated_at) {
  deye_debug_metric_t *metric = find_or_allocate_metric(key);
  if (metric == NULL) {
    return;
  }

  snprintf(metric->value, sizeof(metric->value), "%.3f", (double)value);
  copy_string(metric->updated_at, sizeof(metric->updated_at), updated_at);
}

void deye_debug_state_record_metric_text(const char *key, const char *value, const char *updated_at) {
  deye_debug_metric_t *metric = find_or_allocate_metric(key);
  if (metric == NULL) {
    return;
  }

  copy_string(metric->value, sizeof(metric->value), value);
  copy_string(metric->updated_at, sizeof(metric->updated_at), updated_at);
}

void deye_debug_state_record_modbus_success(
  uint16_t register_address,
  uint16_t register_count,
  const uint8_t *request,
  size_t request_length,
  const uint8_t *response,
  size_t response_length
) {
  STATE.total_reads += 1;
  STATE.last_register_address = register_address;
  STATE.last_register_count = register_count;
  STATE.last_error[0] = '\0';
  format_hex_bytes(STATE.last_request_frame, sizeof(STATE.last_request_frame), request, request_length);
  format_hex_bytes(STATE.last_response_frame, sizeof(STATE.last_response_frame), response, response_length);
}

void deye_debug_state_record_modbus_failure(
  uint16_t register_address,
  uint16_t register_count,
  const char *error_message,
  const uint8_t *request,
  size_t request_length
) {
  STATE.total_reads += 1;
  STATE.total_failures += 1;
  STATE.last_register_address = register_address;
  STATE.last_register_count = register_count;
  copy_string(STATE.last_error, sizeof(STATE.last_error), error_message);
  format_hex_bytes(STATE.last_request_frame, sizeof(STATE.last_request_frame), request, request_length);
  STATE.last_response_frame[0] = '\0';
}

const deye_debug_state_t *deye_debug_state_snapshot(void) {
  return &STATE;
}
