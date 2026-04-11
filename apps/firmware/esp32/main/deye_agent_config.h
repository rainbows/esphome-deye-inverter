#ifndef DEYE_AGENT_CONFIG_H
#define DEYE_AGENT_CONFIG_H

#include <stdint.h>

typedef struct {
  int uart_port;
  int tx_pin;
  int rx_pin;
  int flow_control_pin;
  uint32_t baud_rate;
  uint8_t modbus_address;
  uint32_t poll_interval_ms;
  uint32_t response_timeout_ms;
  uint32_t inter_frame_delay_ms;
  uint16_t max_registers_per_request;
  uint16_t uart_rx_buffer_size;
} deye_rs485_config_t;

typedef struct {
  const char *tenant_id;
  const char *site_id;
  const char *device_id;
  const char *profile_key;
} deye_scope_config_t;

typedef struct {
  const char *broker_url;
  const char *topic_filter;
} deye_mqtt_config_t;

typedef struct {
  deye_rs485_config_t rs485;
  deye_scope_config_t scope;
  deye_mqtt_config_t mqtt;
} deye_agent_config_t;

const deye_agent_config_t *deye_agent_config_default(void);

#endif
