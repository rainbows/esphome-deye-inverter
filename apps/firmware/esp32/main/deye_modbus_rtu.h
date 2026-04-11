#ifndef DEYE_MODBUS_RTU_H
#define DEYE_MODBUS_RTU_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "deye_profile_types.h"

#define DEYE_MODBUS_MAX_FRAME_SIZE 256

uint8_t deye_modbus_function_code_for_register(deye_register_type_t register_type);
uint16_t deye_modbus_crc16(const uint8_t *data, size_t length);
size_t deye_modbus_expected_read_response_length(uint16_t register_count);
size_t deye_modbus_expected_write_single_response_length(void);
size_t deye_modbus_build_read_request(
  uint8_t slave_address,
  deye_register_type_t register_type,
  uint16_t start_address,
  uint16_t register_count,
  uint8_t *frame,
  size_t frame_capacity
);
size_t deye_modbus_build_write_single_request(
  uint8_t slave_address,
  uint16_t register_address,
  uint16_t register_value,
  uint8_t *frame,
  size_t frame_capacity
);
bool deye_modbus_parse_read_response(
  uint8_t expected_slave_address,
  deye_register_type_t register_type,
  uint16_t expected_register_count,
  const uint8_t *frame,
  size_t frame_length,
  uint16_t *out_words,
  size_t out_word_capacity,
  size_t *out_word_count
);
bool deye_modbus_parse_write_single_response(
  uint8_t expected_slave_address,
  uint16_t expected_register_address,
  uint16_t expected_register_value,
  const uint8_t *frame,
  size_t frame_length
);

#endif
