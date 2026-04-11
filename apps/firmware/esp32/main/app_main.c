#include <stdio.h>
#include <stdlib.h>

#include "esp_event.h"
#include "esp_log.h"
#include "nvs_flash.h"

#include "deye_agent_config.h"
#include "deye_debug_state.h"
#include "deye_device_settings.h"
#include "deye_local_http.h"
#include "deye_modbus_rtu.h"
#include "deye_ota_client.h"
#include "deye_poll_plan.h"
#include "deye_poll_runtime.h"
#include "deye_profile_runtime.h"
#include "deye_register_codec.h"
#include "deye_runtime_agent.h"
#include "deye_telemetry_payload.h"
#include "deye_topics.h"
#include "deye_wifi_manager.h"
#include "generated/deye_hybrid_1p_lv_profile.h"

static const char *TAG = "deye-edge-agent";
static const char *FIRMWARE_VERSION = "0.1.0-dev";
static deye_device_settings_t DEVICE_SETTINGS = {0};

static void log_profile_summary(void) {
  ESP_LOGI(TAG, "Loaded profile: %s", deye_hybrid_1p_lv_profile.profile_key);
  ESP_LOGI(
    TAG,
    "Descriptor count: %u metrics, %u controls",
    (unsigned)deye_profile_count_by_role(&deye_hybrid_1p_lv_profile, DEYE_ROLE_METRIC),
    (unsigned)deye_profile_count_by_role(&deye_hybrid_1p_lv_profile, DEYE_ROLE_CONTROL)
  );

  for (size_t index = 0; index < deye_hybrid_1p_lv_profile.descriptor_count && index < 8; ++index) {
    const deye_profile_descriptor_t *descriptor = deye_profile_descriptor_at(&deye_hybrid_1p_lv_profile, index);
    if (descriptor == NULL) {
      continue;
    }

    ESP_LOGI(
      TAG,
      "[%u] %s addr=%u type=%s writable=%s",
      (unsigned)index,
      descriptor->key,
      descriptor->address,
      deye_value_type_name(descriptor->value_type),
      descriptor->writable ? "yes" : "no"
    );
  }
}

static void log_board_defaults(void) {
  const deye_agent_config_t *config = deye_agent_config_default();
  ESP_LOGI(
    TAG,
    "Board defaults uart=%d tx=%d rx=%d flow=%d baud=%lu addr=0x%02x",
    config->rs485.uart_port,
    config->rs485.tx_pin,
    config->rs485.rx_pin,
    config->rs485.flow_control_pin,
    (unsigned long)config->rs485.baud_rate,
    config->rs485.modbus_address
  );
  ESP_LOGI(
    TAG,
    "RS485 runtime poll=%lums timeout=%lums max_regs=%u rx_buf=%u",
    (unsigned long)config->rs485.poll_interval_ms,
    (unsigned long)config->rs485.response_timeout_ms,
    config->rs485.max_registers_per_request,
    config->rs485.uart_rx_buffer_size
  );
}

static void log_topic_examples(void) {
  char topic[128] = {0};
  const deye_agent_config_t *config = deye_agent_config_default();
  const deye_topic_scope_t scope = {
    .tenant_id = config->scope.tenant_id,
    .site_id = config->scope.site_id,
    .device_id = config->scope.device_id
  };

  if (deye_topic_build(topic, sizeof(topic), &scope, "telemetry", "raw") > 0) {
    ESP_LOGI(TAG, "Telemetry topic: %s", topic);
  }

  if (deye_topic_build(topic, sizeof(topic), &scope, "command", "request") > 0) {
    ESP_LOGI(TAG, "Command topic: %s", topic);
  }
}

static void log_poll_plan_preview(void) {
  deye_poll_item_t items[16] = {0};
  deye_poll_batch_t batches[8] = {0};
  const size_t count = deye_poll_plan_build_metrics(&deye_hybrid_1p_lv_profile, items, 16);
  const size_t batch_count = deye_poll_plan_build_batches(items, count, 0, batches, 8);

  ESP_LOGI(TAG, "Prepared %u metric poll items for preview", (unsigned)count);

  for (size_t index = 0; index < count && index < 6; ++index) {
    ESP_LOGI(
      TAG,
      "poll[%u] %s addr=%u regs=%u",
      (unsigned)index,
      items[index].descriptor->key,
      items[index].descriptor->address,
      items[index].register_count
    );
  }

  for (size_t index = 0; index < batch_count; ++index) {
    ESP_LOGI(
      TAG,
      "batch[%u] type=%u start=%u regs=%u items=%u",
      (unsigned)index,
      (unsigned)batches[index].register_type,
      batches[index].start_address,
      batches[index].register_count,
      (unsigned)batches[index].item_count
    );
  }
}

static void log_modbus_request_preview(void) {
  const deye_profile_descriptor_t *grid_power = deye_profile_find_descriptor(&deye_hybrid_1p_lv_profile, "grid.power_w");
  if (grid_power == NULL) {
    return;
  }

  uint8_t frame[DEYE_MODBUS_MAX_FRAME_SIZE] = {0};
  const deye_agent_config_t *config = deye_agent_config_default();
  const size_t frame_length = deye_modbus_build_read_request(
    config->rs485.modbus_address,
    grid_power->register_type,
    grid_power->address,
    1,
    frame,
    sizeof(frame)
  );

  if (frame_length == 0) {
    return;
  }

  char hex_frame[96] = {0};
  size_t cursor = 0;
  for (size_t index = 0; index < frame_length && cursor + 4 < sizeof(hex_frame); ++index) {
    cursor += (size_t)snprintf(
      hex_frame + cursor,
      sizeof(hex_frame) - cursor,
      index == 0 ? "%02X" : " %02X",
      frame[index]
    );
  }

  ESP_LOGI(TAG, "Modbus read preview for %s: %s", grid_power->key, hex_frame);
  deye_debug_state_record_modbus_success(grid_power->address, 1, frame, frame_length, NULL, 0);
}

static void log_batch_decode_preview(void) {
  deye_poll_item_t items[16] = {0};
  deye_poll_batch_t batches[8] = {0};
  deye_decoded_sample_t decoded_samples[8] = {0};
  const size_t item_count = deye_poll_plan_build_metrics(&deye_hybrid_1p_lv_profile, items, 16);
  const size_t batch_count = deye_poll_plan_build_batches(items, item_count, 0, batches, 8);

  if (batch_count == 0) {
    return;
  }

  const deye_poll_batch_t *batch = &batches[0];
  uint16_t batch_words[32] = {0};
  const size_t batch_word_count =
    batch->register_count < (sizeof(batch_words) / sizeof(batch_words[0]))
      ? batch->register_count
      : (sizeof(batch_words) / sizeof(batch_words[0]));

  for (size_t index = 0; index < batch_word_count; ++index) {
    const uint16_t address = (uint16_t)(batch->start_address + index);

    if (address == 70) {
      batch_words[index] = 15;
    } else if (address == 71) {
      batch_words[index] = 12;
    } else if (address == 72) {
      batch_words[index] = 800;
    } else if (address == 73) {
      batch_words[index] = 0;
    } else if (address == 74) {
      batch_words[index] = 650;
    } else if (address == 75) {
      batch_words[index] = 0;
    }
  }

  const size_t decoded_count = deye_poll_runtime_decode_batch(
    items,
    batch,
    batch_words,
    batch_word_count,
    decoded_samples,
    sizeof(decoded_samples) / sizeof(decoded_samples[0])
  );

  for (size_t index = 0; index < decoded_count; ++index) {
    const deye_metric_sample_t *sample = &decoded_samples[index].sample;
    switch (sample->kind) {
      case DEYE_SAMPLE_NUMBER:
        ESP_LOGI(TAG, "decoded[%u] %s=%0.3f", (unsigned)index, sample->descriptor->key, sample->value.number_value);
        deye_debug_state_record_metric_number(sample->descriptor->key, sample->value.number_value, "preview");
        break;
      case DEYE_SAMPLE_BOOL:
        ESP_LOGI(TAG, "decoded[%u] %s=%s", (unsigned)index, sample->descriptor->key, sample->value.bool_value ? "true" : "false");
        deye_debug_state_record_metric_text(
          sample->descriptor->key,
          sample->value.bool_value ? "true" : "false",
          "preview"
        );
        break;
      case DEYE_SAMPLE_STRING:
        ESP_LOGI(TAG, "decoded[%u] %s=%s", (unsigned)index, sample->descriptor->key, sample->value.string_value);
        deye_debug_state_record_metric_text(sample->descriptor->key, sample->value.string_value, "preview");
        break;
      default:
        break;
    }
  }
}

static void log_payload_preview(void) {
  const deye_profile_descriptor_t *grid_power = deye_profile_find_descriptor(&deye_hybrid_1p_lv_profile, "grid.power_w");
  const deye_profile_descriptor_t *battery_soc = deye_profile_find_descriptor(&deye_hybrid_1p_lv_profile, "battery.soc_pct");
  const deye_profile_descriptor_t *running_status =
    deye_profile_find_descriptor(&deye_hybrid_1p_lv_profile, "device.running_status");
  deye_metric_sample_t samples[3] = {0};
  char running_status_buffer[32] = {0};
  size_t sample_count = 0;

  const uint16_t grid_power_words[] = {(uint16_t)(int16_t)-520};
  const uint16_t battery_soc_words[] = {78};
  const uint16_t running_status_words[] = {2};

  if (deye_descriptor_decode_sample(
        grid_power,
        grid_power_words,
        sizeof(grid_power_words) / sizeof(grid_power_words[0]),
        &samples[sample_count],
        NULL,
        0
      )) {
    sample_count += 1;
  }

  if (deye_descriptor_decode_sample(
        battery_soc,
        battery_soc_words,
        sizeof(battery_soc_words) / sizeof(battery_soc_words[0]),
        &samples[sample_count],
        NULL,
        0
      )) {
    sample_count += 1;
  }

  if (deye_descriptor_decode_sample(
        running_status,
        running_status_words,
        sizeof(running_status_words) / sizeof(running_status_words[0]),
        &samples[sample_count],
        running_status_buffer,
        sizeof(running_status_buffer)
      )) {
    sample_count += 1;
  }

  char *payload = deye_telemetry_build_raw_json(
    deye_hybrid_1p_lv_profile.profile_key,
    "msg-firmware-preview-001",
    "2026-04-11T09:30:00Z",
    5000,
    1,
    samples,
    sample_count
  );

  if (payload != NULL) {
    ESP_LOGI(TAG, "Telemetry payload preview: %s", payload);
    free(payload);
  }
}

void app_main(void) {
  ESP_ERROR_CHECK(nvs_flash_init());
  ESP_ERROR_CHECK(esp_event_loop_create_default());
  deye_debug_state_reset();
  deye_ota_client_init();

  ESP_ERROR_CHECK(deye_device_settings_load(&DEVICE_SETTINGS));
  ESP_ERROR_CHECK(deye_wifi_manager_init(&DEVICE_SETTINGS));

  ESP_LOGI(TAG, "Booting Deye edge agent firmware scaffold");
  log_board_defaults();
  log_profile_summary();
  log_poll_plan_preview();
  log_modbus_request_preview();
  log_batch_decode_preview();
  log_topic_examples();
  log_payload_preview();
  ESP_ERROR_CHECK(deye_local_http_start(deye_agent_config_default(), &DEVICE_SETTINGS, FIRMWARE_VERSION));
  ESP_LOGI(TAG, "Local management UI ready at http://192.168.4.1/");
  ESP_ERROR_CHECK(
    deye_runtime_agent_start(
      deye_agent_config_default(),
      &DEVICE_SETTINGS,
      &deye_hybrid_1p_lv_profile,
      FIRMWARE_VERSION
    )
  );
  ESP_LOGI(TAG, "Background polling, MQTT publish, and OTA policy tasks started");
}
