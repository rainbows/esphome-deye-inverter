#include "esp_check.h"

#include "deye_modbus_client.h"
#include "deye_modbus_rtu.h"

esp_err_t deye_modbus_client_read_registers(
  const deye_rs485_uart_t *transport,
  const deye_rs485_config_t *config,
  deye_register_type_t register_type,
  uint16_t start_address,
  uint16_t register_count,
  uint16_t *out_words,
  size_t out_word_capacity,
  size_t *out_word_count
) {
  ESP_RETURN_ON_FALSE(config != NULL, ESP_ERR_INVALID_ARG, "deye-modbus", "config is required");
  ESP_RETURN_ON_FALSE(register_count > 0, ESP_ERR_INVALID_ARG, "deye-modbus", "register_count must be positive");
  ESP_RETURN_ON_FALSE(
    register_count <= config->max_registers_per_request,
    ESP_ERR_INVALID_SIZE,
    "deye-modbus",
    "register_count exceeds configured limit"
  );

  uint8_t request[DEYE_MODBUS_MAX_FRAME_SIZE] = {0};
  const size_t request_length = deye_modbus_build_read_request(
    config->modbus_address,
    register_type,
    start_address,
    register_count,
    request,
    sizeof(request)
  );
  ESP_RETURN_ON_FALSE(request_length > 0, ESP_ERR_INVALID_SIZE, "deye-modbus", "failed to build request frame");

  uint8_t response[DEYE_MODBUS_MAX_FRAME_SIZE] = {0};
  const size_t expected_response_length = deye_modbus_expected_read_response_length(register_count);
  size_t actual_response_length = 0;

  ESP_RETURN_ON_ERROR(
    deye_rs485_uart_exchange(
      transport,
      request,
      request_length,
      response,
      expected_response_length,
      sizeof(response),
      &actual_response_length
    ),
    "deye-modbus",
    "uart exchange failed"
  );

  size_t decoded_word_count = 0;
  ESP_RETURN_ON_FALSE(
    deye_modbus_parse_read_response(
      config->modbus_address,
      register_type,
      register_count,
      response,
      actual_response_length,
      out_words,
      out_word_capacity,
      &decoded_word_count
    ),
    ESP_ERR_INVALID_RESPONSE,
    "deye-modbus",
    "invalid response frame"
  );

  if (out_word_count != NULL) {
    *out_word_count = decoded_word_count;
  }

  return ESP_OK;
}

esp_err_t deye_modbus_client_write_single_register(
  const deye_rs485_uart_t *transport,
  const deye_rs485_config_t *config,
  uint16_t register_address,
  uint16_t register_value
) {
  ESP_RETURN_ON_FALSE(config != NULL, ESP_ERR_INVALID_ARG, "deye-modbus", "config is required");

  uint8_t request[DEYE_MODBUS_MAX_FRAME_SIZE] = {0};
  const size_t request_length = deye_modbus_build_write_single_request(
    config->modbus_address,
    register_address,
    register_value,
    request,
    sizeof(request)
  );
  ESP_RETURN_ON_FALSE(request_length > 0, ESP_ERR_INVALID_SIZE, "deye-modbus", "failed to build write request frame");

  uint8_t response[DEYE_MODBUS_MAX_FRAME_SIZE] = {0};
  const size_t expected_response_length = deye_modbus_expected_write_single_response_length();
  size_t actual_response_length = 0;

  ESP_RETURN_ON_ERROR(
    deye_rs485_uart_exchange(
      transport,
      request,
      request_length,
      response,
      expected_response_length,
      sizeof(response),
      &actual_response_length
    ),
    "deye-modbus",
    "uart exchange failed"
  );

  ESP_RETURN_ON_FALSE(
    deye_modbus_parse_write_single_response(
      config->modbus_address,
      register_address,
      register_value,
      response,
      actual_response_length
    ),
    ESP_ERR_INVALID_RESPONSE,
    "deye-modbus",
    "invalid write response frame"
  );

  return ESP_OK;
}
