#include <string.h>

#include "deye_poll_runtime.h"
#include "deye_register_codec.h"

size_t deye_poll_runtime_decode_batch(
  const deye_poll_item_t *items,
  const deye_poll_batch_t *batch,
  const uint16_t *batch_words,
  size_t batch_word_count,
  deye_decoded_sample_t *out_samples,
  size_t out_sample_capacity
) {
  if (
    items == NULL ||
    batch == NULL ||
    batch_words == NULL ||
    out_samples == NULL ||
    out_sample_capacity == 0 ||
    batch->item_count == 0
  ) {
    return 0;
  }

  size_t sample_count = 0;

  for (size_t index = 0; index < batch->item_count && sample_count < out_sample_capacity; ++index) {
    const deye_poll_item_t *item = &items[batch->item_start_index + index];
    const uint16_t descriptor_offset = item->descriptor->address - batch->start_address;
    const uint16_t descriptor_words = item->register_count;

    if (((size_t)descriptor_offset + descriptor_words) > batch_word_count) {
      continue;
    }

    memset(&out_samples[sample_count], 0, sizeof(out_samples[sample_count]));
    if (!deye_descriptor_decode_sample(
          item->descriptor,
          batch_words + descriptor_offset,
          descriptor_words,
          &out_samples[sample_count].sample,
          out_samples[sample_count].string_buffer,
          sizeof(out_samples[sample_count].string_buffer)
        )) {
      continue;
    }

    sample_count += 1;
  }

  return sample_count;
}
