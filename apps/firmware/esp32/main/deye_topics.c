#include <stdio.h>

#include "deye_topics.h"

int deye_topic_build(
  char *buffer,
  size_t buffer_size,
  const deye_topic_scope_t *scope,
  const char *channel,
  const char *message_type
) {
  if (buffer == NULL || scope == NULL || channel == NULL || message_type == NULL) {
    return -1;
  }

  return snprintf(
    buffer,
    buffer_size,
    "pv/v1/%s/%s/%s/%s/%s",
    scope->tenant_id,
    scope->site_id,
    scope->device_id,
    channel,
    message_type
  );
}
