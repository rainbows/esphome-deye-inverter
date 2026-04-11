#include <inttypes.h>
#include <stdio.h>
#include <string.h>

#include "deye_profile_runtime.h"
#include "deye_register_codec.h"

static bool deye_decode_numeric_raw(
  const deye_profile_descriptor_t *descriptor,
  const uint16_t *words,
  size_t word_count,
  float *out_value
) {
  if (descriptor == NULL || words == NULL || out_value == NULL) {
    return false;
  }

  if (word_count < deye_descriptor_word_span(descriptor)) {
    return false;
  }

  switch (descriptor->value_type) {
    case DEYE_VALUE_U_WORD:
      *out_value = ((float)words[0] * descriptor->scale) + descriptor->offset;
      return true;
    case DEYE_VALUE_S_WORD:
      *out_value = ((float)(int16_t)words[0] * descriptor->scale) + descriptor->offset;
      return true;
    case DEYE_VALUE_U_DWORD_R: {
      const uint32_t raw = ((uint32_t)words[1] << 16U) | (uint32_t)words[0];
      *out_value = ((float)raw * descriptor->scale) + descriptor->offset;
      return true;
    }
    case DEYE_VALUE_S_DWORD_R: {
      const uint32_t raw = ((uint32_t)words[1] << 16U) | (uint32_t)words[0];
      *out_value = ((float)(int32_t)raw * descriptor->scale) + descriptor->offset;
      return true;
    }
    default:
      return false;
  }
}

static const char *deye_running_status_label(uint16_t value) {
  switch (value) {
    case 0:
      return "standby";
    case 1:
      return "selfcheck";
    case 2:
      return "normal";
    case 3:
      return "alarm";
    case 4:
      return "fault";
    default:
      return "----";
  }
}

static const char *deye_device_type_label(uint16_t value) {
  switch (value) {
    case 0x0002:
    case 0x0200:
      return "String Inverter";
    case 0x0003:
    case 0x0300:
      return "Single-Phase Hybrid Inverter";
    case 0x0004:
    case 0x0400:
      return "Microinverter";
    case 0x0005:
    case 0x0500:
      return "LV 3-Phase Hybrid Inverter";
    case 0x0006:
      return "HV 3-Phase Hybrid Inverter";
    case 0x0007:
    case 0x0600:
      return "HV 3-Phase Inverter 6-15kW";
    case 0x0008:
    case 0x0601:
      return "HV 3-Phase Inverter 20-50kW";
    case 0x0000:
    default:
      return "Unknown";
  }
}

static const char *deye_alarm_label(uint32_t value) {
  if (value == 0) {
    return "OK";
  }

  if (value & (1UL << 1)) {
    return "Fan failure";
  }

  if (value & (1UL << 2)) {
    return "Grid phase failure";
  }

  if (value & (1UL << 3)) {
    return "Meter communication failure";
  }

  if (value & (1UL << 30)) {
    return "Battery loss";
  }

  if (value & (1UL << 31)) {
    return "Parallel communication quality";
  }

  return "Error";
}

static const char *deye_fault_label(uint64_t value) {
  if (value == 0) {
    return "OK";
  }

  if (value & (1ULL << 6)) {
    return "DC/DC Soft Start failure";
  }

  if (value & (1ULL << 9)) {
    return "Auxiliary power supply failure";
  }

  if (value & (1ULL << 12)) {
    return "Working mode changed";
  }

  if (value & (1ULL << 17)) {
    return "AC Over-current failure";
  }

  if (value & (1ULL << 18)) {
    return "Tz_Integ_Fault failure";
  }

  if (value & (1ULL << 19)) {
    return "DC Over-current failure";
  }

  if (value & (1ULL << 22)) {
    return "AC current leakage failure";
  }

  if (value & (1ULL << 63)) {
    return "Temperature is too high";
  }

  return "Error";
}

static bool deye_decode_string_sample(
  const deye_profile_descriptor_t *descriptor,
  const uint16_t *words,
  size_t word_count,
  deye_metric_sample_t *sample,
  char *string_buffer,
  size_t string_buffer_size
) {
  if (descriptor == NULL || words == NULL || sample == NULL || string_buffer == NULL || string_buffer_size == 0) {
    return false;
  }

  if (word_count < deye_descriptor_word_span(descriptor)) {
    return false;
  }

  string_buffer[0] = '\0';

  if (strcmp(descriptor->key, "device.running_status") == 0) {
    snprintf(string_buffer, string_buffer_size, "%s", deye_running_status_label(words[0]));
  } else if (strcmp(descriptor->key, "device.type") == 0 || strcmp(descriptor->key, "device.model") == 0) {
    snprintf(string_buffer, string_buffer_size, "%s", deye_device_type_label(words[0]));
  } else if (strcmp(descriptor->key, "device.serial_number") == 0) {
    size_t cursor = 0;

    for (size_t index = 0; index < word_count; ++index) {
      const char high = (char)((words[index] >> 8) & 0xFF);
      const char low = (char)(words[index] & 0xFF);

      if (high != 0 && cursor + 1 < string_buffer_size) {
        string_buffer[cursor++] = high;
      }

      if (low != 0 && cursor + 1 < string_buffer_size) {
        string_buffer[cursor++] = low;
      }
    }

    string_buffer[cursor] = '\0';

    if (cursor == 0) {
      snprintf(string_buffer, string_buffer_size, "N/A");
    }
  } else if (strcmp(descriptor->key, "device.alarm") == 0) {
    uint32_t value = 0;

    if (word_count >= 2) {
      value = ((uint32_t)words[1] << 16U) | (uint32_t)words[0];
    } else {
      value = (uint32_t)words[0];
    }

    snprintf(string_buffer, string_buffer_size, "%s", deye_alarm_label(value));
  } else if (strcmp(descriptor->key, "device.fault") == 0) {
    uint64_t value = 0;

    for (size_t index = 0; index < word_count && index < 4; ++index) {
      value |= ((uint64_t)words[index]) << (16U * index);
    }

    snprintf(string_buffer, string_buffer_size, "%s", deye_fault_label(value));
  } else {
    size_t cursor = 0;

    for (size_t index = 0; index < word_count; ++index) {
      const int written = snprintf(
        string_buffer + cursor,
        string_buffer_size - cursor,
        index == 0 ? "0x%04" PRIX16 : " 0x%04" PRIX16,
        words[index]
      );

      if (written < 0 || (size_t)written >= (string_buffer_size - cursor)) {
        break;
      }

      cursor += (size_t)written;
    }
  }

  sample->descriptor = descriptor;
  sample->kind = DEYE_SAMPLE_STRING;
  sample->value.string_value = string_buffer;
  return true;
}

bool deye_descriptor_decode_sample(
  const deye_profile_descriptor_t *descriptor,
  const uint16_t *words,
  size_t word_count,
  deye_metric_sample_t *sample,
  char *string_buffer,
  size_t string_buffer_size
) {
  if (descriptor == NULL || words == NULL || sample == NULL) {
    return false;
  }

  memset(sample, 0, sizeof(*sample));
  sample->descriptor = descriptor;

  if (descriptor->value_type == DEYE_VALUE_STR) {
    return deye_decode_string_sample(descriptor, words, word_count, sample, string_buffer, string_buffer_size);
  }

  if (descriptor->value_type == DEYE_VALUE_BITMASK) {
    if (word_count < deye_descriptor_word_span(descriptor)) {
      return false;
    }

    sample->kind = DEYE_SAMPLE_BOOL;
    sample->value.bool_value = descriptor->bitmask == 0 ? words[0] != 0 : (words[0] & descriptor->bitmask) != 0;
    return true;
  }

  float decoded_value = 0;
  if (!deye_decode_numeric_raw(descriptor, words, word_count, &decoded_value)) {
    return false;
  }

  sample->kind = DEYE_SAMPLE_NUMBER;
  sample->value.number_value = decoded_value;
  return true;
}
