#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "cJSON.h"
#include "esp_http_client.h"
#include "esp_https_ota.h"
#include "esp_timer.h"

#include "deye_ota_client.h"

static deye_ota_status_t STATUS = {0};

static void copy_string(char *target, size_t capacity, const char *value) {
  if (target == NULL || capacity == 0) {
    return;
  }

  if (value == NULL) {
    target[0] = '\0';
    return;
  }

  strncpy(target, value, capacity - 1);
  target[capacity - 1] = '\0';
}

static void update_timestamp_now(char *target, size_t capacity) {
  const int64_t micros = esp_timer_get_time();
  snprintf(target, capacity, "%" PRId64, micros / 1000);
}

static esp_err_t http_fetch_json(const char *url, char *buffer, size_t capacity, int *out_status_code) {
  if (url == NULL || buffer == NULL || capacity == 0) {
    return ESP_ERR_INVALID_ARG;
  }

  buffer[0] = '\0';

  esp_http_client_config_t config = {
    .url = url,
    .method = HTTP_METHOD_GET,
    .timeout_ms = 4000,
  };

  esp_http_client_handle_t client = esp_http_client_init(&config);
  if (client == NULL) {
    return ESP_FAIL;
  }

  esp_err_t error = esp_http_client_open(client, 0);
  if (error != ESP_OK) {
    esp_http_client_cleanup(client);
    return error;
  }

  const int status_code = esp_http_client_fetch_headers(client);
  if (out_status_code != NULL) {
    *out_status_code = esp_http_client_get_status_code(client);
  } else {
    (void)status_code;
  }

  const int read = esp_http_client_read_response(client, buffer, capacity - 1);
  if (read < 0) {
    esp_http_client_close(client);
    esp_http_client_cleanup(client);
    return ESP_FAIL;
  }

  buffer[read] = '\0';
  esp_http_client_close(client);
  esp_http_client_cleanup(client);
  return ESP_OK;
}

static esp_err_t http_post_json(const char *url, const char *payload) {
  if (url == NULL || payload == NULL) {
    return ESP_ERR_INVALID_ARG;
  }

  esp_http_client_config_t config = {
    .url = url,
    .method = HTTP_METHOD_POST,
    .timeout_ms = 4000,
  };

  esp_http_client_handle_t client = esp_http_client_init(&config);
  if (client == NULL) {
    return ESP_FAIL;
  }

  esp_http_client_set_header(client, "Content-Type", "application/json");
  esp_http_client_set_post_field(client, payload, (int)strlen(payload));

  const esp_err_t error = esp_http_client_perform(client);
  esp_http_client_cleanup(client);
  return error;
}

static esp_err_t post_status_json(
  const char *url,
  const char *deployment_id,
  const char *status,
  const char *message,
  const char *current_version
) {
  cJSON *root = cJSON_CreateObject();
  cJSON_AddStringToObject(root, "deploymentId", deployment_id != NULL ? deployment_id : "");
  cJSON_AddStringToObject(root, "status", status != NULL ? status : "");
  cJSON_AddStringToObject(root, "message", message != NULL ? message : "");
  cJSON_AddStringToObject(root, "currentVersion", current_version != NULL ? current_version : "");

  char *payload = cJSON_PrintUnformatted(root);
  cJSON_Delete(root);
  if (payload == NULL) {
    return ESP_ERR_NO_MEM;
  }

  const esp_err_t error = http_post_json(url, payload);
  free(payload);
  return error;
}

static void reset_pending_assignment(void) {
  STATUS.update_available = false;
  STATUS.mandatory = false;
  STATUS.deployment_id[0] = '\0';
  STATUS.release_id[0] = '\0';
  STATUS.target_version[0] = '\0';
  STATUS.artifact_url[0] = '\0';
}

static void populate_from_json(cJSON *root) {
  const cJSON *deployment = cJSON_GetObjectItemCaseSensitive(root, "deployment");
  const cJSON *release = cJSON_GetObjectItemCaseSensitive(root, "release");

  if (!cJSON_IsObject(deployment) || !cJSON_IsObject(release)) {
    reset_pending_assignment();
    return;
  }

  const cJSON *deploymentId = cJSON_GetObjectItemCaseSensitive(deployment, "deploymentId");
  const cJSON *releaseId = cJSON_GetObjectItemCaseSensitive(release, "releaseId");
  const cJSON *version = cJSON_GetObjectItemCaseSensitive(release, "version");
  const cJSON *artifactUrl = cJSON_GetObjectItemCaseSensitive(release, "artifactUrl");
  const cJSON *mandatory = cJSON_GetObjectItemCaseSensitive(release, "mandatory");

  copy_string(STATUS.deployment_id, sizeof(STATUS.deployment_id), cJSON_GetStringValue(deploymentId));
  copy_string(STATUS.release_id, sizeof(STATUS.release_id), cJSON_GetStringValue(releaseId));
  copy_string(STATUS.target_version, sizeof(STATUS.target_version), cJSON_GetStringValue(version));
  copy_string(STATUS.artifact_url, sizeof(STATUS.artifact_url), cJSON_GetStringValue(artifactUrl));
  STATUS.mandatory = cJSON_IsBool(mandatory) ? cJSON_IsTrue(mandatory) : false;
  STATUS.update_available = STATUS.deployment_id[0] != '\0' && STATUS.artifact_url[0] != '\0';
}

esp_err_t deye_ota_client_init(void) {
  memset(&STATUS, 0, sizeof(STATUS));
  copy_string(STATUS.status, sizeof(STATUS.status), "idle");
  return ESP_OK;
}

const deye_ota_status_t *deye_ota_client_status(void) {
  return &STATUS;
}

esp_err_t deye_ota_client_check_assignment(
  const deye_agent_config_t *config,
  const deye_device_settings_t *settings,
  const char *current_version
) {
  (void)current_version;

  if (config == NULL || settings == NULL) {
    return ESP_ERR_INVALID_ARG;
  }

  STATUS.configured = settings->ota_base_url[0] != '\0';
  update_timestamp_now(STATUS.last_checked_at, sizeof(STATUS.last_checked_at));

  if (!STATUS.configured) {
    copy_string(STATUS.last_error, sizeof(STATUS.last_error), "OTA base URL not configured");
    copy_string(STATUS.status, sizeof(STATUS.status), "not_configured");
    reset_pending_assignment();
    return ESP_ERR_INVALID_STATE;
  }

  char url[384] = {0};
  snprintf(
    url,
    sizeof(url),
    "%s/v1/devices/%s/ota/assignment",
    settings->ota_base_url,
    config->scope.device_id
  );

  char body[1024] = {0};
  int status_code = 0;
  esp_err_t error = http_fetch_json(url, body, sizeof(body), &status_code);
  if (error != ESP_OK) {
    copy_string(STATUS.last_error, sizeof(STATUS.last_error), "Failed to query OTA assignment");
    copy_string(STATUS.status, sizeof(STATUS.status), "check_failed");
    return error;
  }

  if (status_code == 204) {
    copy_string(STATUS.status, sizeof(STATUS.status), "up_to_date");
    STATUS.last_error[0] = '\0';
    reset_pending_assignment();
    return ESP_OK;
  }

  cJSON *root = cJSON_Parse(body);
  if (root == NULL) {
    copy_string(STATUS.last_error, sizeof(STATUS.last_error), "Invalid OTA assignment JSON");
    copy_string(STATUS.status, sizeof(STATUS.status), "check_failed");
    return ESP_ERR_INVALID_RESPONSE;
  }

  populate_from_json(root);
  cJSON_Delete(root);

  if (STATUS.update_available) {
    copy_string(STATUS.status, sizeof(STATUS.status), "update_available");
    STATUS.last_error[0] = '\0';
  } else {
    copy_string(STATUS.status, sizeof(STATUS.status), "up_to_date");
  }

  return ESP_OK;
}

esp_err_t deye_ota_client_report_status(
  const deye_agent_config_t *config,
  const deye_device_settings_t *settings,
  const char *status,
  const char *message,
  const char *current_version
) {
  if (config == NULL || settings == NULL || status == NULL || settings->ota_base_url[0] == '\0') {
    return ESP_ERR_INVALID_ARG;
  }

  char url[384] = {0};
  snprintf(
    url,
    sizeof(url),
    "%s/v1/devices/%s/ota/report",
    settings->ota_base_url,
    config->scope.device_id
  );

  return post_status_json(url, STATUS.deployment_id, status, message, current_version);
}

esp_err_t deye_ota_client_apply_pending_release(
  const deye_agent_config_t *config,
  const deye_device_settings_t *settings,
  const char *current_version
) {
  if (config == NULL || settings == NULL) {
    return ESP_ERR_INVALID_ARG;
  }

  if (!STATUS.update_available || STATUS.artifact_url[0] == '\0') {
    return ESP_ERR_INVALID_STATE;
  }

  STATUS.update_in_progress = true;
  copy_string(STATUS.status, sizeof(STATUS.status), "installing");
  STATUS.last_error[0] = '\0';
  (void)deye_ota_client_report_status(config, settings, "installing", "Starting OTA update", current_version);

  if (strncmp(STATUS.artifact_url, "https://", 8) != 0) {
    copy_string(STATUS.last_error, sizeof(STATUS.last_error), "Only HTTPS OTA URLs are supported");
    copy_string(STATUS.status, sizeof(STATUS.status), "failed");
    STATUS.update_in_progress = false;
    (void)deye_ota_client_report_status(config, settings, "failed", STATUS.last_error, current_version);
    return ESP_ERR_NOT_SUPPORTED;
  }

  esp_http_client_config_t http_config = {
    .url = STATUS.artifact_url,
    .timeout_ms = 8000,
  };
  esp_https_ota_config_t ota_config = {
    .http_config = &http_config,
  };

  const esp_err_t error = esp_https_ota(&ota_config);
  if (error != ESP_OK) {
    copy_string(STATUS.last_error, sizeof(STATUS.last_error), "esp_https_ota failed");
    copy_string(STATUS.status, sizeof(STATUS.status), "failed");
    STATUS.update_in_progress = false;
    (void)deye_ota_client_report_status(config, settings, "failed", STATUS.last_error, current_version);
    return error;
  }

  copy_string(STATUS.status, sizeof(STATUS.status), "rebooting");
  STATUS.update_in_progress = false;
  (void)deye_ota_client_report_status(config, settings, "succeeded", "OTA complete, rebooting", STATUS.target_version);
  return ESP_OK;
}
