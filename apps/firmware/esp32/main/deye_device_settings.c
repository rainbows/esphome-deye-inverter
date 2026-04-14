#include <string.h>

#include "nvs.h"

#include "deye_device_settings.h"

#define DEYE_SETTINGS_NAMESPACE "deye_cfg"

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

void deye_device_settings_defaults(deye_device_settings_t *settings) {
  if (settings == NULL) {
    return;
  }

  memset(settings, 0, sizeof(*settings));
  settings->ota_auto_apply = true;
  copy_string(settings->ota_channel, sizeof(settings->ota_channel), "stable");
  copy_string(settings->device_label, sizeof(settings->device_label), "Deye Edge Gateway");
  copy_string(settings->admin_password, sizeof(settings->admin_password), DEYE_DEFAULT_ADMIN_PASSWORD);
}

static esp_err_t read_string_or_default(nvs_handle_t handle, const char *key, char *target, size_t capacity) {
  size_t required = capacity;
  esp_err_t error = nvs_get_str(handle, key, target, &required);

  if (error == ESP_ERR_NVS_NOT_FOUND) {
    target[0] = '\0';
    return ESP_OK;
  }

  return error;
}

esp_err_t deye_device_settings_load(deye_device_settings_t *settings) {
  if (settings == NULL) {
    return ESP_ERR_INVALID_ARG;
  }

  deye_device_settings_defaults(settings);

  nvs_handle_t handle = 0;
  esp_err_t error = nvs_open(DEYE_SETTINGS_NAMESPACE, NVS_READONLY, &handle);
  if (error == ESP_ERR_NVS_NOT_FOUND) {
    return ESP_OK;
  }

  if (error != ESP_OK) {
    return error;
  }

  uint8_t wifi_configured = 0;
  if (nvs_get_u8(handle, "wifi_cfg", &wifi_configured) == ESP_OK) {
    settings->wifi_configured = wifi_configured != 0;
  }

  uint8_t ota_auto_apply = 0;
  if (nvs_get_u8(handle, "ota_auto", &ota_auto_apply) == ESP_OK) {
    settings->ota_auto_apply = ota_auto_apply != 0;
  }

  error = read_string_or_default(handle, "wifi_ssid", settings->wifi_ssid, sizeof(settings->wifi_ssid));
  if (error == ESP_OK) {
    error = read_string_or_default(handle, "wifi_pass", settings->wifi_password, sizeof(settings->wifi_password));
  }

  if (error == ESP_OK) {
    error = read_string_or_default(handle, "ota_base", settings->ota_base_url, sizeof(settings->ota_base_url));
  }

  if (error == ESP_OK) {
    error = read_string_or_default(handle, "ota_chan", settings->ota_channel, sizeof(settings->ota_channel));
  }

  if (error == ESP_OK) {
    error = read_string_or_default(handle, "dev_label", settings->device_label, sizeof(settings->device_label));
  }

  if (error == ESP_OK) {
    error = read_string_or_default(handle, "admin_pwd", settings->admin_password, sizeof(settings->admin_password));
  }

  if (error == ESP_OK) {
    error = read_string_or_default(handle, "claim_code", settings->claim_code, sizeof(settings->claim_code));
  }

  if (error == ESP_OK) {
    error = read_string_or_default(handle, "tenant_id", settings->tenant_id, sizeof(settings->tenant_id));
  }

  if (error == ESP_OK) {
    error = read_string_or_default(handle, "site_id", settings->site_id, sizeof(settings->site_id));
  }

  nvs_close(handle);
  return error;
}

esp_err_t deye_device_settings_save(const deye_device_settings_t *settings) {
  if (settings == NULL) {
    return ESP_ERR_INVALID_ARG;
  }

  nvs_handle_t handle = 0;
  esp_err_t error = nvs_open(DEYE_SETTINGS_NAMESPACE, NVS_READWRITE, &handle);
  if (error != ESP_OK) {
    return error;
  }

  error = nvs_set_u8(handle, "wifi_cfg", settings->wifi_configured ? 1 : 0);
  if (error == ESP_OK) {
    error = nvs_set_u8(handle, "ota_auto", settings->ota_auto_apply ? 1 : 0);
  }
  if (error == ESP_OK) {
    error = nvs_set_str(handle, "wifi_ssid", settings->wifi_ssid);
  }
  if (error == ESP_OK) {
    error = nvs_set_str(handle, "wifi_pass", settings->wifi_password);
  }
  if (error == ESP_OK) {
    error = nvs_set_str(handle, "ota_base", settings->ota_base_url);
  }
  if (error == ESP_OK) {
    error = nvs_set_str(handle, "ota_chan", settings->ota_channel);
  }
  if (error == ESP_OK) {
    error = nvs_set_str(handle, "dev_label", settings->device_label);
  }
  if (error == ESP_OK) {
    error = nvs_set_str(handle, "admin_pwd", settings->admin_password);
  }
  if (error == ESP_OK) {
    error = nvs_set_str(handle, "claim_code", settings->claim_code);
  }
  if (error == ESP_OK) {
    error = nvs_set_str(handle, "tenant_id", settings->tenant_id);
  }
  if (error == ESP_OK) {
    error = nvs_set_str(handle, "site_id", settings->site_id);
  }
  if (error == ESP_OK) {
    error = nvs_commit(handle);
  }

  nvs_close(handle);
  return error;
}
