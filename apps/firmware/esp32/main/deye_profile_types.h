#ifndef DEYE_PROFILE_TYPES_H
#define DEYE_PROFILE_TYPES_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef enum {
  DEYE_ROLE_METRIC = 0,
  DEYE_ROLE_CONTROL = 1
} deye_descriptor_role_t;

typedef enum {
  DEYE_CONTROL_NONE = 0,
  DEYE_CONTROL_SWITCH = 1,
  DEYE_CONTROL_SELECT = 2,
  DEYE_CONTROL_NUMBER = 3
} deye_control_kind_t;

typedef enum {
  DEYE_REGISTER_HOLDING = 0,
  DEYE_REGISTER_INPUT = 1
} deye_register_type_t;

typedef enum {
  DEYE_VALUE_U_WORD = 0,
  DEYE_VALUE_S_WORD = 1,
  DEYE_VALUE_U_DWORD_R = 2,
  DEYE_VALUE_S_DWORD_R = 3,
  DEYE_VALUE_BITMASK = 4,
  DEYE_VALUE_STR = 5,
  DEYE_VALUE_UNKNOWN = 255
} deye_value_type_t;

typedef enum {
  DEYE_OPTION_INT = 0,
  DEYE_OPTION_STRING = 1
} deye_option_value_kind_t;

typedef struct {
  const char *label;
  deye_option_value_kind_t kind;
  union {
    int32_t int_value;
    const char *string_value;
  } value;
} deye_enum_option_t;

typedef struct {
  const char *key;
  const char *label;
  const char *group;
  deye_descriptor_role_t role;
  deye_control_kind_t control_kind;
  deye_register_type_t register_type;
  deye_value_type_t value_type;
  uint16_t address;
  uint16_t response_words;
  float scale;
  float offset;
  uint16_t bitmask;
  bool writable;
  float min_value;
  float max_value;
  float step;
  const deye_enum_option_t *options;
  size_t option_count;
} deye_profile_descriptor_t;

typedef struct {
  const char *profile_key;
  const deye_profile_descriptor_t *descriptors;
  size_t descriptor_count;
} deye_profile_t;

#endif
