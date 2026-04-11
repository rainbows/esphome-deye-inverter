#ifndef DEYE_LOCAL_HTTP_H
#define DEYE_LOCAL_HTTP_H

#include "esp_err.h"

#include "deye_agent_config.h"
#include "deye_device_settings.h"

esp_err_t deye_local_http_start(const deye_agent_config_t *config, deye_device_settings_t *settings, const char *current_version);

#endif
