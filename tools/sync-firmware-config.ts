import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { getFirmwareDefaults } from "../packages/config/src/index";

const firmware = getFirmwareDefaults();

const content = `#include "deye_agent_config.h"

// Generated from deye.config.json by npm run firmware:sync-config
static const deye_agent_config_t CONFIG = {
  .rs485 =
    {
      .uart_port = ${firmware.rs485.uartPort},
      .tx_pin = ${firmware.rs485.txPin},
      .rx_pin = ${firmware.rs485.rxPin},
      .flow_control_pin = ${firmware.rs485.flowControlPin},
      .baud_rate = ${firmware.rs485.baudRate},
      .modbus_address = 0x${firmware.rs485.modbusAddress.toString(16).padStart(2, "0")},
      .poll_interval_ms = ${firmware.rs485.pollIntervalMs},
      .response_timeout_ms = ${firmware.rs485.responseTimeoutMs},
      .inter_frame_delay_ms = ${firmware.rs485.interFrameDelayMs},
      .max_registers_per_request = ${firmware.rs485.maxRegistersPerRequest},
      .uart_rx_buffer_size = ${firmware.rs485.uartRxBufferSize},
    },
  .scope =
    {
      .tenant_id = "${firmware.scope.tenantId}",
      .site_id = "${firmware.scope.siteId}",
      .device_id = "${firmware.scope.deviceId}",
      .profile_key = "${firmware.scope.profileKey}",
    },
  .mqtt =
    {
      .broker_url = "${firmware.mqtt.brokerUrl}",
      .topic_filter = "${firmware.mqtt.topicFilter}",
    }
};

const deye_agent_config_t *deye_agent_config_default(void) {
  return &CONFIG;
}
`;

writeFileSync(resolve("apps/firmware/esp32/main/deye_agent_config.c"), content);
console.log("Synced firmware defaults from deye.config.json");
