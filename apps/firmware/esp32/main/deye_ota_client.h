#ifndef DEYE_OTA_CLIENT_H
#define DEYE_OTA_CLIENT_H

#include <stdbool.h>

#include "esp_err.h"

#include "deye_agent_config.h"
#include "deye_device_settings.h"

typedef struct {
  bool configured;
  bool update_available;
  bool update_in_progress;
  bool mandatory;
  char deployment_id[48];
  char release_id[48];
  char target_version[32];
  char artifact_url[256];
  char status[32];
  char last_checked_at[32];
  char last_error[128];
} deye_ota_status_t;

esp_err_t deye_ota_client_init(void);
const deye_ota_status_t *deye_ota_client_status(void);
esp_err_t deye_ota_client_check_assignment(
  const deye_agent_config_t *config,
  const deye_device_settings_t *settings,
  const char *current_version
);
esp_err_t deye_ota_client_report_status(
  const deye_agent_config_t *config,
  const deye_device_settings_t *settings,
  const char *status,
  const char *message,
  const char *current_version
);
esp_err_t deye_ota_client_apply_pending_release(
  const deye_agent_config_t *config,
  const deye_device_settings_t *settings,
  const char *current_version
);

#endif
