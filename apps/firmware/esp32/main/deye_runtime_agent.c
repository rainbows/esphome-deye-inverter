#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "esp_check.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"

#include "deye_command_handler.h"
#include "deye_debug_state.h"
#include "deye_modbus_client.h"
#include "deye_mqtt_client.h"
#include "deye_ota_client.h"
#include "deye_poll_plan.h"
#include "deye_poll_runtime.h"
#include "deye_rs485_uart.h"
#include "deye_runtime_agent.h"
#include "deye_telemetry_payload.h"
#include "deye_time_utils.h"
#include "deye_wifi_manager.h"

#define DEYE_RUNTIME_ITEM_CAPACITY 192
#define DEYE_RUNTIME_BATCH_CAPACITY 192
#define DEYE_RUNTIME_DECODED_CAPACITY 192
#define DEYE_RUNTIME_WORD_BUFFER_CAPACITY 64
#define DEYE_RUNTIME_STATUS_INTERVAL_MS (60 * 1000)
#define DEYE_RUNTIME_BATCH_YIELD_MS 10
#define DEYE_RUNTIME_WORKER_CORE 1

static const char *TAG = "deye-runtime";

typedef struct {
  const deye_agent_config_t *config;
  const deye_device_settings_t *settings;
  const deye_profile_t *profile;
  const char *current_version;
  deye_rs485_uart_t rs485;
  deye_poll_item_t items[DEYE_RUNTIME_ITEM_CAPACITY];
  deye_poll_batch_t batches[DEYE_RUNTIME_BATCH_CAPACITY];
  deye_metric_sample_t publish_samples[DEYE_RUNTIME_DECODED_CAPACITY];
  size_t item_count;
  size_t batch_count;
  uint32_t sequence;
  bool mqtt_started;
  bool rs485_ready;
  bool mqtt_was_connected;
  bool command_task_started;
  TickType_t last_status_tick;
  SemaphoreHandle_t transport_lock;
} deye_runtime_context_t;

static deye_runtime_context_t CONTEXT = {0};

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

static esp_err_t publish_status_event(deye_runtime_context_t *context, const char *status, const char *boot_reason) {
  if (context == NULL || !context->mqtt_started || !deye_mqtt_client_is_connected()) {
    return ESP_ERR_INVALID_STATE;
  }

  char reported_at[32] = {0};
  deye_time_now_iso8601(reported_at, sizeof(reported_at));

  char *payload =
    deye_telemetry_build_status_json(status, reported_at, context->profile->profile_key, "wifi", boot_reason);
  if (payload == NULL) {
    return ESP_ERR_NO_MEM;
  }

  esp_err_t error = deye_mqtt_client_publish_status(context->config, context->settings, payload);
  free(payload);

  if (error == ESP_OK) {
    context->last_status_tick = xTaskGetTickCount();
  }

  return error;
}

static size_t read_batch_window(
  deye_runtime_context_t *context,
  const deye_poll_batch_t *batch,
  uint16_t *batch_words,
  size_t batch_word_capacity
) {
  if (context == NULL || batch == NULL || batch_words == NULL) {
    return 0;
  }

  size_t total_read = 0;
  uint16_t current_address = batch->start_address;
  uint16_t remaining = batch->register_count;

  while (remaining > 0) {
    const uint16_t request_count =
      remaining > context->config->rs485.max_registers_per_request ? context->config->rs485.max_registers_per_request : remaining;

    if (context->transport_lock == NULL ||
        xSemaphoreTake(context->transport_lock, pdMS_TO_TICKS(context->config->rs485.response_timeout_ms + 500)) != pdTRUE) {
      deye_debug_state_record_modbus_failure(current_address, request_count, "RS485 bus busy", NULL, 0);
      ESP_LOGW(TAG, "RS485 bus busy for batch read type=%u address=%u count=%u", (unsigned)batch->register_type, current_address, request_count);
      break;
    }

    size_t word_count = 0;
    esp_err_t error = deye_modbus_client_read_registers(
      &context->rs485,
      &context->config->rs485,
      batch->register_type,
      current_address,
      request_count,
      batch_words + total_read,
      batch_word_capacity - total_read,
      &word_count
    );

    xSemaphoreGive(context->transport_lock);

    if (error != ESP_OK) {
      deye_debug_state_record_modbus_failure(current_address, request_count, esp_err_to_name(error), NULL, 0);
      ESP_LOGW(
        TAG,
        "Modbus read failed type=%u address=%u count=%u: %s",
        (unsigned)batch->register_type,
        current_address,
        request_count,
        esp_err_to_name(error)
      );
      break;
    }

    deye_debug_state_record_modbus_success(current_address, request_count, NULL, 0, NULL, 0);
    total_read += word_count;
    current_address = (uint16_t)(current_address + request_count);
    remaining = (uint16_t)(remaining - request_count);

    // Let the scheduler service Wi-Fi and system tasks between Modbus windows.
    vTaskDelay(pdMS_TO_TICKS(DEYE_RUNTIME_BATCH_YIELD_MS));
  }

  return total_read;
}

static size_t collect_metric_samples(
  deye_runtime_context_t *context,
  deye_decoded_sample_t *decoded_samples,
  size_t decoded_capacity
) {
  uint16_t batch_words[DEYE_RUNTIME_WORD_BUFFER_CAPACITY] = {0};
  size_t decoded_count = 0;
  char updated_at[32] = {0};
  deye_time_now_iso8601(updated_at, sizeof(updated_at));

  for (size_t index = 0; index < context->batch_count && decoded_count < decoded_capacity; ++index) {
    const deye_poll_batch_t *batch = &context->batches[index];
    if (batch->register_count > DEYE_RUNTIME_WORD_BUFFER_CAPACITY) {
      ESP_LOGW(TAG, "Skipping oversized batch at %u (%u registers)", batch->start_address, batch->register_count);
      continue;
    }

    memset(batch_words, 0, sizeof(batch_words));
    const size_t word_count = read_batch_window(context, batch, batch_words, DEYE_RUNTIME_WORD_BUFFER_CAPACITY);
    if (word_count == 0) {
      continue;
    }

    const size_t next_count = deye_poll_runtime_decode_batch(
      context->items,
      batch,
      batch_words,
      word_count,
      decoded_samples + decoded_count,
      decoded_capacity - decoded_count
    );

    for (size_t sample_index = decoded_count; sample_index < decoded_count + next_count; ++sample_index) {
      const deye_metric_sample_t *sample = &decoded_samples[sample_index].sample;
      switch (sample->kind) {
        case DEYE_SAMPLE_NUMBER:
          deye_debug_state_record_metric_number(sample->descriptor->key, sample->value.number_value, updated_at);
          break;
        case DEYE_SAMPLE_BOOL:
          deye_debug_state_record_metric_text(sample->descriptor->key, sample->value.bool_value ? "true" : "false", updated_at);
          break;
        case DEYE_SAMPLE_STRING:
          deye_debug_state_record_metric_text(sample->descriptor->key, sample->value.string_value, updated_at);
          break;
        default:
          break;
      }
    }

    decoded_count += next_count;
    vTaskDelay(pdMS_TO_TICKS(DEYE_RUNTIME_BATCH_YIELD_MS));
  }

  return decoded_count;
}

static void publish_metric_snapshots(
  deye_runtime_context_t *context,
  deye_decoded_sample_t *decoded_samples,
  size_t decoded_count,
  const char *sent_at
) {
  if (context == NULL || decoded_samples == NULL || decoded_count == 0 || sent_at == NULL) {
    return;
  }

  for (size_t index = 0; index < decoded_count; ++index) {
    context->publish_samples[index] = decoded_samples[index].sample;
  }

  char message_id[48] = {0};
  snprintf(message_id, sizeof(message_id), "msg-%s-%lu", context->config->scope.device_id, (unsigned long)context->sequence);

  char *raw_payload = deye_telemetry_build_raw_json(
    context->profile->profile_key,
    message_id,
    sent_at,
    context->config->rs485.poll_interval_ms,
    context->sequence,
    context->publish_samples,
    decoded_count
  );

  if (raw_payload != NULL) {
    esp_err_t publish_error = deye_mqtt_client_publish_raw(context->config, context->settings, raw_payload);
    if (publish_error != ESP_OK) {
      ESP_LOGW(TAG, "MQTT raw publish failed: %s", esp_err_to_name(publish_error));
    }
    free(raw_payload);
  }

  char *state_payload =
    deye_telemetry_build_state_json(context->profile->profile_key, sent_at, context->publish_samples, decoded_count);
  if (state_payload != NULL) {
    esp_err_t publish_error = deye_mqtt_client_publish_state(context->config, context->settings, state_payload);
    if (publish_error != ESP_OK) {
      ESP_LOGW(TAG, "MQTT state publish failed: %s", esp_err_to_name(publish_error));
    }
    free(state_payload);
  }
}

static void command_task(void *argument) {
  deye_runtime_context_t *context = (deye_runtime_context_t *)argument;

  while (true) {
    deye_mqtt_command_message_t message = {0};
    if (!deye_mqtt_client_take_command(&message, pdMS_TO_TICKS(1000))) {
      vTaskDelay(pdMS_TO_TICKS(50));
      continue;
    }

    deye_command_request_t request = {0};
    if (!deye_command_parse_request(message.payload, &request)) {
      ESP_LOGW(TAG, "Ignoring invalid command payload on %s", message.topic);
      continue;
    }

    char device_time[32] = {0};
    deye_time_now_iso8601(device_time, sizeof(device_time));

    deye_command_result_t result = {0};
    esp_err_t preflight_error = deye_command_preflight_validate(&request, context->profile, device_time, &result);
    const bool accepted = preflight_error == ESP_OK;

    char *ack_payload = deye_command_build_ack_json(&request, accepted, accepted ? NULL : result.reason, device_time);
    if (ack_payload != NULL) {
      esp_err_t ack_error = deye_mqtt_client_publish_command_ack(context->config, context->settings, ack_payload);
      if (ack_error != ESP_OK) {
        ESP_LOGW(TAG, "MQTT command ack publish failed: %s", esp_err_to_name(ack_error));
      }
      free(ack_payload);
    }

    if (!accepted) {
      deye_time_now_iso8601(device_time, sizeof(device_time));
      char *result_payload = deye_command_build_result_json(&request, &result, device_time);
      if (result_payload != NULL) {
        esp_err_t publish_error = deye_mqtt_client_publish_command_result(context->config, context->settings, result_payload);
        if (publish_error != ESP_OK) {
          ESP_LOGW(TAG, "MQTT command result publish failed: %s", esp_err_to_name(publish_error));
        }
        free(result_payload);
      }
      continue;
    }

    esp_err_t execute_error = ESP_FAIL;

    if (!context->rs485_ready) {
      copy_string(result.reason, sizeof(result.reason), "RS485 transport unavailable");
      execute_error = ESP_ERR_INVALID_STATE;
    } else if (context->transport_lock == NULL ||
               xSemaphoreTake(context->transport_lock, pdMS_TO_TICKS(context->config->rs485.response_timeout_ms + 1500)) != pdTRUE) {
      copy_string(result.reason, sizeof(result.reason), "RS485 bus busy");
      execute_error = ESP_ERR_TIMEOUT;
    } else {
      execute_error = deye_command_execute(&request, context->profile, context->config, &context->rs485, &result);
      xSemaphoreGive(context->transport_lock);
    }

    if (execute_error != ESP_OK && result.reason[0] == '\0') {
      copy_string(result.reason, sizeof(result.reason), esp_err_to_name(execute_error));
    }

    deye_time_now_iso8601(device_time, sizeof(device_time));
    char *result_payload = deye_command_build_result_json(&request, &result, device_time);
    if (result_payload != NULL) {
      esp_err_t publish_error = deye_mqtt_client_publish_command_result(context->config, context->settings, result_payload);
      if (publish_error != ESP_OK) {
        ESP_LOGW(TAG, "MQTT command result publish failed: %s", esp_err_to_name(publish_error));
      }
      free(result_payload);
    }

    if (execute_error == ESP_OK && result.new_value[0] != '\0') {
      deye_debug_state_record_metric_text(request.target_key, result.new_value, device_time);
      publish_status_event(context, "online", "command_applied");
    }
  }
}

static void poll_task(void *argument) {
  deye_runtime_context_t *context = (deye_runtime_context_t *)argument;
  deye_decoded_sample_t *decoded_samples =
    calloc(DEYE_RUNTIME_DECODED_CAPACITY, sizeof(deye_decoded_sample_t));

  if (decoded_samples == NULL) {
    ESP_LOGE(TAG, "Failed to allocate decoded sample buffer");
    vTaskDelete(NULL);
    return;
  }

  while (true) {
    const deye_wifi_status_t *wifi = deye_wifi_manager_status();

    if (deye_wifi_manager_scan_in_progress()) {
      vTaskDelay(pdMS_TO_TICKS(1000));
      continue;
    }

    if (!context->mqtt_started && wifi->station_connected) {
      if (deye_mqtt_client_init(context->config, context->settings) == ESP_OK) {
        context->mqtt_started = true;
        if (!context->command_task_started) {
          BaseType_t command_task_created =
            xTaskCreatePinnedToCore(command_task, "deye_cmd", 8192, context, 3, NULL, DEYE_RUNTIME_WORKER_CORE);
          if (command_task_created == pdPASS) {
            context->command_task_started = true;
          } else {
            ESP_LOGW(TAG, "Failed to start command task");
          }
        }
      }
    }

    if (!context->rs485_ready) {
      if (deye_rs485_uart_init(&context->rs485, &context->config->rs485) == ESP_OK) {
        context->rs485_ready = true;
        ESP_LOGI(TAG, "RS485 transport ready");
      } else {
        ESP_LOGW(TAG, "RS485 transport init failed, retrying");
        vTaskDelay(pdMS_TO_TICKS(3000));
        continue;
      }
    }

    memset(decoded_samples, 0, sizeof(deye_decoded_sample_t) * DEYE_RUNTIME_DECODED_CAPACITY);
    const size_t decoded_count = collect_metric_samples(context, decoded_samples, DEYE_RUNTIME_DECODED_CAPACITY);
    if (decoded_count == 0) {
      vTaskDelay(pdMS_TO_TICKS(context->config->rs485.poll_interval_ms));
      continue;
    }

    if (context->mqtt_started && deye_mqtt_client_is_connected()) {
      char sent_at[32] = {0};
      deye_time_now_iso8601(sent_at, sizeof(sent_at));
      if (!context->mqtt_was_connected) {
        publish_status_event(context, "online", context->sequence == 0 ? "startup" : "reconnected");
      } else if (context->last_status_tick == 0 ||
                 (xTaskGetTickCount() - context->last_status_tick) >= pdMS_TO_TICKS(DEYE_RUNTIME_STATUS_INTERVAL_MS)) {
        publish_status_event(context, "online", "runtime");
      }

      publish_metric_snapshots(context, decoded_samples, decoded_count, sent_at);
    }

    context->mqtt_was_connected = context->mqtt_started && deye_mqtt_client_is_connected();

    context->sequence += 1;
    vTaskDelay(pdMS_TO_TICKS(context->config->rs485.poll_interval_ms));
  }
}

static void ota_task(void *argument) {
  deye_runtime_context_t *context = (deye_runtime_context_t *)argument;

  while (true) {
    const deye_wifi_status_t *wifi = deye_wifi_manager_status();
    const deye_ota_status_t *ota = deye_ota_client_status();

    if (wifi->station_connected && context->settings->ota_base_url[0] != '\0') {
      esp_err_t error = deye_ota_client_check_assignment(context->config, context->settings, context->current_version);
      if (error == ESP_OK && ota->update_available && (context->settings->ota_auto_apply || ota->mandatory)) {
        ESP_LOGI(
          TAG,
          "OTA update available: %s (auto_apply=%s mandatory=%s)",
          ota->target_version,
          context->settings->ota_auto_apply ? "yes" : "no",
          ota->mandatory ? "yes" : "no"
        );
        esp_err_t apply_error =
          deye_ota_client_apply_pending_release(context->config, context->settings, context->current_version);
        if (apply_error != ESP_OK) {
          ESP_LOGW(TAG, "OTA apply failed: %s", esp_err_to_name(apply_error));
        }
      }
    }

    vTaskDelay(pdMS_TO_TICKS(10 * 60 * 1000));
  }
}

esp_err_t deye_runtime_agent_start(
  const deye_agent_config_t *config,
  const deye_device_settings_t *settings,
  const deye_profile_t *profile,
  const char *current_version
) {
  ESP_RETURN_ON_FALSE(config != NULL, ESP_ERR_INVALID_ARG, TAG, "config is required");
  ESP_RETURN_ON_FALSE(settings != NULL, ESP_ERR_INVALID_ARG, TAG, "settings are required");
  ESP_RETURN_ON_FALSE(profile != NULL, ESP_ERR_INVALID_ARG, TAG, "profile is required");

  memset(&CONTEXT, 0, sizeof(CONTEXT));
  CONTEXT.config = config;
  CONTEXT.settings = settings;
  CONTEXT.profile = profile;
  CONTEXT.current_version = current_version;
  CONTEXT.transport_lock = xSemaphoreCreateMutex();

  CONTEXT.item_count = deye_poll_plan_build_metrics(profile, CONTEXT.items, DEYE_RUNTIME_ITEM_CAPACITY);
  CONTEXT.batch_count = deye_poll_plan_build_batches(CONTEXT.items, CONTEXT.item_count, 0, CONTEXT.batches, DEYE_RUNTIME_BATCH_CAPACITY);

  ESP_RETURN_ON_FALSE(CONTEXT.transport_lock != NULL, ESP_ERR_NO_MEM, TAG, "failed to allocate RS485 lock");

  ESP_LOGI(
    TAG,
    "Runtime agent prepared %u poll items across %u batches",
    (unsigned)CONTEXT.item_count,
    (unsigned)CONTEXT.batch_count
  );

  BaseType_t poll_task_created =
    xTaskCreatePinnedToCore(poll_task, "deye_poll", 12288, &CONTEXT, 3, NULL, DEYE_RUNTIME_WORKER_CORE);
  BaseType_t ota_task_created =
    xTaskCreatePinnedToCore(ota_task, "deye_ota", 6144, &CONTEXT, 2, NULL, DEYE_RUNTIME_WORKER_CORE);

  if (poll_task_created != pdPASS || ota_task_created != pdPASS) {
    return ESP_FAIL;
  }

  return ESP_OK;
}
