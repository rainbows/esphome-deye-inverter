#ifndef DEYE_RUNTIME_AGENT_H
#define DEYE_RUNTIME_AGENT_H

#include "esp_err.h"

#include "deye_agent_config.h"
#include "deye_device_settings.h"
#include "deye_profile_types.h"

esp_err_t deye_runtime_agent_start(
  const deye_agent_config_t *config,
  const deye_device_settings_t *settings,
  const deye_profile_t *profile,
  const char *current_version
);

#endif
