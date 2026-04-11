#include <stdbool.h>

#include "deye_poll_plan.h"
#include "deye_profile_runtime.h"

static bool deye_poll_item_precedes(const deye_poll_item_t *left, const deye_poll_item_t *right) {
  if (left->descriptor->register_type != right->descriptor->register_type) {
    return left->descriptor->register_type < right->descriptor->register_type;
  }

  return left->descriptor->address < right->descriptor->address;
}

static void deye_poll_items_sort(deye_poll_item_t *items, size_t count) {
  for (size_t index = 1; index < count; ++index) {
    deye_poll_item_t current = items[index];
    size_t cursor = index;

    while (cursor > 0 && deye_poll_item_precedes(&current, &items[cursor - 1])) {
      items[cursor] = items[cursor - 1];
      cursor -= 1;
    }

    items[cursor] = current;
  }
}

uint16_t deye_poll_plan_register_count(const deye_profile_descriptor_t *descriptor) {
  return deye_descriptor_word_span(descriptor);
}

size_t deye_poll_plan_build_metrics(
  const deye_profile_t *profile,
  deye_poll_item_t *items,
  size_t capacity
) {
  size_t count = 0;

  if (profile == NULL || items == NULL || capacity == 0) {
    return 0;
  }

  for (size_t index = 0; index < profile->descriptor_count; ++index) {
    const deye_profile_descriptor_t *descriptor = &profile->descriptors[index];

    if (descriptor->role != DEYE_ROLE_METRIC) {
      continue;
    }

    if (count >= capacity) {
      break;
    }

    items[count].descriptor = descriptor;
    items[count].register_count = deye_poll_plan_register_count(descriptor);
    count += 1;
  }

  deye_poll_items_sort(items, count);
  return count;
}

size_t deye_poll_plan_build_batches(
  const deye_poll_item_t *items,
  size_t item_count,
  uint16_t max_gap,
  deye_poll_batch_t *batches,
  size_t capacity
) {
  if (items == NULL || batches == NULL || capacity == 0 || item_count == 0) {
    return 0;
  }

  size_t batch_count = 0;
  size_t batch_start_index = 0;
  uint16_t batch_start_address = items[0].descriptor->address;
  uint16_t batch_end_address = batch_start_address + items[0].register_count;
  deye_register_type_t batch_register_type = items[0].descriptor->register_type;

  for (size_t index = 1; index <= item_count; ++index) {
    bool should_flush = index == item_count;

    if (!should_flush) {
      const deye_poll_item_t *item = &items[index];
      uint16_t next_start = item->descriptor->address;
      uint16_t next_end = next_start + item->register_count;
      bool same_register_type = item->descriptor->register_type == batch_register_type;
      bool within_gap = next_start <= (uint16_t)(batch_end_address + max_gap);

      if (same_register_type && within_gap) {
        if (next_end > batch_end_address) {
          batch_end_address = next_end;
        }
        continue;
      }

      should_flush = true;
    }

    if (batch_count >= capacity) {
      break;
    }

    batches[batch_count].register_type = batch_register_type;
    batches[batch_count].start_address = batch_start_address;
    batches[batch_count].register_count = batch_end_address - batch_start_address;
    batches[batch_count].item_start_index = batch_start_index;
    batches[batch_count].item_count = index - batch_start_index;
    batch_count += 1;

    if (index < item_count) {
      batch_start_index = index;
      batch_start_address = items[index].descriptor->address;
      batch_end_address = batch_start_address + items[index].register_count;
      batch_register_type = items[index].descriptor->register_type;
    }
  }

  return batch_count;
}
