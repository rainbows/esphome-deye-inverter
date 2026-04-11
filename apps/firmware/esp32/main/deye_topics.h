#ifndef DEYE_TOPICS_H
#define DEYE_TOPICS_H

#include <stddef.h>

typedef struct {
  const char *tenant_id;
  const char *site_id;
  const char *device_id;
} deye_topic_scope_t;

int deye_topic_build(
  char *buffer,
  size_t buffer_size,
  const deye_topic_scope_t *scope,
  const char *channel,
  const char *message_type
);

#endif
