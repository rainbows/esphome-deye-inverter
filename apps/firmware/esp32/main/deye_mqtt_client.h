#ifndef DEYE_MQTT_CLIENT_H
#define DEYE_MQTT_CLIENT_H

#include <stdbool.h>

#include "esp_err.h"
#include "freertos/FreeRTOS.h"

#include "deye_agent_config.h"

typedef struct {
  char topic[128];
  char payload[768];
} deye_mqtt_command_message_t;

esp_err_t deye_mqtt_client_init(const deye_agent_config_t *config);
bool deye_mqtt_client_is_connected(void);
esp_err_t deye_mqtt_client_publish(
  const deye_agent_config_t *config,
  const char *channel,
  const char *message_type,
  const char *payload,
  int qos,
  int retain
);
esp_err_t deye_mqtt_client_publish_raw(const deye_agent_config_t *config, const char *payload);
esp_err_t deye_mqtt_client_publish_state(const deye_agent_config_t *config, const char *payload);
esp_err_t deye_mqtt_client_publish_status(const deye_agent_config_t *config, const char *payload);
esp_err_t deye_mqtt_client_publish_command_ack(const deye_agent_config_t *config, const char *payload);
esp_err_t deye_mqtt_client_publish_command_result(const deye_agent_config_t *config, const char *payload);
bool deye_mqtt_client_take_command(deye_mqtt_command_message_t *out_message, TickType_t timeout_ticks);

#endif
