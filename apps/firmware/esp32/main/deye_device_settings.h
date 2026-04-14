#ifndef DEYE_DEVICE_SETTINGS_H
#define DEYE_DEVICE_SETTINGS_H

#include <stdbool.h>

#include "esp_err.h"

#define DEYE_WIFI_SSID_MAX_LEN 32
#define DEYE_WIFI_PASSWORD_MAX_LEN 64
#define DEYE_OTA_BASE_URL_MAX_LEN 192
#define DEYE_OTA_CHANNEL_MAX_LEN 32
#define DEYE_DEVICE_LABEL_MAX_LEN 48
#define DEYE_ADMIN_PASSWORD_MAX_LEN 64
#define DEYE_SCOPE_ID_MAX_LEN 64
#define DEYE_CLAIM_CODE_MAX_LEN 40
#define DEYE_DEFAULT_ADMIN_PASSWORD "deye-admin"

typedef struct {
  bool wifi_configured;
  bool ota_auto_apply;
  char wifi_ssid[DEYE_WIFI_SSID_MAX_LEN + 1];
  char wifi_password[DEYE_WIFI_PASSWORD_MAX_LEN + 1];
  char ota_base_url[DEYE_OTA_BASE_URL_MAX_LEN + 1];
  char ota_channel[DEYE_OTA_CHANNEL_MAX_LEN + 1];
  char device_label[DEYE_DEVICE_LABEL_MAX_LEN + 1];
  char admin_password[DEYE_ADMIN_PASSWORD_MAX_LEN + 1];
  char claim_code[DEYE_CLAIM_CODE_MAX_LEN + 1];
  char tenant_id[DEYE_SCOPE_ID_MAX_LEN + 1];
  char site_id[DEYE_SCOPE_ID_MAX_LEN + 1];
} deye_device_settings_t;

void deye_device_settings_defaults(deye_device_settings_t *settings);
esp_err_t deye_device_settings_load(deye_device_settings_t *settings);
esp_err_t deye_device_settings_save(const deye_device_settings_t *settings);

#endif
