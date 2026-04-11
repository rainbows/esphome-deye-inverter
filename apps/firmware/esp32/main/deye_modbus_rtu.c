#include "deye_modbus_rtu.h"

uint8_t deye_modbus_function_code_for_register(deye_register_type_t register_type) {
  return register_type == DEYE_REGISTER_INPUT ? 0x04 : 0x03;
}

uint16_t deye_modbus_crc16(const uint8_t *data, size_t length) {
  uint16_t crc = 0xFFFF;

  if (data == NULL) {
    return crc;
  }

  for (size_t index = 0; index < length; ++index) {
    crc ^= data[index];

    for (uint8_t bit = 0; bit < 8; ++bit) {
      if ((crc & 0x0001U) != 0) {
        crc = (uint16_t)((crc >> 1U) ^ 0xA001U);
      } else {
        crc >>= 1U;
      }
    }
  }

  return crc;
}

size_t deye_modbus_expected_read_response_length(uint16_t register_count) {
  return (size_t)(5U + (register_count * 2U));
}

size_t deye_modbus_expected_write_single_response_length(void) {
  return 8;
}

size_t deye_modbus_build_read_request(
  uint8_t slave_address,
  deye_register_type_t register_type,
  uint16_t start_address,
  uint16_t register_count,
  uint8_t *frame,
  size_t frame_capacity
) {
  if (frame == NULL || frame_capacity < 8 || register_count == 0) {
    return 0;
  }

  frame[0] = slave_address;
  frame[1] = deye_modbus_function_code_for_register(register_type);
  frame[2] = (uint8_t)(start_address >> 8U);
  frame[3] = (uint8_t)(start_address & 0xFFU);
  frame[4] = (uint8_t)(register_count >> 8U);
  frame[5] = (uint8_t)(register_count & 0xFFU);

  const uint16_t crc = deye_modbus_crc16(frame, 6);
  frame[6] = (uint8_t)(crc & 0xFFU);
  frame[7] = (uint8_t)(crc >> 8U);
  return 8;
}

size_t deye_modbus_build_write_single_request(
  uint8_t slave_address,
  uint16_t register_address,
  uint16_t register_value,
  uint8_t *frame,
  size_t frame_capacity
) {
  if (frame == NULL || frame_capacity < 8) {
    return 0;
  }

  frame[0] = slave_address;
  frame[1] = 0x06;
  frame[2] = (uint8_t)(register_address >> 8U);
  frame[3] = (uint8_t)(register_address & 0xFFU);
  frame[4] = (uint8_t)(register_value >> 8U);
  frame[5] = (uint8_t)(register_value & 0xFFU);

  const uint16_t crc = deye_modbus_crc16(frame, 6);
  frame[6] = (uint8_t)(crc & 0xFFU);
  frame[7] = (uint8_t)(crc >> 8U);
  return 8;
}

bool deye_modbus_parse_read_response(
  uint8_t expected_slave_address,
  deye_register_type_t register_type,
  uint16_t expected_register_count,
  const uint8_t *frame,
  size_t frame_length,
  uint16_t *out_words,
  size_t out_word_capacity,
  size_t *out_word_count
) {
  if (
    frame == NULL ||
    out_words == NULL ||
    out_word_count == NULL ||
    expected_register_count == 0 ||
    out_word_capacity < expected_register_count
  ) {
    return false;
  }

  const size_t expected_length = deye_modbus_expected_read_response_length(expected_register_count);
  if (frame_length != expected_length) {
    return false;
  }

  if (frame[0] != expected_slave_address) {
    return false;
  }

  const uint8_t expected_function = deye_modbus_function_code_for_register(register_type);
  if (frame[1] != expected_function) {
    return false;
  }

  if (frame[2] != (uint8_t)(expected_register_count * 2U)) {
    return false;
  }

  const uint16_t expected_crc = deye_modbus_crc16(frame, frame_length - 2);
  const uint16_t actual_crc = (uint16_t)frame[frame_length - 2] | ((uint16_t)frame[frame_length - 1] << 8U);
  if (expected_crc != actual_crc) {
    return false;
  }

  for (uint16_t index = 0; index < expected_register_count; ++index) {
    const size_t offset = 3U + ((size_t)index * 2U);
    out_words[index] = (uint16_t)(((uint16_t)frame[offset] << 8U) | (uint16_t)frame[offset + 1]);
  }

  *out_word_count = expected_register_count;
  return true;
}

bool deye_modbus_parse_write_single_response(
  uint8_t expected_slave_address,
  uint16_t expected_register_address,
  uint16_t expected_register_value,
  const uint8_t *frame,
  size_t frame_length
) {
  if (frame == NULL || frame_length != deye_modbus_expected_write_single_response_length()) {
    return false;
  }

  if (frame[0] != expected_slave_address || frame[1] != 0x06) {
    return false;
  }

  const uint16_t actual_address = ((uint16_t)frame[2] << 8U) | (uint16_t)frame[3];
  const uint16_t actual_value = ((uint16_t)frame[4] << 8U) | (uint16_t)frame[5];
  if (actual_address != expected_register_address || actual_value != expected_register_value) {
    return false;
  }

  const uint16_t expected_crc = deye_modbus_crc16(frame, frame_length - 2);
  const uint16_t actual_crc = (uint16_t)frame[frame_length - 2] | ((uint16_t)frame[frame_length - 1] << 8U);
  return expected_crc == actual_crc;
}
