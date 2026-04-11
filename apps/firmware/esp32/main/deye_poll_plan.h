#ifndef DEYE_POLL_PLAN_H
#define DEYE_POLL_PLAN_H

#include <stddef.h>
#include <stdint.h>

#include "deye_profile_types.h"

typedef struct {
  const deye_profile_descriptor_t *descriptor;
  uint16_t register_count;
} deye_poll_item_t;

typedef struct {
  deye_register_type_t register_type;
  uint16_t start_address;
  uint16_t register_count;
  size_t item_start_index;
  size_t item_count;
} deye_poll_batch_t;

size_t deye_poll_plan_build_metrics(
  const deye_profile_t *profile,
  deye_poll_item_t *items,
  size_t capacity
);

uint16_t deye_poll_plan_register_count(const deye_profile_descriptor_t *descriptor);
size_t deye_poll_plan_build_batches(
  const deye_poll_item_t *items,
  size_t item_count,
  uint16_t max_gap,
  deye_poll_batch_t *batches,
  size_t capacity
);

#endif
