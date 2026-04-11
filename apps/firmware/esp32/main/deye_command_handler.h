#ifndef DEYE_COMMAND_HANDLER_H
#define DEYE_COMMAND_HANDLER_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "esp_err.h"

#include "deye_agent_config.h"
#include "deye_profile_types.h"
#include "deye_rs485_uart.h"

typedef struct {
  char command_id[64];
  char kind[24];
  char target_key[96];
  char requested_at[32];
  char expires_at[32];
  char expected_value_type[24];
  char policy_version[24];
  char requested_by_type[24];
  char requested_by_id[64];
  bool require_local_validation;
  bool has_bool_value;
  bool bool_value;
  bool has_number_value;
  double number_value;
  char string_value[96];
} deye_command_request_t;

typedef struct {
  bool accepted;
  char reason[128];
  char previous_value[128];
  char new_value[128];
  uint16_t write_address;
  uint16_t write_value;
} deye_command_result_t;

bool deye_command_parse_request(const char *payload, deye_command_request_t *out_request);
esp_err_t deye_command_preflight_validate(
  const deye_command_request_t *request,
  const deye_profile_t *profile,
  const char *device_time,
  deye_command_result_t *out_result
);
char *deye_command_build_ack_json(const deye_command_request_t *request, bool accepted, const char *reason, const char *device_time);
char *deye_command_build_result_json(
  const deye_command_request_t *request,
  const deye_command_result_t *result,
  const char *finished_at
);
esp_err_t deye_command_execute(
  const deye_command_request_t *request,
  const deye_profile_t *profile,
  const deye_agent_config_t *config,
  const deye_rs485_uart_t *transport,
  deye_command_result_t *out_result
);

#endif
