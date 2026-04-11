#include <stdlib.h>

#include "cJSON.h"

#include "deye_telemetry_payload.h"

static void add_sample_value(cJSON *object, const deye_metric_sample_t *sample) {
  if (object == NULL || sample == NULL || sample->descriptor == NULL || sample->descriptor->key == NULL) {
    return;
  }

  switch (sample->kind) {
    case DEYE_SAMPLE_NUMBER:
      cJSON_AddNumberToObject(object, sample->descriptor->key, sample->value.number_value);
      break;
    case DEYE_SAMPLE_BOOL:
      cJSON_AddBoolToObject(object, sample->descriptor->key, sample->value.bool_value);
      break;
    case DEYE_SAMPLE_STRING:
      cJSON_AddStringToObject(object, sample->descriptor->key, sample->value.string_value);
      break;
    default:
      break;
  }
}

char *deye_telemetry_build_raw_json(
  const char *profile_key,
  const char *message_id,
  const char *sent_at,
  uint32_t sample_window_ms,
  uint32_t seq,
  const deye_metric_sample_t *samples,
  size_t sample_count
) {
  cJSON *root = cJSON_CreateObject();
  cJSON *metrics = cJSON_AddObjectToObject(root, "metrics");

  if (message_id != NULL) {
    cJSON_AddStringToObject(root, "message_id", message_id);
  }

  if (sent_at != NULL) {
    cJSON_AddStringToObject(root, "sent_at", sent_at);
  }

  if (profile_key != NULL) {
    cJSON_AddStringToObject(root, "profile_key", profile_key);
  }

  cJSON_AddNumberToObject(root, "sample_window_ms", sample_window_ms);
  cJSON_AddNumberToObject(root, "seq", seq);

  for (size_t index = 0; index < sample_count; ++index) {
    const deye_metric_sample_t *sample = &samples[index];

    if (sample->descriptor == NULL || sample->descriptor->key == NULL) {
      continue;
    }

    add_sample_value(metrics, sample);
  }

  char *payload = cJSON_PrintUnformatted(root);
  cJSON_Delete(root);
  return payload;
}

char *deye_telemetry_build_state_json(
  const char *profile_key,
  const char *updated_at,
  const deye_metric_sample_t *samples,
  size_t sample_count
) {
  cJSON *root = cJSON_CreateObject();
  cJSON *state = cJSON_AddObjectToObject(root, "state");

  if (updated_at != NULL) {
    cJSON_AddStringToObject(root, "updated_at", updated_at);
  }

  if (profile_key != NULL) {
    cJSON_AddStringToObject(root, "profile_key", profile_key);
  }

  for (size_t index = 0; index < sample_count; ++index) {
    const deye_metric_sample_t *sample = &samples[index];
    if (sample->descriptor == NULL || sample->descriptor->key == NULL) {
      continue;
    }

    cJSON *entry = cJSON_AddObjectToObject(state, sample->descriptor->key);
    cJSON_AddStringToObject(entry, "quality", "good");

    switch (sample->kind) {
      case DEYE_SAMPLE_NUMBER:
        cJSON_AddNumberToObject(entry, "value", sample->value.number_value);
        break;
      case DEYE_SAMPLE_BOOL:
        cJSON_AddBoolToObject(entry, "value", sample->value.bool_value);
        break;
      case DEYE_SAMPLE_STRING:
        cJSON_AddStringToObject(entry, "value", sample->value.string_value);
        break;
      default:
        break;
    }
  }

  char *payload = cJSON_PrintUnformatted(root);
  cJSON_Delete(root);
  return payload;
}

char *deye_telemetry_build_status_json(
  const char *status,
  const char *reported_at,
  const char *profile_key,
  const char *network,
  const char *boot_reason
) {
  cJSON *root = cJSON_CreateObject();
  cJSON *details = cJSON_AddObjectToObject(root, "details");

  cJSON_AddStringToObject(root, "status", status != NULL ? status : "online");
  if (reported_at != NULL) {
    cJSON_AddStringToObject(root, "reported_at", reported_at);
  }

  cJSON_AddStringToObject(details, "boot_reason", boot_reason != NULL ? boot_reason : "runtime");
  cJSON_AddStringToObject(details, "network", network != NULL ? network : "wifi");
  if (profile_key != NULL) {
    cJSON_AddStringToObject(details, "profile_key", profile_key);
  }

  char *payload = cJSON_PrintUnformatted(root);
  cJSON_Delete(root);
  return payload;
}
