#ifndef DEYE_WIFI_MANAGER_H
#define DEYE_WIFI_MANAGER_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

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

typedef struct {
  char ssid[33];
  int8_t rssi;
  char auth_mode[16];
} deye_wifi_scan_result_t;

esp_err_t deye_wifi_manager_init(const deye_device_settings_t *settings);
esp_err_t deye_wifi_manager_apply_settings(const deye_device_settings_t *settings);
const deye_wifi_status_t *deye_wifi_manager_status(void);
esp_err_t deye_wifi_manager_start_scan(void);
size_t deye_wifi_manager_copy_scan_results(deye_wifi_scan_result_t *target, size_t capacity);
bool deye_wifi_manager_scan_in_progress(void);

#endif
