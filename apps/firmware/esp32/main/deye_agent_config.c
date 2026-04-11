#include "deye_agent_config.h"

// Generated from deye.config.json by npm run firmware:sync-config
static const deye_agent_config_t CONFIG = {
  .rs485 =
    {
      .uart_port = 1,
      .tx_pin = 17,
      .rx_pin = 18,
      .flow_control_pin = 21,
      .baud_rate = 9600,
      .modbus_address = 0x01,
      .poll_interval_ms = 5000,
      .response_timeout_ms = 1200,
      .inter_frame_delay_ms = 40,
      .max_registers_per_request = 40,
      .uart_rx_buffer_size = 512,
    },
  .scope =
    {
      .tenant_id = "tenant-solar-ops",
      .site_id = "site-bangkok-demo",
      .device_id = "deye-gateway-01",
      .profile_key = "deye_hybrid_1p_lv",
    },
  .mqtt =
    {
      .broker_url = "mqtt://192.168.1.10:1883",
      .topic_filter = "pv/v1/+/+/+/telemetry/raw",
    }
};

const deye_agent_config_t *deye_agent_config_default(void) {
  return &CONFIG;
}
