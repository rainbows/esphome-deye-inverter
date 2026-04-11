#include <string.h>

#include "esp_event.h"
#include "esp_netif.h"
#include "esp_wifi.h"
#include "lwip/ip4_addr.h"

#include "deye_wifi_manager.h"

static deye_wifi_status_t STATUS = {
  .access_point_active = false,
  .station_enabled = false,
  .station_connected = false,
  .access_point_ssid = "Deye-Gateway-Setup"
};

static bool INITIALIZED = false;
static esp_netif_t *STA_NETIF = NULL;
static esp_netif_t *AP_NETIF = NULL;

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

static void on_wifi_event(void *arg, esp_event_base_t event_base, int32_t event_id, void *event_data) {
  (void)arg;
  (void)event_data;

  if (event_base != WIFI_EVENT) {
    return;
  }

  switch (event_id) {
    case WIFI_EVENT_STA_START:
      esp_wifi_connect();
      break;
    case WIFI_EVENT_STA_CONNECTED:
      STATUS.station_connected = true;
      break;
    case WIFI_EVENT_STA_DISCONNECTED:
      STATUS.station_connected = false;
      STATUS.station_ip[0] = '\0';
      esp_wifi_connect();
      break;
    default:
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
  wifi_mode_t mode = WIFI_MODE_AP;

  STATUS.access_point_active = true;
  STATUS.station_enabled = settings != NULL && settings->wifi_configured && settings->wifi_ssid[0] != '\0';
  STATUS.station_connected = false;
  STATUS.station_ip[0] = '\0';
  copy_string(STATUS.station_ssid, sizeof(STATUS.station_ssid), STATUS.station_enabled ? settings->wifi_ssid : "");

  if (STATUS.station_enabled) {
    mode = WIFI_MODE_APSTA;
    copy_string((char *)sta_config.sta.ssid, sizeof(sta_config.sta.ssid), settings->wifi_ssid);
    copy_string((char *)sta_config.sta.password, sizeof(sta_config.sta.password), settings->wifi_password);
    sta_config.sta.threshold.authmode = WIFI_AUTH_WPA2_PSK;
    sta_config.sta.pmf_cfg.capable = true;
    sta_config.sta.pmf_cfg.required = false;
  }

  ESP_ERROR_CHECK(esp_wifi_set_mode(mode));
  ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_AP, &ap_config));
  if (STATUS.station_enabled) {
    ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_STA, &sta_config));
  }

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
