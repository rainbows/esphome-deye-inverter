#ifndef DEYE_PROFILE_RUNTIME_H
#define DEYE_PROFILE_RUNTIME_H

#include "deye_profile_types.h"

size_t deye_profile_count_by_role(const deye_profile_t *profile, deye_descriptor_role_t role);
const deye_profile_descriptor_t *deye_profile_find_descriptor(const deye_profile_t *profile, const char *key);
const deye_profile_descriptor_t *deye_profile_descriptor_at(const deye_profile_t *profile, size_t index);
const char *deye_value_type_name(deye_value_type_t value_type);
uint16_t deye_descriptor_word_span(const deye_profile_descriptor_t *descriptor);

#endif
