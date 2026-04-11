#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "cJSON.h"
#include "esp_http_server.h"
#include "esp_random.h"
#include "esp_system.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#include "deye_debug_state.h"
#include "deye_device_settings.h"
#include "deye_local_http.h"
#include "deye_ota_client.h"
#include "deye_wifi_manager.h"

static httpd_handle_t SERVER = NULL;
static const deye_agent_config_t *AGENT_CONFIG = NULL;
static deye_device_settings_t *DEVICE_SETTINGS = NULL;
static const char *CURRENT_VERSION = NULL;
static char SESSION_TOKEN[33] = {0};
static TickType_t SESSION_EXPIRES_AT = 0;

#define DEYE_SESSION_COOKIE_NAME "deye_session"
#define DEYE_SESSION_TTL_MS (30 * 60 * 1000)

static const char LOGIN_HTML[] =
  "<!doctype html><html><head><meta charset='utf-8'/>"
  "<meta name='viewport' content='width=device-width, initial-scale=1'/>"
  "<title>Deye Gateway Login</title>"
  "<style>"
  "body{font-family:system-ui;background:radial-gradient(circle at top,#dff3ff,#eef3fb 45%,#f8fafc);color:#102030;margin:0;min-height:100vh;display:grid;place-items:center;padding:24px}"
  ".card{width:min(420px,100%);background:rgba(255,255,255,.86);backdrop-filter:blur(18px);border-radius:28px;padding:28px;box-shadow:0 24px 70px rgba(31,56,88,.14)}"
  "h1{margin:0 0 8px;font-size:34px}p{margin:0 0 18px;color:#5b6b7b;line-height:1.5}"
  "label{display:block;font-size:13px;margin:14px 0 8px;color:#334155}"
  "input,button{font:inherit;border-radius:14px;padding:14px 16px;border:1px solid #d7dfeb;width:100%;box-sizing:border-box}"
  "input{background:#fff}button{background:linear-gradient(135deg,#1f6feb,#38bdf8);color:#fff;border:none;cursor:pointer;margin-top:16px;font-weight:700}"
  ".hint{margin-top:14px;font-size:13px;color:#64748b}.error{margin-top:14px;color:#b42318;font-size:14px}"
  "</style></head><body><div class='card'>"
  "<h1>Device Login</h1><p>Sign in to configure Wi-Fi, inspect RS485 values, and manage local OTA actions.</p>"
  "<form id='login-form'><label>Admin password</label><input id='password' type='password' placeholder='Enter local setup password'/>"
  "<button type='submit'>Unlock Gateway</button></form>"
  "<div class='hint'>Default password: <code>deye-admin</code>. Change it after first login.</div>"
  "<div id='error' class='error'></div></div>"
  "<script>"
  "async function login(e){e.preventDefault();const password=document.getElementById('password').value;"
  "const r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password})});"
  "if(r.ok){window.location.reload();return;}const data=await r.json().catch(()=>({error:'Login failed'}));document.getElementById('error').textContent=data.error||'Login failed';}"
  "document.getElementById('login-form').addEventListener('submit',login);"
  "</script></body></html>";

static const char APP_HTML[] =
  "<!doctype html><html><head><meta charset='utf-8'/>"
  "<meta name='viewport' content='width=device-width, initial-scale=1'/>"
  "<title>Deye Gateway</title>"
  "<style>"
  "body{font-family:system-ui;background:radial-gradient(circle at top,#dff3ff,#eef3fb 45%,#f8fafc);color:#102030;margin:0;padding:24px}"
  ".wrap{max-width:980px;margin:0 auto;display:grid;gap:18px}"
  ".card{background:rgba(255,255,255,.84);backdrop-filter:blur(16px);border-radius:24px;padding:20px;box-shadow:0 20px 60px rgba(17,32,45,.09)}"
  "h1,h2{margin:0 0 10px}label{display:block;font-size:13px;margin:10px 0 6px}"
  "input,button{font:inherit;border-radius:12px;padding:12px;border:1px solid #d0d7e2}"
  "input{width:100%;box-sizing:border-box;background:#fff}.row{display:grid;grid-template-columns:1fr 1fr;gap:12px}"
  "button{background:#1f6feb;color:#fff;border:none;cursor:pointer}.ghost{background:#fff;color:#1f6feb;border:1px solid #bed5ff}.muted{color:#5b6b7b;font-size:14px}"
  "pre{background:#0f1720;color:#d6e2f0;padding:14px;border-radius:14px;overflow:auto;white-space:pre-wrap}"
  "table{width:100%;border-collapse:collapse}td,th{padding:8px;border-bottom:1px solid #edf1f5;text-align:left}"
  ".pill{display:inline-block;padding:6px 10px;border-radius:999px;background:#e9f7ef;color:#157347;font-size:12px}"
  ".toolbar{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}"
  "</style></head><body><div class='wrap'>"
  "<div class='card'><div class='toolbar'><div><h1>Deye Edge Gateway</h1><p class='muted'>Local setup, RS485 debug, and OTA control</p></div><button class='ghost' id='logout' type='button'>Sign out</button></div></div>"
  "<div class='card'><h2>Wi-Fi & OTA</h2><form id='wifi-form'>"
  "<div class='row'><div><label>Wi-Fi SSID</label><input id='wifi-ssid'/></div><div><label>Wi-Fi Password</label><input id='wifi-password' type='password' placeholder='Leave blank to keep current password'/></div></div>"
  "<div class='row'><div><label>OTA Base URL</label><input id='ota-base-url' placeholder='http://192.168.1.50:4010'/></div><div><label>OTA Channel</label><input id='ota-channel' placeholder='stable'/></div></div>"
  "<div class='row'><div><label>Device Label</label><input id='device-label'/></div><div><label>Admin Password</label><input id='admin-password' type='password' placeholder='Leave blank to keep current password'/></div></div>"
  "<label style='display:flex;align-items:center;gap:10px'><input id='ota-auto-apply' type='checkbox' style='width:auto'/> Auto-apply OTA when an assigned update is available</label>"
  "<div style='display:flex;gap:10px;margin-top:14px'><button type='submit'>Save Settings</button><button id='ota-check' type='button'>Check OTA</button><button class='ghost' id='ota-apply' type='button'>Install Pending Update</button></div>"
  "</form><p id='wifi-result' class='muted'></p></div>"
  "<div class='card'><h2>Runtime Status</h2><pre id='status-box'>Loading...</pre></div>"
  "<div class='card'><h2>RS485 Debug</h2><table><thead><tr><th>Metric</th><th>Value</th><th>Updated</th></tr></thead><tbody id='metrics-body'></tbody></table>"
  "<pre id='modbus-box'></pre></div></div>"
  "<script>"
  "async function fetchJson(url, init){const r=await fetch(url,init);if(r.status===401){window.location.reload();throw new Error('Unauthorized');}if(!r.ok){const data=await r.json().catch(()=>({error:'HTTP '+r.status}));throw new Error(data.error||('HTTP '+r.status));}return r.json();}"
  "function fillSettings(data){document.getElementById('wifi-ssid').value=data.settings.wifiSsid||'';"
  "document.getElementById('ota-base-url').value=data.settings.otaBaseUrl||'';"
  "document.getElementById('ota-channel').value=data.settings.otaChannel||'';"
  "document.getElementById('device-label').value=data.settings.deviceLabel||'';"
  "document.getElementById('ota-auto-apply').checked=Boolean(data.settings.otaAutoApply);"
  "document.getElementById('wifi-password').value='';document.getElementById('admin-password').value='';}"
  "function renderStatus(data){document.getElementById('status-box').textContent=JSON.stringify(data,null,2);}"
  "function renderMetrics(data){const body=document.getElementById('metrics-body');body.innerHTML='';"
  "(data.metrics||[]).forEach((metric)=>{const row=document.createElement('tr');row.innerHTML='<td>'+metric.key+'</td><td>'+metric.value+'</td><td>'+metric.updatedAt+'</td>';body.appendChild(row);});"
  "document.getElementById('modbus-box').textContent=JSON.stringify(data.modbus,null,2);}"
  "async function refresh(){const status=await fetchJson('/api/status');fillSettings(status);renderStatus(status);const debug=await fetchJson('/api/debug');renderMetrics(debug);}"
  "document.getElementById('wifi-form').addEventListener('submit',async(e)=>{e.preventDefault();const payload={wifiSsid:document.getElementById('wifi-ssid').value,wifiPassword:document.getElementById('wifi-password').value,otaBaseUrl:document.getElementById('ota-base-url').value,otaChannel:document.getElementById('ota-channel').value,deviceLabel:document.getElementById('device-label').value,adminPassword:document.getElementById('admin-password').value,otaAutoApply:document.getElementById('ota-auto-apply').checked};await fetchJson('/api/config/wifi',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});document.getElementById('wifi-result').textContent='Saved. Device is applying settings.';await refresh();});"
  "document.getElementById('ota-check').addEventListener('click',async()=>{await fetchJson('/api/ota/check',{method:'POST'});document.getElementById('wifi-result').textContent='OTA check triggered.';await refresh();});"
  "document.getElementById('ota-apply').addEventListener('click',async()=>{await fetchJson('/api/ota/apply',{method:'POST'});document.getElementById('wifi-result').textContent='OTA install triggered.';await refresh();});"
  "document.getElementById('logout').addEventListener('click',async()=>{await fetchJson('/api/logout',{method:'POST'});window.location.reload();});"
  "refresh();setInterval(refresh,5000);"
  "</script></body></html>";

static bool constant_time_equals(const char *left, const char *right) {
  if (left == NULL || right == NULL) {
    return false;
  }

  const size_t left_length = strlen(left);
  const size_t right_length = strlen(right);
  if (left_length != right_length) {
    return false;
  }

  unsigned char diff = 0;
  for (size_t index = 0; index < left_length; ++index) {
    diff |= (unsigned char)(left[index] ^ right[index]);
  }

  return diff == 0;
}

static bool header_cookie_contains_session(httpd_req_t *request) {
  if (request == NULL || SESSION_TOKEN[0] == '\0') {
    return false;
  }

  char cookie[160] = {0};
  if (httpd_req_get_hdr_value_str(request, "Cookie", cookie, sizeof(cookie)) != ESP_OK) {
    return false;
  }

  char expected[64] = {0};
  snprintf(expected, sizeof(expected), "%s=%s", DEYE_SESSION_COOKIE_NAME, SESSION_TOKEN);
  return strstr(cookie, expected) != NULL;
}

static bool request_is_authenticated(httpd_req_t *request) {
  if (!header_cookie_contains_session(request)) {
    return false;
  }

  if (SESSION_EXPIRES_AT == 0 || xTaskGetTickCount() >= SESSION_EXPIRES_AT) {
    return false;
  }

  SESSION_EXPIRES_AT = xTaskGetTickCount() + pdMS_TO_TICKS(DEYE_SESSION_TTL_MS);
  return true;
}

static void generate_session_token(char *buffer, size_t capacity) {
  if (buffer == NULL || capacity < 33) {
    return;
  }

  for (size_t index = 0; index < 16; ++index) {
    const uint8_t byte = (uint8_t)(esp_random() & 0xFF);
    snprintf(buffer + (index * 2), capacity - (index * 2), "%02x", byte);
  }
}

static esp_err_t set_session_cookie(httpd_req_t *request) {
  generate_session_token(SESSION_TOKEN, sizeof(SESSION_TOKEN));
  SESSION_EXPIRES_AT = xTaskGetTickCount() + pdMS_TO_TICKS(DEYE_SESSION_TTL_MS);

  char cookie[160] = {0};
  snprintf(cookie, sizeof(cookie), "%s=%s; Path=/; HttpOnly; SameSite=Lax", DEYE_SESSION_COOKIE_NAME, SESSION_TOKEN);
  httpd_resp_set_hdr(request, "Set-Cookie", cookie);
  return ESP_OK;
}

static void clear_session_cookie(httpd_req_t *request) {
  SESSION_TOKEN[0] = '\0';
  SESSION_EXPIRES_AT = 0;
  httpd_resp_set_hdr(request, "Set-Cookie", "deye_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
}

static esp_err_t send_json(httpd_req_t *request, cJSON *payload) {
  char *body = cJSON_PrintUnformatted(payload);
  if (body == NULL) {
    cJSON_Delete(payload);
    return ESP_ERR_NO_MEM;
  }

  httpd_resp_set_type(request, "application/json");
  esp_err_t error = httpd_resp_sendstr(request, body);
  free(body);
  cJSON_Delete(payload);
  return error;
}

static esp_err_t send_auth_required(httpd_req_t *request) {
  cJSON *root = cJSON_CreateObject();
  cJSON_AddBoolToObject(root, "ok", false);
  cJSON_AddStringToObject(root, "error", "Authentication required");
  httpd_resp_set_status(request, "401 Unauthorized");
  return send_json(request, root);
}

static esp_err_t index_get_handler(httpd_req_t *request) {
  httpd_resp_set_type(request, "text/html; charset=utf-8");
  if (!request_is_authenticated(request)) {
    return httpd_resp_send(request, LOGIN_HTML, HTTPD_RESP_USE_STRLEN);
  }

  return httpd_resp_send(request, APP_HTML, HTTPD_RESP_USE_STRLEN);
}

static esp_err_t login_post_handler(httpd_req_t *request) {
  char body[256] = {0};
  const int received = httpd_req_recv(request, body, sizeof(body) - 1);
  if (received <= 0) {
    return httpd_resp_send_err(request, HTTPD_400_BAD_REQUEST, "Missing payload");
  }

  body[received] = '\0';
  cJSON *root = cJSON_Parse(body);
  if (root == NULL) {
    return httpd_resp_send_err(request, HTTPD_400_BAD_REQUEST, "Invalid JSON");
  }

  const char *password = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(root, "password"));
  const bool accepted = constant_time_equals(
    password != NULL ? password : "",
    DEVICE_SETTINGS->admin_password[0] != '\0' ? DEVICE_SETTINGS->admin_password : DEYE_DEFAULT_ADMIN_PASSWORD
  );
  cJSON_Delete(root);

  if (!accepted) {
    cJSON *response = cJSON_CreateObject();
    cJSON_AddBoolToObject(response, "ok", false);
    cJSON_AddStringToObject(response, "error", "Invalid password");
    httpd_resp_set_status(request, "401 Unauthorized");
    return send_json(request, response);
  }

  set_session_cookie(request);
  cJSON *response = cJSON_CreateObject();
  cJSON_AddBoolToObject(response, "ok", true);
  cJSON_AddStringToObject(response, "message", "Authenticated");
  return send_json(request, response);
}

static esp_err_t logout_post_handler(httpd_req_t *request) {
  clear_session_cookie(request);
  cJSON *response = cJSON_CreateObject();
  cJSON_AddBoolToObject(response, "ok", true);
  return send_json(request, response);
}

static esp_err_t status_get_handler(httpd_req_t *request) {
  if (!request_is_authenticated(request)) {
    return send_auth_required(request);
  }

  const deye_wifi_status_t *wifi = deye_wifi_manager_status();
  const deye_ota_status_t *ota = deye_ota_client_status();

  cJSON *root = cJSON_CreateObject();
  cJSON *settings = cJSON_AddObjectToObject(root, "settings");
  cJSON *wifiJson = cJSON_AddObjectToObject(root, "wifi");
  cJSON *otaJson = cJSON_AddObjectToObject(root, "ota");
  cJSON *security = cJSON_AddObjectToObject(root, "security");

  cJSON_AddStringToObject(root, "deviceId", AGENT_CONFIG->scope.device_id);
  cJSON_AddStringToObject(root, "profileKey", AGENT_CONFIG->scope.profile_key);
  cJSON_AddStringToObject(root, "currentVersion", CURRENT_VERSION != NULL ? CURRENT_VERSION : "dev");

  cJSON_AddStringToObject(settings, "wifiSsid", DEVICE_SETTINGS->wifi_ssid);
  cJSON_AddStringToObject(settings, "otaBaseUrl", DEVICE_SETTINGS->ota_base_url);
  cJSON_AddStringToObject(settings, "otaChannel", DEVICE_SETTINGS->ota_channel);
  cJSON_AddStringToObject(settings, "deviceLabel", DEVICE_SETTINGS->device_label);
  cJSON_AddBoolToObject(settings, "otaAutoApply", DEVICE_SETTINGS->ota_auto_apply);

  cJSON_AddBoolToObject(wifiJson, "accessPointActive", wifi->access_point_active);
  cJSON_AddBoolToObject(wifiJson, "stationEnabled", wifi->station_enabled);
  cJSON_AddBoolToObject(wifiJson, "stationConnected", wifi->station_connected);
  cJSON_AddStringToObject(wifiJson, "accessPointSsid", wifi->access_point_ssid);
  cJSON_AddStringToObject(wifiJson, "stationSsid", wifi->station_ssid);
  cJSON_AddStringToObject(wifiJson, "stationIp", wifi->station_ip);

  cJSON_AddBoolToObject(otaJson, "configured", ota->configured);
  cJSON_AddBoolToObject(otaJson, "updateAvailable", ota->update_available);
  cJSON_AddBoolToObject(otaJson, "updateInProgress", ota->update_in_progress);
  cJSON_AddBoolToObject(otaJson, "mandatory", ota->mandatory);
  cJSON_AddStringToObject(otaJson, "deploymentId", ota->deployment_id);
  cJSON_AddStringToObject(otaJson, "releaseId", ota->release_id);
  cJSON_AddStringToObject(otaJson, "targetVersion", ota->target_version);
  cJSON_AddStringToObject(otaJson, "status", ota->status);
  cJSON_AddStringToObject(otaJson, "lastCheckedAt", ota->last_checked_at);
  cJSON_AddStringToObject(otaJson, "lastError", ota->last_error);

  cJSON_AddBoolToObject(security, "localAuthEnabled", true);
  cJSON_AddBoolToObject(
    security,
    "defaultPasswordActive",
    strcmp(
      DEVICE_SETTINGS->admin_password[0] != '\0' ? DEVICE_SETTINGS->admin_password : DEYE_DEFAULT_ADMIN_PASSWORD,
      DEYE_DEFAULT_ADMIN_PASSWORD
    ) == 0
  );

  return send_json(request, root);
}

static esp_err_t debug_get_handler(httpd_req_t *request) {
  if (!request_is_authenticated(request)) {
    return send_auth_required(request);
  }

  const deye_debug_state_t *debug = deye_debug_state_snapshot();

  cJSON *root = cJSON_CreateObject();
  cJSON *metrics = cJSON_AddArrayToObject(root, "metrics");
  cJSON *modbus = cJSON_AddObjectToObject(root, "modbus");

  for (size_t index = 0; index < debug->metric_count; ++index) {
    cJSON *metric = cJSON_CreateObject();
    cJSON_AddStringToObject(metric, "key", debug->metrics[index].key);
    cJSON_AddStringToObject(metric, "value", debug->metrics[index].value);
    cJSON_AddStringToObject(metric, "updatedAt", debug->metrics[index].updated_at);
    cJSON_AddItemToArray(metrics, metric);
  }

  cJSON_AddNumberToObject(modbus, "totalReads", debug->total_reads);
  cJSON_AddNumberToObject(modbus, "totalFailures", debug->total_failures);
  cJSON_AddNumberToObject(modbus, "lastRegisterAddress", debug->last_register_address);
  cJSON_AddNumberToObject(modbus, "lastRegisterCount", debug->last_register_count);
  cJSON_AddStringToObject(modbus, "lastRequestFrame", debug->last_request_frame);
  cJSON_AddStringToObject(modbus, "lastResponseFrame", debug->last_response_frame);
  cJSON_AddStringToObject(modbus, "lastError", debug->last_error);

  return send_json(request, root);
}

static esp_err_t wifi_config_post_handler(httpd_req_t *request) {
  if (!request_is_authenticated(request)) {
    return send_auth_required(request);
  }

  char body[768] = {0};
  const int received = httpd_req_recv(request, body, sizeof(body) - 1);
  if (received <= 0) {
    return httpd_resp_send_err(request, HTTPD_400_BAD_REQUEST, "Missing payload");
  }

  body[received] = '\0';
  cJSON *root = cJSON_Parse(body);
  if (root == NULL) {
    return httpd_resp_send_err(request, HTTPD_400_BAD_REQUEST, "Invalid JSON");
  }

  const cJSON *ssid = cJSON_GetObjectItemCaseSensitive(root, "wifiSsid");
  const cJSON *password = cJSON_GetObjectItemCaseSensitive(root, "wifiPassword");
  const cJSON *otaBaseUrl = cJSON_GetObjectItemCaseSensitive(root, "otaBaseUrl");
  const cJSON *otaChannel = cJSON_GetObjectItemCaseSensitive(root, "otaChannel");
  const cJSON *deviceLabel = cJSON_GetObjectItemCaseSensitive(root, "deviceLabel");
  const cJSON *adminPassword = cJSON_GetObjectItemCaseSensitive(root, "adminPassword");
  const cJSON *otaAutoApply = cJSON_GetObjectItemCaseSensitive(root, "otaAutoApply");

  snprintf(DEVICE_SETTINGS->wifi_ssid, sizeof(DEVICE_SETTINGS->wifi_ssid), "%s", cJSON_GetStringValue(ssid) != NULL ? cJSON_GetStringValue(ssid) : "");
  if (DEVICE_SETTINGS->wifi_ssid[0] == '\0') {
    DEVICE_SETTINGS->wifi_password[0] = '\0';
  } else if (cJSON_GetStringValue(password) != NULL && cJSON_GetStringValue(password)[0] != '\0') {
    snprintf(
      DEVICE_SETTINGS->wifi_password,
      sizeof(DEVICE_SETTINGS->wifi_password),
      "%s",
      cJSON_GetStringValue(password)
    );
  }
  snprintf(
    DEVICE_SETTINGS->ota_base_url,
    sizeof(DEVICE_SETTINGS->ota_base_url),
    "%s",
    cJSON_GetStringValue(otaBaseUrl) != NULL ? cJSON_GetStringValue(otaBaseUrl) : ""
  );
  snprintf(
    DEVICE_SETTINGS->ota_channel,
    sizeof(DEVICE_SETTINGS->ota_channel),
    "%s",
    cJSON_GetStringValue(otaChannel) != NULL ? cJSON_GetStringValue(otaChannel) : "stable"
  );
  snprintf(
    DEVICE_SETTINGS->device_label,
    sizeof(DEVICE_SETTINGS->device_label),
    "%s",
    cJSON_GetStringValue(deviceLabel) != NULL ? cJSON_GetStringValue(deviceLabel) : "Deye Edge Gateway"
  );
  if (cJSON_GetStringValue(adminPassword) != NULL && cJSON_GetStringValue(adminPassword)[0] != '\0') {
    snprintf(
      DEVICE_SETTINGS->admin_password,
      sizeof(DEVICE_SETTINGS->admin_password),
      "%s",
      cJSON_GetStringValue(adminPassword)
    );
  }
  if (cJSON_IsBool(otaAutoApply)) {
    DEVICE_SETTINGS->ota_auto_apply = cJSON_IsTrue(otaAutoApply);
  }
  DEVICE_SETTINGS->wifi_configured = DEVICE_SETTINGS->wifi_ssid[0] != '\0';

  cJSON_Delete(root);

  if (deye_device_settings_save(DEVICE_SETTINGS) != ESP_OK) {
    return httpd_resp_send_err(request, HTTPD_500_INTERNAL_SERVER_ERROR, "Failed to save settings");
  }

  if (deye_wifi_manager_apply_settings(DEVICE_SETTINGS) != ESP_OK) {
    return httpd_resp_send_err(request, HTTPD_500_INTERNAL_SERVER_ERROR, "Failed to apply Wi-Fi settings");
  }

  cJSON *response = cJSON_CreateObject();
  cJSON_AddBoolToObject(response, "ok", true);
  cJSON_AddStringToObject(response, "message", "Settings saved");
  return send_json(request, response);
}

static esp_err_t ota_check_post_handler(httpd_req_t *request) {
  if (!request_is_authenticated(request)) {
    return send_auth_required(request);
  }

  esp_err_t error = deye_ota_client_check_assignment(AGENT_CONFIG, DEVICE_SETTINGS, CURRENT_VERSION);

  cJSON *response = cJSON_CreateObject();
  cJSON_AddBoolToObject(response, "ok", error == ESP_OK);
  cJSON_AddStringToObject(response, "status", deye_ota_client_status()->status);
  cJSON_AddStringToObject(response, "error", deye_ota_client_status()->last_error);
  return send_json(request, response);
}

static esp_err_t ota_apply_post_handler(httpd_req_t *request) {
  if (!request_is_authenticated(request)) {
    return send_auth_required(request);
  }

  esp_err_t error = deye_ota_client_apply_pending_release(AGENT_CONFIG, DEVICE_SETTINGS, CURRENT_VERSION);

  cJSON *response = cJSON_CreateObject();
  cJSON_AddBoolToObject(response, "ok", error == ESP_OK);
  cJSON_AddStringToObject(response, "status", deye_ota_client_status()->status);
  cJSON_AddStringToObject(response, "error", deye_ota_client_status()->last_error);
  return send_json(request, response);
}

esp_err_t deye_local_http_start(const deye_agent_config_t *config, deye_device_settings_t *settings, const char *current_version) {
  if (config == NULL || settings == NULL) {
    return ESP_ERR_INVALID_ARG;
  }

  AGENT_CONFIG = config;
  DEVICE_SETTINGS = settings;
  CURRENT_VERSION = current_version;

  if (SERVER != NULL) {
    return ESP_OK;
  }

  httpd_config_t serverConfig = HTTPD_DEFAULT_CONFIG();
  serverConfig.max_uri_handlers = 11;

  const esp_err_t error = httpd_start(&SERVER, &serverConfig);
  if (error != ESP_OK) {
    return error;
  }

  httpd_uri_t index_uri = {.uri = "/", .method = HTTP_GET, .handler = index_get_handler, .user_ctx = NULL};
  httpd_uri_t login_uri = {.uri = "/api/login", .method = HTTP_POST, .handler = login_post_handler, .user_ctx = NULL};
  httpd_uri_t logout_uri = {.uri = "/api/logout", .method = HTTP_POST, .handler = logout_post_handler, .user_ctx = NULL};
  httpd_uri_t status_uri = {.uri = "/api/status", .method = HTTP_GET, .handler = status_get_handler, .user_ctx = NULL};
  httpd_uri_t debug_uri = {.uri = "/api/debug", .method = HTTP_GET, .handler = debug_get_handler, .user_ctx = NULL};
  httpd_uri_t wifi_uri = {.uri = "/api/config/wifi", .method = HTTP_POST, .handler = wifi_config_post_handler, .user_ctx = NULL};
  httpd_uri_t ota_uri = {.uri = "/api/ota/check", .method = HTTP_POST, .handler = ota_check_post_handler, .user_ctx = NULL};
  httpd_uri_t ota_apply_uri = {.uri = "/api/ota/apply", .method = HTTP_POST, .handler = ota_apply_post_handler, .user_ctx = NULL};

  httpd_register_uri_handler(SERVER, &index_uri);
  httpd_register_uri_handler(SERVER, &login_uri);
  httpd_register_uri_handler(SERVER, &logout_uri);
  httpd_register_uri_handler(SERVER, &status_uri);
  httpd_register_uri_handler(SERVER, &debug_uri);
  httpd_register_uri_handler(SERVER, &wifi_uri);
  httpd_register_uri_handler(SERVER, &ota_uri);
  httpd_register_uri_handler(SERVER, &ota_apply_uri);
  return ESP_OK;
}
