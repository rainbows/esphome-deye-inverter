#ifndef DEYE_REGISTER_CODEC_H
#define DEYE_REGISTER_CODEC_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "deye_profile_types.h"
#include "deye_telemetry_payload.h"

bool deye_descriptor_decode_sample(
  const deye_profile_descriptor_t *descriptor,
  const uint16_t *words,
  size_t word_count,
  deye_metric_sample_t *sample,
  char *string_buffer,
  size_t string_buffer_size
);

#endif
