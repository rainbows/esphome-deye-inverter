#include <string.h>

#include "deye_profile_runtime.h"

size_t deye_profile_count_by_role(const deye_profile_t *profile, deye_descriptor_role_t role) {
  size_t count = 0;

  if (profile == NULL) {
    return 0;
  }

  for (size_t index = 0; index < profile->descriptor_count; ++index) {
    if (profile->descriptors[index].role == role) {
      count += 1;
    }
  }

  return count;
}

const deye_profile_descriptor_t *deye_profile_find_descriptor(const deye_profile_t *profile, const char *key) {
  if (profile == NULL || key == NULL) {
    return NULL;
  }

  for (size_t index = 0; index < profile->descriptor_count; ++index) {
    if (strcmp(profile->descriptors[index].key, key) == 0) {
      return &profile->descriptors[index];
    }
  }

  return NULL;
}

const deye_profile_descriptor_t *deye_profile_descriptor_at(const deye_profile_t *profile, size_t index) {
  if (profile == NULL || index >= profile->descriptor_count) {
    return NULL;
  }

  return &profile->descriptors[index];
}

const char *deye_value_type_name(deye_value_type_t value_type) {
  switch (value_type) {
    case DEYE_VALUE_U_WORD:
      return "U_WORD";
    case DEYE_VALUE_S_WORD:
      return "S_WORD";
    case DEYE_VALUE_U_DWORD_R:
      return "U_DWORD_R";
    case DEYE_VALUE_S_DWORD_R:
      return "S_DWORD_R";
    case DEYE_VALUE_BITMASK:
      return "BITMASK";
    case DEYE_VALUE_STR:
      return "STR";
    default:
      return "UNKNOWN";
  }
}

uint16_t deye_descriptor_word_span(const deye_profile_descriptor_t *descriptor) {
  if (descriptor == NULL) {
    return 0;
  }

  if (descriptor->response_words > 0) {
    return descriptor->response_words;
  }

  switch (descriptor->value_type) {
    case DEYE_VALUE_U_DWORD_R:
    case DEYE_VALUE_S_DWORD_R:
      return 2;
    default:
      return 1;
  }
}
