#ifndef DEYE_RS485_UART_H
#define DEYE_RS485_UART_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "esp_err.h"

#include "deye_agent_config.h"

typedef struct {
  deye_rs485_config_t config;
  bool initialized;
} deye_rs485_uart_t;

esp_err_t deye_rs485_uart_init(deye_rs485_uart_t *transport, const deye_rs485_config_t *config);
esp_err_t deye_rs485_uart_exchange(
  const deye_rs485_uart_t *transport,
  const uint8_t *request,
  size_t request_length,
  uint8_t *response,
  size_t expected_response_length,
  size_t response_capacity,
  size_t *out_response_length
);

#endif
