#include <string.h>

#include "driver/uart.h"
#include "esp_check.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#include "deye_rs485_uart.h"

#define DEYE_RS485_READ_CHUNK_MS 50

esp_err_t deye_rs485_uart_init(deye_rs485_uart_t *transport, const deye_rs485_config_t *config) {
  ESP_RETURN_ON_FALSE(transport != NULL, ESP_ERR_INVALID_ARG, "deye-rs485", "transport is required");
  ESP_RETURN_ON_FALSE(config != NULL, ESP_ERR_INVALID_ARG, "deye-rs485", "config is required");

  memset(transport, 0, sizeof(*transport));
  transport->config = *config;

  const uart_config_t uart_config = {
    .baud_rate = (int)config->baud_rate,
    .data_bits = UART_DATA_8_BITS,
    .parity = UART_PARITY_DISABLE,
    .stop_bits = UART_STOP_BITS_1,
    .flow_ctrl = UART_HW_FLOWCTRL_DISABLE,
#if defined(UART_SCLK_DEFAULT)
    .source_clk = UART_SCLK_DEFAULT,
#endif
  };

  ESP_RETURN_ON_ERROR(uart_param_config(config->uart_port, &uart_config), "deye-rs485", "uart_param_config failed");
  ESP_RETURN_ON_ERROR(
    uart_set_pin(config->uart_port, config->tx_pin, config->rx_pin, config->flow_control_pin, UART_PIN_NO_CHANGE),
    "deye-rs485",
    "uart_set_pin failed"
  );
  ESP_RETURN_ON_ERROR(
    uart_driver_install(config->uart_port, config->uart_rx_buffer_size, 0, 0, NULL, 0),
    "deye-rs485",
    "uart_driver_install failed"
  );

#if defined(UART_MODE_RS485_HALF_DUPLEX)
  ESP_RETURN_ON_ERROR(
    uart_set_mode(config->uart_port, UART_MODE_RS485_HALF_DUPLEX),
    "deye-rs485",
    "uart_set_mode failed"
  );
#endif

  transport->initialized = true;
  return ESP_OK;
}

esp_err_t deye_rs485_uart_exchange(
  const deye_rs485_uart_t *transport,
  const uint8_t *request,
  size_t request_length,
  uint8_t *response,
  size_t expected_response_length,
  size_t response_capacity,
  size_t *out_response_length
) {
  ESP_RETURN_ON_FALSE(transport != NULL, ESP_ERR_INVALID_ARG, "deye-rs485", "transport is required");
  ESP_RETURN_ON_FALSE(transport->initialized, ESP_ERR_INVALID_STATE, "deye-rs485", "transport not initialized");
  ESP_RETURN_ON_FALSE(request != NULL, ESP_ERR_INVALID_ARG, "deye-rs485", "request is required");
  ESP_RETURN_ON_FALSE(response != NULL, ESP_ERR_INVALID_ARG, "deye-rs485", "response is required");
  ESP_RETURN_ON_FALSE(out_response_length != NULL, ESP_ERR_INVALID_ARG, "deye-rs485", "response length is required");
  ESP_RETURN_ON_FALSE(
    response_capacity >= expected_response_length,
    ESP_ERR_INVALID_SIZE,
    "deye-rs485",
    "response buffer too small"
  );

  *out_response_length = 0;

  ESP_RETURN_ON_ERROR(
    uart_flush_input(transport->config.uart_port),
    "deye-rs485",
    "uart_flush_input failed"
  );

  const int written = uart_write_bytes(transport->config.uart_port, request, request_length);
  ESP_RETURN_ON_FALSE(written == (int)request_length, ESP_FAIL, "deye-rs485", "uart_write_bytes incomplete");

  ESP_RETURN_ON_ERROR(
    uart_wait_tx_done(transport->config.uart_port, pdMS_TO_TICKS(transport->config.response_timeout_ms)),
    "deye-rs485",
    "uart_wait_tx_done failed"
  );

  if (transport->config.inter_frame_delay_ms > 0) {
    vTaskDelay(pdMS_TO_TICKS(transport->config.inter_frame_delay_ms));
  }

  const TickType_t timeout_ticks = pdMS_TO_TICKS(transport->config.response_timeout_ms);
  const TickType_t started_at = xTaskGetTickCount();

  while (*out_response_length < expected_response_length) {
    const TickType_t elapsed = xTaskGetTickCount() - started_at;
    if (elapsed >= timeout_ticks) {
      return ESP_ERR_TIMEOUT;
    }

    const TickType_t remaining = timeout_ticks - elapsed;
    const TickType_t chunk_timeout =
      remaining > pdMS_TO_TICKS(DEYE_RS485_READ_CHUNK_MS) ? pdMS_TO_TICKS(DEYE_RS485_READ_CHUNK_MS) : remaining;
    const int read = uart_read_bytes(
      transport->config.uart_port,
      response + *out_response_length,
      expected_response_length - *out_response_length,
      chunk_timeout
    );

    if (read < 0) {
      return ESP_FAIL;
    }

    if (read == 0) {
      vTaskDelay(1);
      continue;
    }

    *out_response_length += (size_t)read;
  }

  return ESP_OK;
}
