#ifndef DEYE_DEBUG_STATE_H
#define DEYE_DEBUG_STATE_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define DEYE_DEBUG_METRIC_CAPACITY 24
#define DEYE_DEBUG_KEY_MAX_LEN 64
#define DEYE_DEBUG_VALUE_MAX_LEN 96
#define DEYE_DEBUG_TIME_MAX_LEN 32
#define DEYE_DEBUG_FRAME_MAX_LEN 192
#define DEYE_DEBUG_ERROR_MAX_LEN 128

typedef struct {
  char key[DEYE_DEBUG_KEY_MAX_LEN];
  char value[DEYE_DEBUG_VALUE_MAX_LEN];
  char updated_at[DEYE_DEBUG_TIME_MAX_LEN];
} deye_debug_metric_t;

typedef struct {
  uint32_t total_reads;
  uint32_t total_failures;
  uint16_t last_register_address;
  uint16_t last_register_count;
  char last_request_frame[DEYE_DEBUG_FRAME_MAX_LEN];
  char last_response_frame[DEYE_DEBUG_FRAME_MAX_LEN];
  char last_error[DEYE_DEBUG_ERROR_MAX_LEN];
  deye_debug_metric_t metrics[DEYE_DEBUG_METRIC_CAPACITY];
  size_t metric_count;
} deye_debug_state_t;

void deye_debug_state_reset(void);
void deye_debug_state_record_metric_number(const char *key, float value, const char *updated_at);
void deye_debug_state_record_metric_text(const char *key, const char *value, const char *updated_at);
void deye_debug_state_record_modbus_success(
  uint16_t register_address,
  uint16_t register_count,
  const uint8_t *request,
  size_t request_length,
  const uint8_t *response,
  size_t response_length
);
void deye_debug_state_record_modbus_failure(
  uint16_t register_address,
  uint16_t register_count,
  const char *error_message,
  const uint8_t *request,
  size_t request_length
);
const deye_debug_state_t *deye_debug_state_snapshot(void);

#endif
