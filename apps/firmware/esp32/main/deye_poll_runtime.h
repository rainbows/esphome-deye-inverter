#ifndef DEYE_POLL_RUNTIME_H
#define DEYE_POLL_RUNTIME_H

#include <stddef.h>
#include <stdint.h>

#include "deye_poll_plan.h"
#include "deye_telemetry_payload.h"

#define DEYE_STRING_SAMPLE_BUFFER_SIZE 64

typedef struct {
  deye_metric_sample_t sample;
  char string_buffer[DEYE_STRING_SAMPLE_BUFFER_SIZE];
} deye_decoded_sample_t;

size_t deye_poll_runtime_decode_batch(
  const deye_poll_item_t *items,
  const deye_poll_batch_t *batch,
  const uint16_t *batch_words,
  size_t batch_word_count,
  deye_decoded_sample_t *out_samples,
  size_t out_sample_capacity
);

#endif
