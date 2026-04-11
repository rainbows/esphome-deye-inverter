#ifndef DEYE_MODBUS_CLIENT_H
#define DEYE_MODBUS_CLIENT_H

#include <stddef.h>
#include <stdint.h>

#include "esp_err.h"

#include "deye_agent_config.h"
#include "deye_profile_types.h"
#include "deye_rs485_uart.h"

esp_err_t deye_modbus_client_read_registers(
  const deye_rs485_uart_t *transport,
  const deye_rs485_config_t *config,
  deye_register_type_t register_type,
  uint16_t start_address,
  uint16_t register_count,
  uint16_t *out_words,
  size_t out_word_capacity,
  size_t *out_word_count
);
esp_err_t deye_modbus_client_write_single_register(
  const deye_rs485_uart_t *transport,
  const deye_rs485_config_t *config,
  uint16_t register_address,
  uint16_t register_value
);

#endif
