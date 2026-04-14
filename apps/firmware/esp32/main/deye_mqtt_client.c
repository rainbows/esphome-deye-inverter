#include <string.h>

#include "esp_event.h"
#include "esp_log.h"
#include "freertos/queue.h"
#include "mqtt_client.h"

#include "deye_mqtt_client.h"
#include "deye_topics.h"

static const char *TAG = "deye-mqtt";
static esp_mqtt_client_handle_t CLIENT = NULL;
static bool CONNECTED = false;
static QueueHandle_t COMMAND_QUEUE = NULL;
static deye_topic_scope_t SCOPE = {0};
static const deye_device_settings_t *SETTINGS = NULL;

static const char *scope_value(const char *override, const char *fallback) {
  return (override != NULL && override[0] != '\0') ? override : fallback;
}

static void refresh_scope(const deye_agent_config_t *config, const deye_device_settings_t *settings) {
  if (config == NULL) {
    return;
  }

  SETTINGS = settings;
  SCOPE.tenant_id = scope_value(settings != NULL ? settings->tenant_id : NULL, config->scope.tenant_id);
  SCOPE.site_id = scope_value(settings != NULL ? settings->site_id : NULL, config->scope.site_id);
  SCOPE.device_id = config->scope.device_id;
}

static void subscribe_runtime_topics(void) {
  if (CLIENT == NULL) {
    return;
  }

  char topic[128] = {0};
  if (deye_topic_build(topic, sizeof(topic), &SCOPE, "command", "request") > 0) {
    esp_mqtt_client_subscribe(CLIENT, topic, 1);
  }
}

static void mqtt_event_handler(void *handler_args, esp_event_base_t base, int32_t event_id, void *event_data) {
  (void)handler_args;
  (void)base;
  esp_mqtt_event_handle_t event = (esp_mqtt_event_handle_t)event_data;

  switch ((esp_mqtt_event_id_t)event_id) {
    case MQTT_EVENT_CONNECTED:
      CONNECTED = true;
      ESP_LOGI(TAG, "Connected to MQTT broker");
      subscribe_runtime_topics();
      break;
    case MQTT_EVENT_DISCONNECTED:
      CONNECTED = false;
      ESP_LOGW(TAG, "Disconnected from MQTT broker");
      break;
    case MQTT_EVENT_DATA:
      if (event != NULL && COMMAND_QUEUE != NULL) {
        deye_mqtt_command_message_t message = {0};
        const int topic_len = event->topic_len < (int)(sizeof(message.topic) - 1) ? event->topic_len : (int)(sizeof(message.topic) - 1);
        const int payload_len = event->data_len < (int)(sizeof(message.payload) - 1) ? event->data_len : (int)(sizeof(message.payload) - 1);

        memcpy(message.topic, event->topic, (size_t)topic_len);
        message.topic[topic_len] = '\0';
        memcpy(message.payload, event->data, (size_t)payload_len);
        message.payload[payload_len] = '\0';
        xQueueSend(COMMAND_QUEUE, &message, 0);
      }
      break;
    default:
      break;
  }
}

esp_err_t deye_mqtt_client_init(const deye_agent_config_t *config, const deye_device_settings_t *settings) {
  if (config == NULL || config->mqtt.broker_url == NULL) {
    return ESP_ERR_INVALID_ARG;
  }

  if (CLIENT != NULL) {
    refresh_scope(config, settings);
    subscribe_runtime_topics();
    return ESP_OK;
  }

  refresh_scope(config, settings);

  if (COMMAND_QUEUE == NULL) {
    COMMAND_QUEUE = xQueueCreate(8, sizeof(deye_mqtt_command_message_t));
  }

  const esp_mqtt_client_config_t mqtt_config = {
    .broker.address.uri = config->mqtt.broker_url,
  };

  CLIENT = esp_mqtt_client_init(&mqtt_config);
  if (CLIENT == NULL) {
    return ESP_FAIL;
  }

  esp_mqtt_client_register_event(CLIENT, ESP_EVENT_ANY_ID, mqtt_event_handler, NULL);
  return esp_mqtt_client_start(CLIENT);
}

void deye_mqtt_client_apply_runtime_scope(const deye_agent_config_t *config, const deye_device_settings_t *settings) {
  refresh_scope(config, settings);

  if (CONNECTED) {
    subscribe_runtime_topics();
  }
}

bool deye_mqtt_client_is_connected(void) {
  return CONNECTED;
}

esp_err_t deye_mqtt_client_publish(
  const deye_agent_config_t *config,
  const deye_device_settings_t *settings,
  const char *channel,
  const char *message_type,
  const char *payload,
  int qos,
  int retain
) {
  if (config == NULL || payload == NULL) {
    return ESP_ERR_INVALID_ARG;
  }

  if (CLIENT == NULL || !CONNECTED) {
    return ESP_ERR_INVALID_STATE;
  }

  char topic[128] = {0};
  const deye_topic_scope_t scope = {
    .tenant_id = scope_value(settings != NULL ? settings->tenant_id : NULL, config->scope.tenant_id),
    .site_id = scope_value(settings != NULL ? settings->site_id : NULL, config->scope.site_id),
    .device_id = config->scope.device_id
  };

  if (deye_topic_build(topic, sizeof(topic), &scope, channel, message_type) <= 0) {
    return ESP_FAIL;
  }

  const int message_id = esp_mqtt_client_publish(CLIENT, topic, payload, 0, qos, retain);
  return message_id >= 0 ? ESP_OK : ESP_FAIL;
}

esp_err_t deye_mqtt_client_publish_raw(const deye_agent_config_t *config, const deye_device_settings_t *settings, const char *payload) {
  return deye_mqtt_client_publish(config, settings, "telemetry", "raw", payload, 1, 0);
}

esp_err_t deye_mqtt_client_publish_state(const deye_agent_config_t *config, const deye_device_settings_t *settings, const char *payload) {
  return deye_mqtt_client_publish(config, settings, "telemetry", "state", payload, 1, 1);
}

esp_err_t deye_mqtt_client_publish_status(const deye_agent_config_t *config, const deye_device_settings_t *settings, const char *payload) {
  return deye_mqtt_client_publish(config, settings, "event", "status", payload, 1, 1);
}

esp_err_t deye_mqtt_client_publish_command_ack(const deye_agent_config_t *config, const deye_device_settings_t *settings, const char *payload) {
  return deye_mqtt_client_publish(config, settings, "command", "ack", payload, 1, 0);
}

esp_err_t deye_mqtt_client_publish_command_result(const deye_agent_config_t *config, const deye_device_settings_t *settings, const char *payload) {
  return deye_mqtt_client_publish(config, settings, "command", "result", payload, 1, 0);
}

bool deye_mqtt_client_take_command(deye_mqtt_command_message_t *out_message, TickType_t timeout_ticks) {
  if (COMMAND_QUEUE == NULL || out_message == NULL) {
    return false;
  }

  return xQueueReceive(COMMAND_QUEUE, out_message, timeout_ticks) == pdTRUE;
}
