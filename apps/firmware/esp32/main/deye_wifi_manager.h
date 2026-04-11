#ifndef DEYE_WIFI_MANAGER_H
#define DEYE_WIFI_MANAGER_H

#include <stdbool.h>

#include "esp_err.h"

#include "deye_device_settings.h"

typedef struct {
  bool access_point_active;
  bool station_enabled;
  bool station_connected;
  char access_point_ssid[33];
  char station_ssid[33];
  char station_ip[16];
} deye_wifi_status_t;

esp_err_t deye_wifi_manager_init(const deye_device_settings_t *settings);
esp_err_t deye_wifi_manager_apply_settings(const deye_device_settings_t *settings);
const deye_wifi_status_t *deye_wifi_manager_status(void);

#endif
