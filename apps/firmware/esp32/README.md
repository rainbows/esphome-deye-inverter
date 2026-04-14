# ESP32 Firmware

This folder contains the standalone ESP-IDF firmware scaffold for the Deye edge agent.

## Current Shape

- `main/app_main.c`: boot entrypoint and profile/topic smoke checks
- `main/deye_agent_config.*`: default board pins, Modbus address, and MQTT scope defaults
- `main/deye_poll_plan.*`: profile-driven metric poll plan helpers with contiguous Modbus batch planning
- `main/deye_poll_runtime.*`: batch-to-sample decoding helpers for polled register windows
- `main/deye_profile_types.h`: shared descriptor structs
- `main/deye_profile_runtime.*`: lookup helpers for generated profiles
- `main/deye_register_codec.*`: raw register decoders for numeric, bitmask, and key-specific string metrics
- `main/deye_modbus_rtu.*`: Modbus RTU frame builder/parser with CRC validation
- `main/deye_modbus_client.*`: register read helper that couples RTU framing to the UART transport
- `main/deye_rs485_uart.*`: ESP-IDF UART/RS485 transport wrapper for half-duplex inverter reads
- `main/deye_device_settings.*`: NVS-backed storage for Wi-Fi credentials, OTA base URL, OTA auto-apply policy, local device label, and local admin password
- `main/deye_device_settings.*`: NVS-backed storage for Wi-Fi credentials, OTA base URL, claim code, claimed tenant/site scope, OTA auto-apply policy, local device label, and local admin password
- `main/deye_wifi_manager.*`: AP/STA Wi-Fi runtime with local setup access point support
- `main/deye_debug_state.*`: in-memory debug model for latest RS485 metrics, request frames, and error state
- `main/deye_local_http.*`: local web UI and JSON APIs for setup, OTA checks, RS485 debug, and query-string prefill for installer handoff links
- `main/deye_command_handler.*`: command request validation and safe single-register write pipeline
- `main/deye_ota_client.*`: OTA assignment checker, status reporter, and HTTPS update trigger
- `main/deye_mqtt_client.*`: MQTT connection, topic subscription, and command queue bridge
- `main/deye_runtime_agent.*`: background FreeRTOS runtime for polling, publishing, command handling, and OTA checks
- `main/deye_time_utils.*`: timestamp formatting helpers for MQTT and OTA payloads
- `main/deye_telemetry_payload.*`: JSON payload builder for MQTT telemetry publishing
- `main/deye_topics.*`: MQTT topic builder using the platform contract
- `main/generated/*`: generated register catalog compiled from the ESPHome YAML source files

## Generate The Profile

From the repository root:

```bash
npm run firmware:generate-profile
```

This regenerates:

- `apps/firmware/esp32/main/generated/deye_hybrid_1p_lv_profile.json`
- `apps/firmware/esp32/main/generated/deye_hybrid_1p_lv_profile.h`
- `apps/firmware/esp32/main/generated/deye_hybrid_1p_lv_profile.c`

The generated catalog now includes:

- canonical keys such as `battery.soc_pct`, `grid.power_w`, and `work_mode.system`
- binary sensors and text sensors such as `grid.connected`, `device.running_status`, `device.serial_number`, `device.alarm`, and `device.fault`
- `responseWords` metadata so the runtime can plan multi-register reads correctly

## Current Runtime Coverage

- generated descriptor catalog with 16-bit, 32-bit, bool, and string-capable entries
- metric poll items sorted by register type and address
- contiguous batch planner for Modbus reads
- Modbus RTU request/response helpers with CRC validation
- ESP-IDF UART/RS485 transport wrapper shaped for Waveshare ESP32-S3 hardware
- Modbus client helper for batched register reads
- register decoder for scaled numeric values, bitmask states, and key-specific string translations
- batch decoder that maps read windows back into telemetry samples
- local setup web UI on the ESP32 with:
  - login-protected local setup session
  - automatic nearby Wi-Fi scanning with selectable SSID list
  - manual SSID fallback for hidden networks
  - Wi-Fi password form
  - claim-code entry and manual device-claim trigger
  - local admin password rotation
  - OTA base URL and channel configuration
  - OTA auto-apply toggle and manual install trigger
  - RS485 metric/debug visibility for field diagnostics
- OTA control plane hooks on the device for:
  - checking latest assigned release
  - reporting install status back to the backend
  - triggering HTTPS OTA when a pending deployment exists
- background runtime agent with:
  - FreeRTOS polling task for RS485 batches
  - MQTT raw telemetry and retained state publishing loop
  - retained online status publishing
  - command queue consumer subscribed to `command/request`
  - RS485 mutex around polling and control writes so runtime commands do not collide with telemetry reads
  - periodic OTA assignment check/apply policy task
- telemetry JSON builder aligned with the current MQTT contract

## Planned Next Modules

- command hardening:
  - local safety policy enforcement for number range and step validation
  - expiry and expected-value-type checks from the MQTT command contract
  - optional read-back verification after writes
  - support for multi-register controls where the profile allows it
- production hardening for the local HTTP UI:
  - authentication
  - captive portal polish
  - safer OTA confirmation flow
