#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "cJSON.h"

#include "deye_command_handler.h"
#include "deye_modbus_client.h"
#include "deye_profile_runtime.h"
#include "deye_register_codec.h"
#include "deye_time_utils.h"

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

static bool command_request_has_value(const deye_command_request_t *request) {
  return request->has_bool_value || request->has_number_value || request->string_value[0] != '\0';
}

static const char *expected_value_type_for_descriptor(const deye_profile_descriptor_t *descriptor) {
  if (descriptor == NULL) {
    return "";
  }

  switch (descriptor->control_kind) {
    case DEYE_CONTROL_SWITCH:
      return "boolean";
    case DEYE_CONTROL_SELECT:
      return "enum";
    case DEYE_CONTROL_NUMBER:
      return "number";
    default:
      return descriptor->value_type == DEYE_VALUE_STR ? "string" : "";
  }
}

static void format_descriptor_value(
  const deye_profile_descriptor_t *descriptor,
  uint16_t raw_value,
  char *buffer,
  size_t buffer_size
) {
  if (descriptor == NULL || buffer == NULL || buffer_size == 0) {
    return;
  }

  if (descriptor->control_kind == DEYE_CONTROL_SELECT && descriptor->options != NULL) {
    for (size_t index = 0; index < descriptor->option_count; ++index) {
      const deye_enum_option_t *option = &descriptor->options[index];
      if (option->kind == DEYE_OPTION_INT && option->value.int_value == raw_value) {
        copy_string(buffer, buffer_size, option->label);
        return;
      }
    }
  }

  if (descriptor->control_kind == DEYE_CONTROL_SWITCH) {
    copy_string(buffer, buffer_size, (descriptor->bitmask != 0 ? (raw_value & descriptor->bitmask) != 0 : raw_value != 0) ? "true" : "false");
    return;
  }

  if (descriptor->value_type == DEYE_VALUE_S_WORD) {
    snprintf(buffer, buffer_size, "%d", (int16_t)raw_value);
    return;
  }

  snprintf(buffer, buffer_size, "%u", raw_value);
}

static bool map_request_to_raw_value(
  const deye_profile_descriptor_t *descriptor,
  uint16_t current_raw_value,
  const deye_command_request_t *request,
  char *out_reason,
  size_t out_reason_capacity,
  uint16_t *out_raw_value,
  char *out_new_value,
  size_t out_new_value_capacity
) {
  if (descriptor == NULL || request == NULL || out_raw_value == NULL) {
    return false;
  }

  if (descriptor->control_kind == DEYE_CONTROL_SWITCH) {
    bool enabled = false;
    if (request->has_bool_value) {
      enabled = request->bool_value;
    } else if (strcmp(request->string_value, "true") == 0) {
      enabled = true;
    } else if (strcmp(request->string_value, "false") == 0) {
      enabled = false;
    } else {
      copy_string(out_reason, out_reason_capacity, "Switch controls accept only true or false");
      return false;
    }

    const uint16_t next_raw =
      descriptor->bitmask == 0
        ? (enabled ? 1U : 0U)
        : (enabled ? (current_raw_value | descriptor->bitmask) : (current_raw_value & (uint16_t)(~descriptor->bitmask)));
    *out_raw_value = next_raw;
    copy_string(out_new_value, out_new_value_capacity, enabled ? "true" : "false");
    return true;
  }

  if (descriptor->control_kind == DEYE_CONTROL_SELECT) {
    for (size_t index = 0; index < descriptor->option_count; ++index) {
      const deye_enum_option_t *option = &descriptor->options[index];
      bool matched = false;

      if (request->string_value[0] != '\0' && strcmp(option->label, request->string_value) == 0) {
        matched = true;
      } else if (request->has_number_value && option->kind == DEYE_OPTION_INT && option->value.int_value == (int32_t)request->number_value) {
        matched = true;
      }

      if (matched) {
        if (option->kind == DEYE_OPTION_INT) {
          *out_raw_value = (uint16_t)option->value.int_value;
        } else {
          *out_raw_value = (uint16_t)atoi(option->value.string_value);
        }

        copy_string(out_new_value, out_new_value_capacity, option->label);
        return true;
      }
    }

    copy_string(out_reason, out_reason_capacity, "Select value is not part of the allowed profile options");
    return false;
  }

  if (descriptor->control_kind == DEYE_CONTROL_NUMBER && request->has_number_value) {
    if (descriptor->min_value != descriptor->max_value) {
      if (request->number_value < descriptor->min_value || request->number_value > descriptor->max_value) {
        copy_string(out_reason, out_reason_capacity, "Numeric value is outside the allowed range");
        return false;
      }
    }

    if (descriptor->step > 0.0f) {
      const double steps = (request->number_value - descriptor->min_value) / descriptor->step;
      const double nearest_step = round(steps);
      const double delta = fabs(steps - nearest_step);
      if (delta > 0.0001) {
        copy_string(out_reason, out_reason_capacity, "Numeric value does not match the allowed control step");
        return false;
      }
    }

    const double raw = descriptor->scale != 0 ? ((request->number_value - descriptor->offset) / descriptor->scale) : request->number_value;
    const long rounded = lround(raw);
    *out_raw_value = (uint16_t)rounded;
    snprintf(out_new_value, out_new_value_capacity, "%.3f", request->number_value);
    return true;
  }

  copy_string(out_reason, out_reason_capacity, "Control request does not match the expected value type");
  return false;
}

bool deye_command_parse_request(const char *payload, deye_command_request_t *out_request) {
  if (payload == NULL || out_request == NULL) {
    return false;
  }

  memset(out_request, 0, sizeof(*out_request));

  cJSON *root = cJSON_Parse(payload);
  if (root == NULL) {
    return false;
  }

  const cJSON *commandId = cJSON_GetObjectItemCaseSensitive(root, "command_id");
  const cJSON *kind = cJSON_GetObjectItemCaseSensitive(root, "kind");
  const cJSON *targetKey = cJSON_GetObjectItemCaseSensitive(root, "target_key");
  const cJSON *requestedAt = cJSON_GetObjectItemCaseSensitive(root, "requested_at");
  const cJSON *expiresAt = cJSON_GetObjectItemCaseSensitive(root, "expires_at");
  const cJSON *expectedValueType = cJSON_GetObjectItemCaseSensitive(root, "expected_value_type");
  const cJSON *targetValue = cJSON_GetObjectItemCaseSensitive(root, "target_value");
  const cJSON *requestedBy = cJSON_GetObjectItemCaseSensitive(root, "requested_by");
  const cJSON *safety = cJSON_GetObjectItemCaseSensitive(root, "safety");

  copy_string(out_request->command_id, sizeof(out_request->command_id), cJSON_GetStringValue(commandId));
  copy_string(out_request->kind, sizeof(out_request->kind), cJSON_GetStringValue(kind));
  copy_string(out_request->target_key, sizeof(out_request->target_key), cJSON_GetStringValue(targetKey));
  copy_string(out_request->requested_at, sizeof(out_request->requested_at), cJSON_GetStringValue(requestedAt));
  copy_string(out_request->expires_at, sizeof(out_request->expires_at), cJSON_GetStringValue(expiresAt));
  copy_string(out_request->expected_value_type, sizeof(out_request->expected_value_type), cJSON_GetStringValue(expectedValueType));

  if (cJSON_IsObject(requestedBy)) {
    copy_string(
      out_request->requested_by_type,
      sizeof(out_request->requested_by_type),
      cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(requestedBy, "type"))
    );
    copy_string(
      out_request->requested_by_id,
      sizeof(out_request->requested_by_id),
      cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(requestedBy, "id"))
    );
  }

  if (cJSON_IsObject(safety)) {
    copy_string(
      out_request->policy_version,
      sizeof(out_request->policy_version),
      cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(safety, "policy_version"))
    );
    const cJSON *requireValidation = cJSON_GetObjectItemCaseSensitive(safety, "require_local_validation");
    if (cJSON_IsBool(requireValidation)) {
      out_request->require_local_validation = cJSON_IsTrue(requireValidation);
    }
  }

  if (cJSON_IsBool(targetValue)) {
    out_request->has_bool_value = true;
    out_request->bool_value = cJSON_IsTrue(targetValue);
  } else if (cJSON_IsNumber(targetValue)) {
    out_request->has_number_value = true;
    out_request->number_value = targetValue->valuedouble;
  } else if (cJSON_IsString(targetValue)) {
    copy_string(out_request->string_value, sizeof(out_request->string_value), cJSON_GetStringValue(targetValue));
  }

  cJSON_Delete(root);
  return out_request->command_id[0] != '\0' && out_request->target_key[0] != '\0' && command_request_has_value(out_request);
}

esp_err_t deye_command_preflight_validate(
  const deye_command_request_t *request,
  const deye_profile_t *profile,
  const char *device_time,
  deye_command_result_t *out_result
) {
  if (request == NULL || profile == NULL || out_result == NULL) {
    return ESP_ERR_INVALID_ARG;
  }

  memset(out_result, 0, sizeof(*out_result));

  if (request->kind[0] != '\0' && strcmp(request->kind, "set_control") != 0) {
    copy_string(out_result->reason, sizeof(out_result->reason), "Unsupported command kind");
    return ESP_ERR_NOT_SUPPORTED;
  }

  if (request->expires_at[0] != '\0') {
    if (!deye_time_is_canonical_iso8601_utc(request->expires_at)) {
      copy_string(out_result->reason, sizeof(out_result->reason), "Command expiry timestamp is invalid");
      return ESP_ERR_INVALID_ARG;
    }

    if (deye_time_has_elapsed_iso8601_utc(request->expires_at)) {
      copy_string(out_result->reason, sizeof(out_result->reason), "Command has already expired");
      return ESP_ERR_TIMEOUT;
    }
  }

  if (device_time != NULL && device_time[0] != '\0' && !deye_time_is_canonical_iso8601_utc(device_time)) {
    copy_string(out_result->reason, sizeof(out_result->reason), "Device time is invalid");
    return ESP_ERR_INVALID_STATE;
  }

  const deye_profile_descriptor_t *descriptor = deye_profile_find_descriptor(profile, request->target_key);
  if (descriptor == NULL || descriptor->role != DEYE_ROLE_CONTROL || !descriptor->writable) {
    copy_string(out_result->reason, sizeof(out_result->reason), "Unsupported control target");
    return ESP_ERR_NOT_SUPPORTED;
  }

  if (request->expected_value_type[0] != '\0') {
    const char *expected_type = expected_value_type_for_descriptor(descriptor);
    if (expected_type[0] == '\0' || strcmp(request->expected_value_type, expected_type) != 0) {
      copy_string(out_result->reason, sizeof(out_result->reason), "Expected value type does not match the control profile");
      return ESP_ERR_INVALID_ARG;
    }
  }

  if (request->require_local_validation && request->policy_version[0] == '\0') {
    copy_string(out_result->reason, sizeof(out_result->reason), "Safety policy version is required when local validation is requested");
    return ESP_ERR_INVALID_ARG;
  }

  return ESP_OK;
}

char *deye_command_build_ack_json(const deye_command_request_t *request, bool accepted, const char *reason, const char *device_time) {
  cJSON *root = cJSON_CreateObject();
  cJSON_AddStringToObject(root, "command_id", request != NULL ? request->command_id : "");
  cJSON_AddStringToObject(root, "ack_at", device_time != NULL ? device_time : "");
  cJSON_AddBoolToObject(root, "accepted", accepted);
  cJSON_AddStringToObject(root, "device_time", device_time != NULL ? device_time : "");
  if (reason != NULL && reason[0] != '\0') {
    cJSON_AddStringToObject(root, "reason", reason);
  } else {
    cJSON_AddNullToObject(root, "reason");
  }

  char *payload = cJSON_PrintUnformatted(root);
  cJSON_Delete(root);
  return payload;
}

char *deye_command_build_result_json(
  const deye_command_request_t *request,
  const deye_command_result_t *result,
  const char *finished_at
) {
  cJSON *root = cJSON_CreateObject();
  cJSON *writes = cJSON_AddArrayToObject(root, "register_writes");
  cJSON *write = cJSON_CreateObject();

  cJSON_AddStringToObject(root, "command_id", request != NULL ? request->command_id : "");
  cJSON_AddStringToObject(root, "finished_at", finished_at != NULL ? finished_at : "");
  cJSON_AddStringToObject(root, "status", result != NULL && result->accepted ? "applied" : "rejected");
  cJSON_AddStringToObject(root, "target_key", request != NULL ? request->target_key : "");
  cJSON_AddStringToObject(root, "previous_value", result != NULL ? result->previous_value : "");
  cJSON_AddStringToObject(root, "new_value", result != NULL ? result->new_value : "");
  cJSON_AddNumberToObject(write, "address", result != NULL ? result->write_address : 0);
  cJSON_AddNumberToObject(write, "value", result != NULL ? result->write_value : 0);
  cJSON_AddItemToArray(writes, write);

  if (result != NULL && result->reason[0] != '\0') {
    cJSON_AddStringToObject(root, "reason", result->reason);
  } else {
    cJSON_AddNullToObject(root, "reason");
  }

  char *payload = cJSON_PrintUnformatted(root);
  cJSON_Delete(root);
  return payload;
}

esp_err_t deye_command_execute(
  const deye_command_request_t *request,
  const deye_profile_t *profile,
  const deye_agent_config_t *config,
  const deye_rs485_uart_t *transport,
  deye_command_result_t *out_result
) {
  if (request == NULL || profile == NULL || config == NULL || transport == NULL || out_result == NULL) {
    return ESP_ERR_INVALID_ARG;
  }

  memset(out_result, 0, sizeof(*out_result));

  const deye_profile_descriptor_t *descriptor = deye_profile_find_descriptor(profile, request->target_key);
  if (descriptor == NULL || descriptor->role != DEYE_ROLE_CONTROL || !descriptor->writable) {
    copy_string(out_result->reason, sizeof(out_result->reason), "Unsupported control target");
    return ESP_ERR_NOT_SUPPORTED;
  }

  if (descriptor->register_type != DEYE_REGISTER_HOLDING || descriptor->response_words != 1) {
    copy_string(out_result->reason, sizeof(out_result->reason), "Only single holding-register writes are supported");
    return ESP_ERR_NOT_SUPPORTED;
  }

  uint16_t current_words[1] = {0};
  size_t current_word_count = 0;
  esp_err_t read_error = deye_modbus_client_read_registers(
    transport,
    &config->rs485,
    descriptor->register_type,
    descriptor->address,
    1,
    current_words,
    1,
    &current_word_count
  );

  if (read_error != ESP_OK || current_word_count != 1) {
    copy_string(out_result->reason, sizeof(out_result->reason), "Failed to read current register value");
    return read_error != ESP_OK ? read_error : ESP_FAIL;
  }

  uint16_t next_raw_value = current_words[0];
  if (!map_request_to_raw_value(
        descriptor,
        current_words[0],
        request,
        out_result->reason,
        sizeof(out_result->reason),
        &next_raw_value,
        out_result->new_value,
        sizeof(out_result->new_value)
      )) {
    if (out_result->reason[0] == '\0') {
      copy_string(out_result->reason, sizeof(out_result->reason), "Invalid target value for control");
    }
    return ESP_ERR_INVALID_ARG;
  }

  format_descriptor_value(descriptor, current_words[0], out_result->previous_value, sizeof(out_result->previous_value));

  esp_err_t write_error = deye_modbus_client_write_single_register(transport, &config->rs485, descriptor->address, next_raw_value);
  if (write_error != ESP_OK) {
    copy_string(out_result->reason, sizeof(out_result->reason), "Register write failed");
    return write_error;
  }

  out_result->accepted = true;
  out_result->write_address = descriptor->address;
  out_result->write_value = next_raw_value;
  return ESP_OK;
}
