#include <string.h>

#include "esp_event.h"
#include "esp_log.h"
#include "esp_netif.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "lwip/ip4_addr.h"

#include "deye_wifi_manager.h"

#define DEYE_WIFI_SCAN_MAX_RESULTS 20

static const char *TAG = "deye-wifi";

static deye_wifi_status_t STATUS = {
  .access_point_active = false,
  .station_enabled = false,
  .station_connected = false,
  .access_point_ssid = "Deye-Gateway-Setup"
};

static bool INITIALIZED = false;
static esp_netif_t *STA_NETIF = NULL;
static esp_netif_t *AP_NETIF = NULL;
static deye_wifi_scan_result_t SCAN_RESULTS[DEYE_WIFI_SCAN_MAX_RESULTS] = {0};
static size_t SCAN_RESULTS_COUNT = 0;
static bool SCAN_IN_PROGRESS = false;
static bool SCAN_RESULTS_PENDING = false;

static const char *auth_mode_name(wifi_auth_mode_t auth_mode) {
  switch (auth_mode) {
    case WIFI_AUTH_OPEN:
      return "Open";
    case WIFI_AUTH_WEP:
      return "WEP";
    case WIFI_AUTH_WPA_PSK:
      return "WPA";
    case WIFI_AUTH_WPA2_PSK:
      return "WPA2";
    case WIFI_AUTH_WPA_WPA2_PSK:
      return "WPA/WPA2";
    case WIFI_AUTH_WPA2_ENTERPRISE:
      return "WPA2-Ent";
    case WIFI_AUTH_WPA3_PSK:
      return "WPA3";
    case WIFI_AUTH_WPA2_WPA3_PSK:
      return "WPA2/WPA3";
    default:
      return "Secured";
  }
}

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

static void refresh_scan_results(void) {
  if (!INITIALIZED || SCAN_IN_PROGRESS || !SCAN_RESULTS_PENDING) {
    return;
  }

  uint16_t ap_count = 0;
  if (esp_wifi_scan_get_ap_num(&ap_count) != ESP_OK || ap_count == 0) {
    SCAN_RESULTS_COUNT = 0;
    SCAN_RESULTS_PENDING = false;
    ESP_LOGW(TAG, "Wi-Fi scan finished with no visible access points");
    return;
  }

  const size_t limit = ap_count < DEYE_WIFI_SCAN_MAX_RESULTS ? ap_count : DEYE_WIFI_SCAN_MAX_RESULTS;
  wifi_ap_record_t records[DEYE_WIFI_SCAN_MAX_RESULTS] = {0};
  uint16_t record_count = (uint16_t)limit;
  if (esp_wifi_scan_get_ap_records(&record_count, records) != ESP_OK) {
    SCAN_RESULTS_COUNT = 0;
    SCAN_RESULTS_PENDING = false;
    ESP_LOGW(TAG, "Failed to read Wi-Fi scan results");
    return;
  }

  SCAN_RESULTS_COUNT = 0;
  for (size_t index = 0; index < record_count; ++index) {
    if (records[index].ssid[0] == '\0') {
      continue;
    }

    if (SCAN_RESULTS_COUNT >= DEYE_WIFI_SCAN_MAX_RESULTS) {
      continue;
    }

    deye_wifi_scan_result_t *result = &SCAN_RESULTS[SCAN_RESULTS_COUNT];
    memset(result, 0, sizeof(*result));
    memcpy(result->ssid, records[index].ssid, sizeof(result->ssid) - 1);
    result->ssid[sizeof(result->ssid) - 1] = '\0';
    result->rssi = records[index].rssi;
    copy_string(result->auth_mode, sizeof(result->auth_mode), auth_mode_name(records[index].authmode));
    SCAN_RESULTS_COUNT += 1;
  }

  SCAN_RESULTS_PENDING = false;
  ESP_LOGI(TAG, "Wi-Fi scan finished with %u network(s)", (unsigned)SCAN_RESULTS_COUNT);
}

static void on_wifi_event(void *arg, esp_event_base_t event_base, int32_t event_id, void *event_data) {
  (void)arg;

  if (event_base != WIFI_EVENT) {
    return;
  }

  switch (event_id) {
    case WIFI_EVENT_STA_START:
      if (STATUS.station_enabled) {
        esp_wifi_connect();
      }
      break;
    case WIFI_EVENT_STA_CONNECTED:
      STATUS.station_connected = true;
      break;
    case WIFI_EVENT_STA_DISCONNECTED:
      STATUS.station_connected = false;
      STATUS.station_ip[0] = '\0';
      if (STATUS.station_enabled) {
        esp_wifi_connect();
      }
      break;
    case WIFI_EVENT_SCAN_DONE:
      SCAN_IN_PROGRESS = false;
      SCAN_RESULTS_PENDING = true;
      break;
    default:
      (void)event_data;
      break;
  }
}

static void on_ip_event(void *arg, esp_event_base_t event_base, int32_t event_id, void *event_data) {
  (void)arg;

  if (event_base != IP_EVENT || event_id != IP_EVENT_STA_GOT_IP || event_data == NULL) {
    return;
  }

  const ip_event_got_ip_t *event = (const ip_event_got_ip_t *)event_data;
  esp_ip4addr_ntoa(&event->ip_info.ip, STATUS.station_ip, sizeof(STATUS.station_ip));
  STATUS.station_connected = true;
}

static esp_err_t configure_wifi(const deye_device_settings_t *settings) {
  wifi_config_t ap_config = {
    .ap =
      {
        .ssid = "Deye-Gateway-Setup",
        .ssid_len = 0,
        .channel = 1,
        .password = "",
        .max_connection = 4,
        .authmode = WIFI_AUTH_OPEN
      }
  };

  wifi_config_t sta_config = {0};
  wifi_mode_t mode = WIFI_MODE_APSTA;

  STATUS.access_point_active = true;
  STATUS.station_enabled = settings != NULL && settings->wifi_configured && settings->wifi_ssid[0] != '\0';
  STATUS.station_connected = false;
  STATUS.station_ip[0] = '\0';
  copy_string(STATUS.station_ssid, sizeof(STATUS.station_ssid), STATUS.station_enabled ? settings->wifi_ssid : "");

  if (STATUS.station_enabled) {
    copy_string((char *)sta_config.sta.ssid, sizeof(sta_config.sta.ssid), settings->wifi_ssid);
    copy_string((char *)sta_config.sta.password, sizeof(sta_config.sta.password), settings->wifi_password);
    sta_config.sta.threshold.authmode = WIFI_AUTH_WPA2_PSK;
    sta_config.sta.pmf_cfg.capable = true;
    sta_config.sta.pmf_cfg.required = false;
  }

  ESP_ERROR_CHECK(esp_wifi_set_mode(mode));
  ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_AP, &ap_config));
  ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_STA, &sta_config));

  return esp_wifi_start();
}

esp_err_t deye_wifi_manager_init(const deye_device_settings_t *settings) {
  if (!INITIALIZED) {
    ESP_ERROR_CHECK(esp_netif_init());
    STA_NETIF = esp_netif_create_default_wifi_sta();
    AP_NETIF = esp_netif_create_default_wifi_ap();
    (void)STA_NETIF;
    (void)AP_NETIF;

    const wifi_init_config_t config = WIFI_INIT_CONFIG_DEFAULT();
    ESP_ERROR_CHECK(esp_wifi_init(&config));
    ESP_ERROR_CHECK(esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID, &on_wifi_event, NULL));
    ESP_ERROR_CHECK(esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, &on_ip_event, NULL));

    INITIALIZED = true;
  } else {
    esp_wifi_stop();
  }

  return configure_wifi(settings);
}

esp_err_t deye_wifi_manager_apply_settings(const deye_device_settings_t *settings) {
  if (!INITIALIZED) {
    return deye_wifi_manager_init(settings);
  }

  ESP_ERROR_CHECK(esp_wifi_stop());
  return configure_wifi(settings);
}

const deye_wifi_status_t *deye_wifi_manager_status(void) {
  return &STATUS;
}

esp_err_t deye_wifi_manager_start_scan(void) {
  if (!INITIALIZED) {
    return ESP_ERR_INVALID_STATE;
  }

  if (SCAN_IN_PROGRESS) {
    return ESP_OK;
  }

  wifi_scan_config_t scan_config = {
    .ssid = NULL,
    .bssid = NULL,
    .channel = 0,
    .show_hidden = false,
  };

  const esp_err_t error = esp_wifi_scan_start(&scan_config, false);
  if (error == ESP_OK) {
    SCAN_IN_PROGRESS = true;
    SCAN_RESULTS_PENDING = false;
    ESP_LOGI(TAG, "Starting Wi-Fi scan");
  } else {
    ESP_LOGW(TAG, "Failed to start Wi-Fi scan: %s", esp_err_to_name(error));
  }

  return error;
}

size_t deye_wifi_manager_copy_scan_results(deye_wifi_scan_result_t *target, size_t capacity) {
  refresh_scan_results();

  if (target == NULL || capacity == 0 || SCAN_RESULTS_COUNT == 0) {
    return 0;
  }

  const size_t count = SCAN_RESULTS_COUNT < capacity ? SCAN_RESULTS_COUNT : capacity;
  memcpy(target, SCAN_RESULTS, count * sizeof(deye_wifi_scan_result_t));
  return count;
}

bool deye_wifi_manager_scan_in_progress(void) {
  return SCAN_IN_PROGRESS;
}
