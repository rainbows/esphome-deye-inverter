#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "cJSON.h"
#include "esp_http_client.h"
#include "esp_http_server.h"
#include "esp_random.h"
#include "esp_system.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#include "deye_debug_state.h"
#include "deye_device_settings.h"
#include "deye_local_http.h"
#include "deye_mqtt_client.h"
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
#define DEYE_HTTPD_STACK_SIZE 20480
#define DEYE_WIFI_SCAN_MAX_NETWORKS 20
#define DEYE_WIFI_SCAN_BODY_CAPACITY 4096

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
  "<form method='POST' action='/login'><label>Admin password</label><input name='password' id='password' type='password' placeholder='Enter local setup password'/>"
  "<button type='submit'>Unlock Gateway</button></form>"
  "<div class='hint'>Default password: <code>deye-admin</code>. Change it after first login.</div>"
  "<div id='error' class='error'></div></div>"
  "<script>"
  "const params=new URLSearchParams(window.location.search);"
  "if(params.get('error')==='invalid-password'){document.getElementById('error').textContent='Invalid password';}"
  "</script></body></html>";

static const char APP_HTML[] =
  "<!doctype html><html><head><meta charset='utf-8'/>"
  "<meta name='viewport' content='width=device-width, initial-scale=1'/>"
  "<title>Deye Gateway</title>"
  "<style>"
  ":root{color-scheme:light}"
  "body{font-family:system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:radial-gradient(circle at top,#dff3ff,#eef3fb 45%,#f8fafc);color:#102030;margin:0;padding:18px}"
  ".wrap{max-width:760px;margin:0 auto;display:grid;gap:16px}"
  ".card{background:rgba(255,255,255,.9);backdrop-filter:blur(18px);border-radius:24px;padding:20px;box-shadow:0 18px 55px rgba(17,32,45,.10)}"
  ".hero{padding:22px 20px}"
  ".hero-top{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap}"
  ".eyebrow{display:inline-flex;align-items:center;gap:8px;font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#2563eb;background:#e8f1ff;border-radius:999px;padding:7px 10px}"
  ".eyebrow::before{content:'';width:8px;height:8px;border-radius:999px;background:#22c55e;box-shadow:0 0 0 4px rgba(34,197,94,.15)}"
  "h1{margin:12px 0 8px;font-size:34px;line-height:1.02}"
  "h2{margin:0;font-size:23px}"
  "h3{margin:0 0 6px;font-size:16px}"
  "p{margin:0}.hero-copy{color:#5b6b7b;line-height:1.55;max-width:36rem}"
  ".ghost,button{font:inherit;border-radius:16px;padding:14px 16px;border:1px solid #d0d7e2;min-height:52px;cursor:pointer;transition:transform .12s ease,box-shadow .12s ease,background .12s ease}"
  "button{background:linear-gradient(135deg,#1f6feb,#3b82f6);color:#fff;border:none;font-weight:700;box-shadow:0 10px 24px rgba(31,111,235,.22)}"
  "button:active,.ghost:active{transform:translateY(1px)}"
  ".ghost{background:#fff;color:#1f6feb;border:1px solid #bed5ff;box-shadow:none;font-weight:700}"
  ".section-head{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px;flex-wrap:wrap}"
  ".section-copy{font-size:14px;color:#64748b;line-height:1.5}"
  ".notice{margin-top:14px;padding:14px 16px;border-radius:18px;background:#eef6ff;color:#31557a;font-size:14px;line-height:1.5}"
  ".grid{display:grid;gap:12px}"
  ".row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}"
  ".field{display:grid;gap:6px}"
  "label{display:block;font-size:13px;font-weight:700;color:#334155}"
  "input,select{font:inherit;border-radius:14px;padding:14px 15px;border:1px solid #d0d7e2;width:100%;box-sizing:border-box;background:#fff;min-height:52px}"
  "input[disabled],select[disabled]{background:#f8fafc;color:#64748b}"
  ".hint{color:#64748b;font-size:13px;line-height:1.45}"
  ".muted{color:#5b6b7b;font-size:14px}"
  ".wifi-picker{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;align-items:end}"
  ".status-line{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:14px;color:#475569}"
  ".status-dot{width:9px;height:9px;border-radius:999px;background:#22c55e;box-shadow:0 0 0 4px rgba(34,197,94,.14)}"
  ".inline-check{display:flex;align-items:flex-start;gap:12px;padding:12px 14px;border-radius:18px;background:#f8fbff;border:1px solid #d9e8ff;color:#334155}"
  ".inline-check input{width:20px;height:20px;min-height:auto;padding:0;margin-top:2px;flex:0 0 auto}"
  ".actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:18px}"
  ".actions button{width:100%}"
  "#wifi-result{margin-top:14px;padding:12px 14px;border-radius:16px;background:#f8fbff;border:1px solid #dcecff;color:#31557a;line-height:1.5;min-height:24px}"
  ".chip{display:inline-flex;align-items:center;border-radius:999px;padding:7px 11px;background:#eef6ff;color:#31557a;font-size:12px;font-weight:700}"
  "@media (max-width:720px){body{padding:12px}.wrap{gap:14px}.card{padding:16px;border-radius:20px}.hero{padding:18px 16px}.hero-top,.section-head,.wifi-picker,.row,.actions{grid-template-columns:1fr;display:grid}.hero-top .ghost{width:100%}.wifi-picker .ghost{width:100%}h1{font-size:28px}.actions button:first-child{order:-1}}"
  "</style></head><body><div class='wrap'>"
  "<div class='card hero'><div class='hero-top'><div><span class='eyebrow'>Local Setup</span><h1>Deye Edge Gateway</h1><p class='hero-copy'>Connect the gateway to Wi-Fi, link it to your cloud site, and keep firmware ready for updates. This page is tuned for quick setup on mobile.</p></div><button class='ghost' id='logout' type='button'>Sign out</button></div></div>"
  "<div class='card'><div class='section-head'><div><h2>Wi-Fi Setup</h2><p class='section-copy'>Start here. Pick a network, enter the password, then save.</p></div><span class='chip'>Step 1</span></div><form id='wifi-form' class='grid'>"
  "<div class='row'><div class='field'><label>Available Wi-Fi Networks</label><div class='wifi-picker'><select id='wifi-ssid-select'><option value=''>Scanning nearby networks...</option></select><button class='ghost' id='wifi-rescan' type='button'>Rescan</button></div><div id='wifi-scan-status' class='status-line'><span class='status-dot'></span><span>Scanning nearby networks...</span></div></div><div class='field'><label>Wi-Fi Password</label><input id='wifi-password' type='password' placeholder='Enter Wi-Fi password'/></div></div>"
  "<div class='row'><div class='field'><label>Wi-Fi SSID</label><input id='wifi-ssid' placeholder='Selected network or hidden SSID'/><div class='hint'>Choose from the list above or type a hidden SSID manually.</div></div><div class='field'><label>Station Status</label><input id='wifi-station-status' disabled/></div></div>"
  "<div class='notice'>If the list looks wrong, tap <strong>Rescan</strong> once and wait a few seconds. The selected network name will be copied into the SSID field automatically.</div>"
  "<div class='section-head' style='margin-top:8px'><div><h2>Cloud & Device</h2><p class='section-copy'>These fields connect the gateway to your service and installer workflow.</p></div><span class='chip'>Step 2</span></div>"
  "<div class='row'><div class='field'><label>OTA Base URL</label><input id='ota-base-url' placeholder='http://192.168.1.50:4010'/></div><div class='field'><label>OTA Channel</label><input id='ota-channel' placeholder='stable'/></div></div>"
  "<div class='row'><div class='field'><label>Device Label</label><input id='device-label' placeholder='Gateway name shown in dashboard'/></div><div class='field'><label>Claim Code</label><input id='claim-code' placeholder='ABCD-1234'/></div></div>"
  "<div class='field'><label>Claimed Scope</label><input id='claimed-scope' disabled/></div>"
  "<label class='inline-check'><input id='ota-auto-apply' type='checkbox'/><span><strong>Auto-apply OTA updates</strong><br/><span class='hint'>Useful once the device is installed and assigned to your platform.</span></span></label>"
  "<div class='actions'><button type='submit'>Save Settings</button><button id='claim-device' type='button'>Claim Device</button><button id='ota-check' type='button'>Check OTA</button><button class='ghost' id='ota-apply' type='button'>Install Pending Update</button></div>"
  "</form><div id='wifi-result'>Ready to configure this gateway.</div></div></div>"
  "<script>"
  "const setupParams=new URLSearchParams(window.location.search);"
  "const runtimeSession=setupParams.get('session')||(window.sessionStorage?window.sessionStorage.getItem('deye_session'):'')||'';"
  "window.__deyeScanBusy=false;"
  "window.__wifiPendingSsid='';"
  "if(runtimeSession&&window.sessionStorage){window.sessionStorage.setItem('deye_session',runtimeSession);}"
  "function presetValue(key,fallback=''){const value=setupParams.get(key);return value&&value.length>0?value:fallback;}"
  "function withSession(url){if(!runtimeSession)return url;const sep=url.includes('?')?'&':'?';return url+sep+'session='+encodeURIComponent(runtimeSession);}"
  "async function fetchJson(url, init){const options=Object.assign({credentials:'same-origin',cache:'no-store'},init||{});options.headers=Object.assign({'Cache-Control':'no-store'},options.headers||{});const r=await fetch(withSession(url),options);if(r.status===401){window.location.replace('/?expired='+Date.now());throw new Error('Unauthorized');}if(!r.ok){const data=await r.json().catch(()=>({error:'HTTP '+r.status}));throw new Error(data.error||('HTTP '+r.status));}return r.json();}"
  "function wifiSignalIcon(rssi){if(rssi>=-55)return '▂▄▆█';if(rssi>=-67)return '▂▄▆';if(rssi>=-75)return '▂▄';return '▂';}"
  "function fillSettings(data){const wifiInput=document.getElementById('wifi-ssid');const activeId=document.activeElement&&document.activeElement.id?document.activeElement.id:'';if(!window.__wifiPendingSsid&&activeId!=='wifi-ssid'&&activeId!=='wifi-ssid-select'){wifiInput.value=data.settings.wifiSsid||'';}"
  "document.getElementById('ota-base-url').value=presetValue('otaBaseUrl',presetValue('cloudBaseUrl',data.settings.otaBaseUrl||''));"
  "document.getElementById('ota-channel').value=data.settings.otaChannel||'';"
  "document.getElementById('device-label').value=presetValue('deviceLabel',data.settings.deviceLabel||'');"
  "document.getElementById('claim-code').value=presetValue('claimCode',data.settings.claimCode||'');"
  "document.getElementById('claimed-scope').value=(data.claim&&data.claim.tenantId&&data.claim.siteId)?(data.claim.tenantId+' / '+data.claim.siteId):'Not claimed yet';"
  "document.getElementById('ota-auto-apply').checked=Boolean(data.settings.otaAutoApply);"
  "document.getElementById('wifi-station-status').value=(data.wifi.stationConnected?'Connected':'Not connected')+(data.wifi.stationSsid?(' · '+data.wifi.stationSsid):'')+(data.wifi.stationIp?(' · '+data.wifi.stationIp):'');"
  "document.getElementById('wifi-password').value='';}"
  "function renderWifiNetworks(data){window.__deyeScanBusy=Boolean(data.scanning);const select=document.getElementById('wifi-ssid-select');const input=document.getElementById('wifi-ssid');const current=window.__wifiPendingSsid||input.value||select.value||'';select.innerHTML='';const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent=(data.scanning&&(!data.networks||!data.networks.length))?'Scanning nearby networks...':'Choose a scanned network';select.appendChild(placeholder);(data.networks||[]).forEach((network)=>{const option=document.createElement('option');option.value=network.ssid;option.textContent=wifiSignalIcon(network.rssi)+' '+network.ssid;select.appendChild(option);});if(current){select.value=current;input.value=current;}const status=(data.scanning?'Scanning. ':'')+((data.networks||[]).length+' network'+(((data.networks||[]).length===1)?'':'s')+' found.');document.getElementById('wifi-scan-status').textContent=status;if(data.scanning){window.setTimeout(()=>refreshWifiNetworks(false).catch(()=>{}),900);}}"
  "async function refreshWifiNetworks(force){const suffix=force?'?refresh=1':'';const data=await fetchJson('/api/wifi/scan'+suffix);renderWifiNetworks(data);}"
  "async function refresh(){const status=await fetchJson('/api/status');fillSettings(status);await refreshWifiNetworks(false);}"
  "document.getElementById('wifi-form').addEventListener('submit',async(e)=>{e.preventDefault();try{const payload={wifiSsid:document.getElementById('wifi-ssid').value,wifiPassword:document.getElementById('wifi-password').value,otaBaseUrl:document.getElementById('ota-base-url').value,otaChannel:document.getElementById('ota-channel').value,deviceLabel:document.getElementById('device-label').value,claimCode:document.getElementById('claim-code').value,otaAutoApply:document.getElementById('ota-auto-apply').checked};await fetchJson('/api/config/wifi',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});window.__wifiPendingSsid='';document.getElementById('wifi-result').textContent='Saved. Device is applying settings.';await refresh();}catch(error){document.getElementById('wifi-result').textContent='Save failed: '+error.message;}});"
  "document.getElementById('wifi-ssid-select').addEventListener('change',(event)=>{if(event.target.value){window.__wifiPendingSsid=event.target.value;document.getElementById('wifi-ssid').value=event.target.value;}});"
  "document.getElementById('wifi-ssid').addEventListener('input',(event)=>{window.__wifiPendingSsid=event.target.value;});"
  "document.getElementById('wifi-rescan').addEventListener('click',async()=>{try{document.getElementById('wifi-scan-status').textContent='Scanning nearby networks...';await refreshWifiNetworks(true);}catch(error){document.getElementById('wifi-scan-status').textContent='Scan failed: '+error.message;}});"
  "document.getElementById('claim-device').addEventListener('click',async()=>{try{await fetchJson('/api/provision/claim',{method:'POST'});document.getElementById('wifi-result').textContent='Device claimed successfully. MQTT scope updated.';await refresh();}catch(error){document.getElementById('wifi-result').textContent='Claim failed: '+error.message;}});"
  "document.getElementById('ota-check').addEventListener('click',async()=>{try{await fetchJson('/api/ota/check',{method:'POST'});document.getElementById('wifi-result').textContent='OTA check triggered.';await refresh();}catch(error){document.getElementById('wifi-result').textContent='OTA check failed: '+error.message;}});"
  "document.getElementById('ota-apply').addEventListener('click',async()=>{try{await fetchJson('/api/ota/apply',{method:'POST'});document.getElementById('wifi-result').textContent='OTA install triggered.';await refresh();}catch(error){document.getElementById('wifi-result').textContent='OTA install failed: '+error.message;}});"
  "document.getElementById('logout').addEventListener('click',async()=>{if(window.sessionStorage){window.sessionStorage.removeItem('deye_session');}await fetchJson('/api/logout',{method:'POST'});window.location.replace('/');});"
  "refresh();setInterval(()=>{if(!window.__deyeScanBusy){refresh().catch(()=>{});}},5000);"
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

static void url_decode_inplace(char *value) {
  if (value == NULL) {
    return;
  }

  char *source = value;
  char *target = value;

  while (*source != '\0') {
    if (*source == '+') {
      *target++ = ' ';
      source += 1;
      continue;
    }

    if (*source == '%' && source[1] != '\0' && source[2] != '\0') {
      char hex[3] = {source[1], source[2], '\0'};
      *target++ = (char)strtol(hex, NULL, 16);
      source += 3;
      continue;
    }

    *target++ = *source++;
  }

  *target = '\0';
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

static bool query_contains_session(httpd_req_t *request) {
  if (request == NULL || SESSION_TOKEN[0] == '\0') {
    return false;
  }

  char query[160] = {0};
  if (httpd_req_get_url_query_str(request, query, sizeof(query)) != ESP_OK) {
    return false;
  }

  char session[64] = {0};
  if (httpd_query_key_value(query, "session", session, sizeof(session)) != ESP_OK) {
    return false;
  }

  return constant_time_equals(session, SESSION_TOKEN);
}

static bool request_is_authenticated(httpd_req_t *request) {
  if (!header_cookie_contains_session(request) && !query_contains_session(request)) {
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
  httpd_resp_set_status(request, "401 Unauthorized");
  httpd_resp_set_type(request, "application/json");
  return httpd_resp_sendstr(request, "{\"ok\":false,\"error\":\"Authentication required\"}");
}

static void json_escape_string(char *target, size_t capacity, const char *source) {
  if (target == NULL || capacity == 0) {
    return;
  }

  size_t cursor = 0;
  if (source != NULL) {
    for (size_t index = 0; source[index] != '\0' && cursor + 1 < capacity; ++index) {
      const char character = source[index];
      if (character == '"' || character == '\\' || (unsigned char)character < 0x20) {
        if (cursor + 2 >= capacity) {
          break;
        }
        target[cursor++] = '\\';
        target[cursor++] = character == '"' || character == '\\' ? character : ' ';
        continue;
      }

      target[cursor++] = character;
    }
  }

  target[cursor] = '\0';
}

static esp_err_t perform_cloud_claim(char *response_body, size_t response_capacity, int *status_code) {
  if (response_body == NULL || response_capacity == 0 || status_code == NULL) {
    return ESP_ERR_INVALID_ARG;
  }

  if (DEVICE_SETTINGS == NULL || AGENT_CONFIG == NULL || DEVICE_SETTINGS->ota_base_url[0] == '\0' || DEVICE_SETTINGS->claim_code[0] == '\0') {
    return ESP_ERR_INVALID_STATE;
  }

  char url[256] = {0};
  snprintf(url, sizeof(url), "%s/v1/provision/claim", DEVICE_SETTINGS->ota_base_url);

  cJSON *payload = cJSON_CreateObject();
  cJSON_AddStringToObject(payload, "deviceId", AGENT_CONFIG->scope.device_id);
  cJSON_AddStringToObject(payload, "claimCode", DEVICE_SETTINGS->claim_code);
  cJSON_AddStringToObject(payload, "profileKey", AGENT_CONFIG->scope.profile_key);
  cJSON_AddStringToObject(payload, "displayName", DEVICE_SETTINGS->device_label);
  cJSON_AddStringToObject(payload, "currentVersion", CURRENT_VERSION != NULL ? CURRENT_VERSION : "dev");

  char *body = cJSON_PrintUnformatted(payload);
  cJSON_Delete(payload);
  if (body == NULL) {
    return ESP_ERR_NO_MEM;
  }

  esp_http_client_config_t client_config = {
    .url = url,
    .method = HTTP_METHOD_POST,
    .timeout_ms = 8000,
  };

  esp_http_client_handle_t client = esp_http_client_init(&client_config);
  if (client == NULL) {
    free(body);
    return ESP_FAIL;
  }

  esp_http_client_set_header(client, "Content-Type", "application/json");
  esp_http_client_set_post_field(client, body, (int)strlen(body));

  const esp_err_t error = esp_http_client_perform(client);
  if (error == ESP_OK) {
    *status_code = esp_http_client_get_status_code(client);
    const int read = esp_http_client_read_response(client, response_body, (int)response_capacity - 1);
    response_body[read > 0 ? read : 0] = '\0';
  }

  esp_http_client_cleanup(client);
  free(body);
  return error;
}

static esp_err_t index_get_handler(httpd_req_t *request) {
  httpd_resp_set_hdr(request, "Cache-Control", "no-store, no-cache, must-revalidate");
  httpd_resp_set_hdr(request, "Pragma", "no-cache");
  httpd_resp_set_hdr(request, "Expires", "0");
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
    httpd_resp_set_hdr(request, "Cache-Control", "no-store");
    return send_json(request, response);
  }

  set_session_cookie(request);
  httpd_resp_set_hdr(request, "Cache-Control", "no-store");
  cJSON *response = cJSON_CreateObject();
  cJSON_AddBoolToObject(response, "ok", true);
  cJSON_AddStringToObject(response, "message", "Authenticated");
  return send_json(request, response);
}

static esp_err_t login_form_post_handler(httpd_req_t *request) {
  char body[256] = {0};
  const int received = httpd_req_recv(request, body, sizeof(body) - 1);
  if (received <= 0) {
    httpd_resp_set_status(request, "303 See Other");
    httpd_resp_set_hdr(request, "Location", "/?error=invalid-password");
    return httpd_resp_send(request, NULL, 0);
  }

  body[received] = '\0';

  char password[DEYE_ADMIN_PASSWORD_MAX_LEN + 1] = {0};
  if (httpd_query_key_value(body, "password", password, sizeof(password)) != ESP_OK) {
    httpd_resp_set_status(request, "303 See Other");
    httpd_resp_set_hdr(request, "Location", "/?error=invalid-password");
    return httpd_resp_send(request, NULL, 0);
  }

  url_decode_inplace(password);

  const bool accepted = constant_time_equals(
    password,
    DEVICE_SETTINGS->admin_password[0] != '\0' ? DEVICE_SETTINGS->admin_password : DEYE_DEFAULT_ADMIN_PASSWORD
  );

  httpd_resp_set_hdr(request, "Cache-Control", "no-store");

  if (!accepted) {
    httpd_resp_set_status(request, "303 See Other");
    httpd_resp_set_hdr(request, "Location", "/?error=invalid-password");
    return httpd_resp_send(request, NULL, 0);
  }

  set_session_cookie(request);
  char location[96] = {0};
  snprintf(location, sizeof(location), "/?session=%s", SESSION_TOKEN);
  httpd_resp_set_status(request, "303 See Other");
  httpd_resp_set_hdr(request, "Location", location);
  return httpd_resp_send(request, NULL, 0);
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
  cJSON *claimJson = cJSON_AddObjectToObject(root, "claim");
  cJSON *security = cJSON_AddObjectToObject(root, "security");

  cJSON_AddStringToObject(root, "deviceId", AGENT_CONFIG->scope.device_id);
  cJSON_AddStringToObject(root, "profileKey", AGENT_CONFIG->scope.profile_key);
  cJSON_AddStringToObject(root, "currentVersion", CURRENT_VERSION != NULL ? CURRENT_VERSION : "dev");

  cJSON_AddStringToObject(settings, "wifiSsid", DEVICE_SETTINGS->wifi_ssid);
  cJSON_AddStringToObject(settings, "otaBaseUrl", DEVICE_SETTINGS->ota_base_url);
  cJSON_AddStringToObject(settings, "otaChannel", DEVICE_SETTINGS->ota_channel);
  cJSON_AddStringToObject(settings, "deviceLabel", DEVICE_SETTINGS->device_label);
  cJSON_AddStringToObject(settings, "claimCode", DEVICE_SETTINGS->claim_code);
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

  cJSON_AddStringToObject(claimJson, "tenantId", DEVICE_SETTINGS->tenant_id);
  cJSON_AddStringToObject(claimJson, "siteId", DEVICE_SETTINGS->site_id);
  cJSON_AddBoolToObject(claimJson, "claimed", DEVICE_SETTINGS->tenant_id[0] != '\0' && DEVICE_SETTINGS->site_id[0] != '\0');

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

static esp_err_t wifi_scan_get_handler(httpd_req_t *request) {
  if (!request_is_authenticated(request)) {
    return send_auth_required(request);
  }

  bool force_refresh = false;
  char query[64] = {0};
  if (httpd_req_get_url_query_str(request, query, sizeof(query)) == ESP_OK) {
    char refresh[8] = {0};
    if (httpd_query_key_value(query, "refresh", refresh, sizeof(refresh)) == ESP_OK && strcmp(refresh, "1") == 0) {
      force_refresh = true;
    }
  }

  deye_wifi_scan_result_t *networks = calloc(DEYE_WIFI_SCAN_MAX_NETWORKS, sizeof(deye_wifi_scan_result_t));
  char *body = calloc(1, DEYE_WIFI_SCAN_BODY_CAPACITY);
  if (networks == NULL || body == NULL) {
    free(networks);
    free(body);
    return httpd_resp_send_err(request, HTTPD_500_INTERNAL_SERVER_ERROR, "Out of memory");
  }

  size_t network_count = deye_wifi_manager_copy_scan_results(networks, DEYE_WIFI_SCAN_MAX_NETWORKS);
  if (force_refresh || (!deye_wifi_manager_scan_in_progress() && network_count == 0)) {
    deye_wifi_manager_start_scan();
  }

  network_count = deye_wifi_manager_copy_scan_results(networks, DEYE_WIFI_SCAN_MAX_NETWORKS);
  int written = snprintf(
    body,
    DEYE_WIFI_SCAN_BODY_CAPACITY,
    "{\"ok\":true,\"scanning\":%s,\"networks\":[",
    deye_wifi_manager_scan_in_progress() ? "true" : "false"
  );
  if (written < 0 || (size_t)written >= DEYE_WIFI_SCAN_BODY_CAPACITY) {
    free(networks);
    free(body);
    return httpd_resp_send_err(request, HTTPD_500_INTERNAL_SERVER_ERROR, "Failed to build Wi-Fi scan payload");
  }

  size_t cursor = (size_t)written;
  for (size_t index = 0; index < network_count; ++index) {
    char escaped_ssid[65] = {0};
    char escaped_auth[32] = {0};
    json_escape_string(escaped_ssid, sizeof(escaped_ssid), networks[index].ssid);
    json_escape_string(escaped_auth, sizeof(escaped_auth), networks[index].auth_mode);

    const int item_written = snprintf(
      body + cursor,
      DEYE_WIFI_SCAN_BODY_CAPACITY - cursor,
      "%s{\"ssid\":\"%s\",\"rssi\":%d,\"authMode\":\"%s\"}",
      index == 0 ? "" : ",",
      escaped_ssid,
      (int)networks[index].rssi,
      escaped_auth
    );
    if (item_written < 0 || (size_t)item_written >= (DEYE_WIFI_SCAN_BODY_CAPACITY - cursor)) {
      break;
    }
    cursor += (size_t)item_written;
  }

  if (cursor + 3 >= DEYE_WIFI_SCAN_BODY_CAPACITY) {
    free(networks);
    free(body);
    return httpd_resp_send_err(request, HTTPD_500_INTERNAL_SERVER_ERROR, "Wi-Fi scan payload overflow");
  }

  snprintf(body + cursor, DEYE_WIFI_SCAN_BODY_CAPACITY - cursor, "]}");
  httpd_resp_set_type(request, "application/json");
  const esp_err_t error = httpd_resp_sendstr(request, body);
  free(networks);
  free(body);
  return error;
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
  const cJSON *claimCode = cJSON_GetObjectItemCaseSensitive(root, "claimCode");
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
  snprintf(
    DEVICE_SETTINGS->claim_code,
    sizeof(DEVICE_SETTINGS->claim_code),
    "%s",
    cJSON_GetStringValue(claimCode) != NULL ? cJSON_GetStringValue(claimCode) : ""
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

static esp_err_t provision_claim_post_handler(httpd_req_t *request) {
  if (!request_is_authenticated(request)) {
    return send_auth_required(request);
  }

  char response_body[512] = {0};
  int status_code = 0;
  const esp_err_t error = perform_cloud_claim(response_body, sizeof(response_body), &status_code);

  cJSON *response = NULL;
  if (error != ESP_OK) {
    response = cJSON_CreateObject();
    cJSON_AddBoolToObject(response, "ok", false);
    cJSON_AddStringToObject(response, "error", esp_err_to_name(error));
    return send_json(request, response);
  }

  response = cJSON_Parse(response_body);
  if (response == NULL) {
    response = cJSON_CreateObject();
    cJSON_AddBoolToObject(response, "ok", false);
    cJSON_AddStringToObject(response, "error", "Invalid claim response");
    return send_json(request, response);
  }

  if (status_code < 200 || status_code >= 300) {
    cJSON *wrapped = cJSON_CreateObject();
    const cJSON *message = cJSON_GetObjectItemCaseSensitive(response, "message");
    if (status_code == 404) {
      httpd_resp_set_status(request, "404 Not Found");
    } else if (status_code == 400) {
      httpd_resp_set_status(request, "400 Bad Request");
    } else if (status_code == 422) {
      httpd_resp_set_status(request, "422 Unprocessable Entity");
    } else {
      httpd_resp_set_status(request, "502 Bad Gateway");
    }
    cJSON_AddBoolToObject(wrapped, "ok", false);
    cJSON_AddStringToObject(
      wrapped,
      "error",
      cJSON_GetStringValue(message) != NULL ? cJSON_GetStringValue(message) : "Claim request failed"
    );
    cJSON_AddItemToObject(wrapped, "claim", response);
    return send_json(request, wrapped);
  }

  const cJSON *tenant_id = cJSON_GetObjectItemCaseSensitive(response, "tenantId");
  const cJSON *site_id = cJSON_GetObjectItemCaseSensitive(response, "siteId");
  const cJSON *display_name = cJSON_GetObjectItemCaseSensitive(response, "displayName");

  snprintf(DEVICE_SETTINGS->tenant_id, sizeof(DEVICE_SETTINGS->tenant_id), "%s", cJSON_GetStringValue(tenant_id) != NULL ? cJSON_GetStringValue(tenant_id) : "");
  snprintf(DEVICE_SETTINGS->site_id, sizeof(DEVICE_SETTINGS->site_id), "%s", cJSON_GetStringValue(site_id) != NULL ? cJSON_GetStringValue(site_id) : "");
  if (cJSON_GetStringValue(display_name) != NULL && cJSON_GetStringValue(display_name)[0] != '\0') {
    snprintf(DEVICE_SETTINGS->device_label, sizeof(DEVICE_SETTINGS->device_label), "%s", cJSON_GetStringValue(display_name));
  }

  if (deye_device_settings_save(DEVICE_SETTINGS) == ESP_OK) {
    deye_mqtt_client_apply_runtime_scope(AGENT_CONFIG, DEVICE_SETTINGS);
  }

  cJSON *wrapped = cJSON_CreateObject();
  cJSON_AddBoolToObject(wrapped, "ok", true);
  cJSON_AddItemToObject(wrapped, "claim", response);
  return send_json(request, wrapped);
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
  serverConfig.max_uri_handlers = 13;
  serverConfig.stack_size = DEYE_HTTPD_STACK_SIZE;

  const esp_err_t error = httpd_start(&SERVER, &serverConfig);
  if (error != ESP_OK) {
    return error;
  }

  httpd_uri_t index_uri = {.uri = "/", .method = HTTP_GET, .handler = index_get_handler, .user_ctx = NULL};
  httpd_uri_t login_page_uri = {.uri = "/login", .method = HTTP_GET, .handler = index_get_handler, .user_ctx = NULL};
  httpd_uri_t login_uri = {.uri = "/api/login", .method = HTTP_POST, .handler = login_post_handler, .user_ctx = NULL};
  httpd_uri_t login_form_uri = {.uri = "/login", .method = HTTP_POST, .handler = login_form_post_handler, .user_ctx = NULL};
  httpd_uri_t logout_uri = {.uri = "/api/logout", .method = HTTP_POST, .handler = logout_post_handler, .user_ctx = NULL};
  httpd_uri_t status_uri = {.uri = "/api/status", .method = HTTP_GET, .handler = status_get_handler, .user_ctx = NULL};
  httpd_uri_t debug_uri = {.uri = "/api/debug", .method = HTTP_GET, .handler = debug_get_handler, .user_ctx = NULL};
  httpd_uri_t wifi_scan_uri = {.uri = "/api/wifi/scan", .method = HTTP_GET, .handler = wifi_scan_get_handler, .user_ctx = NULL};
  httpd_uri_t wifi_uri = {.uri = "/api/config/wifi", .method = HTTP_POST, .handler = wifi_config_post_handler, .user_ctx = NULL};
  httpd_uri_t claim_uri = {.uri = "/api/provision/claim", .method = HTTP_POST, .handler = provision_claim_post_handler, .user_ctx = NULL};
  httpd_uri_t ota_uri = {.uri = "/api/ota/check", .method = HTTP_POST, .handler = ota_check_post_handler, .user_ctx = NULL};
  httpd_uri_t ota_apply_uri = {.uri = "/api/ota/apply", .method = HTTP_POST, .handler = ota_apply_post_handler, .user_ctx = NULL};

  httpd_register_uri_handler(SERVER, &index_uri);
  httpd_register_uri_handler(SERVER, &login_page_uri);
  httpd_register_uri_handler(SERVER, &login_uri);
  httpd_register_uri_handler(SERVER, &login_form_uri);
  httpd_register_uri_handler(SERVER, &logout_uri);
  httpd_register_uri_handler(SERVER, &status_uri);
  httpd_register_uri_handler(SERVER, &debug_uri);
  httpd_register_uri_handler(SERVER, &wifi_scan_uri);
  httpd_register_uri_handler(SERVER, &wifi_uri);
  httpd_register_uri_handler(SERVER, &claim_uri);
  httpd_register_uri_handler(SERVER, &ota_uri);
  httpd_register_uri_handler(SERVER, &ota_apply_uri);
  return ESP_OK;
}
