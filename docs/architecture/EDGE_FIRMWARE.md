# Edge Firmware Blueprint

This document defines the recommended module map for the custom ESP32 firmware that replaces ESPHome for a production service.

## Runtime Modules

- `boot_manager`
  - startup sequence
  - non-volatile config loading
  - crash-safe boot markers

- `network_manager`
  - Wi-Fi credentials
  - reconnect logic
  - captive provisioning mode

- `time_manager`
  - SNTP sync
  - monotonic clock access
  - timestamp skew detection

- `modbus_poller`
  - poll schedule per profile
  - register batching
  - timeout and retry logic

- `register_mapper`
  - converts raw register data to canonical metrics
  - applies scaling, offsets, enum decoding, and bitmask extraction

- `quality_manager`
  - marks stale, missing, or suspect values
  - tracks offline inverter communication state

- `telemetry_publisher`
  - batches samples
  - publishes raw telemetry and state topics
  - rate-limits noisy updates

- `command_executor`
  - validates incoming commands
  - performs register writes
  - reads back values when confirmation is required

- `safety_manager`
  - applies local fail-safe defaults when cloud disappears
  - rejects out-of-policy commands
  - mirrors current ESPHome safe-mode behavior

- `ota_agent`
  - checks signed manifest
  - downloads image
  - verifies checksum and signature
  - reports result

- `storage_buffer`
  - stores unsent telemetry during temporary outages
  - evicts oldest entries when limits are reached

- `profile_engine`
  - loads register profile metadata compiled into firmware or fetched from a signed bundle
  - exposes control and metric definitions to other modules

## Current Repository Implementation

The repository now includes the first concrete firmware scaffold under `apps/firmware/esp32`.

Current implemented pieces:

- `tools/generate-firmware-profile.ts`
  - compiles the current `pv_inverter/packages/deye_hybrid_1p/*.yaml` files into firmware-friendly profile artifacts
- `apps/firmware/esp32/main/generated/*`
  - generated C and JSON register catalogs for `deye_hybrid_1p_lv`
- `apps/firmware/esp32/main/deye_profile_types.h`
  - shared firmware descriptor model
- `apps/firmware/esp32/main/deye_profile_runtime.*`
  - lookup helpers for descriptors and control/metric counts
- `apps/firmware/esp32/main/deye_agent_config.*`
  - default Waveshare ESP32-S3 RS485 board pins and runtime defaults
- `apps/firmware/esp32/main/deye_poll_plan.*`
  - profile-driven poll item generation for readable metrics
  - contiguous Modbus batch planning by register type and address
- `apps/firmware/esp32/main/deye_poll_runtime.*`
  - maps batch register windows back into decoded telemetry samples
- `apps/firmware/esp32/main/deye_modbus_rtu.*`
  - builds Modbus RTU read frames and validates CRC on responses
- `apps/firmware/esp32/main/deye_modbus_client.*`
  - performs profile-aware register reads over the current UART transport abstraction
- `apps/firmware/esp32/main/deye_rs485_uart.*`
  - initializes the ESP-IDF UART driver for RS485 half-duplex operation on the Waveshare board
- `apps/firmware/esp32/main/deye_device_settings.*`
  - persists Wi-Fi, OTA base URL, claim code, claimed tenant/site scope, OTA channel, OTA auto-apply policy, local device label, and local admin password in NVS
- `apps/firmware/esp32/main/deye_wifi_manager.*`
  - boots the device into local setup AP mode
  - applies station credentials and exposes current Wi-Fi status
- `apps/firmware/esp32/main/deye_debug_state.*`
  - stores the latest RS485 samples, request/response frames, and error counters for field debugging
- `apps/firmware/esp32/main/deye_local_http.*`
  - serves the on-device web UI for Wi-Fi setup, OTA check, and RS485 debug inspection
  - enforces a local authenticated session before exposing setup and debug endpoints
  - lets installers manually trigger a pending OTA install or opt into automatic background apply
  - lets installers submit a claim code to bind the gateway to a tenant and site
  - can prefill `claimCode`, `deviceLabel`, and `otaBaseUrl` from local-page query parameters for installer handoff links
- `apps/firmware/esp32/main/deye_ota_client.*`
  - checks `/v1/devices/{deviceId}/ota/assignment`
  - reports `/v1/devices/{deviceId}/ota/report`
  - applies HTTPS OTA artifacts when a queued deployment exists
- `apps/firmware/esp32/main/deye_mqtt_client.*`
  - starts the MQTT client against the configured broker
  - publishes raw telemetry, retained state snapshots, online status events, and command lifecycle payloads
  - subscribes to `command/request` and queues inbound control messages for runtime processing
  - can switch MQTT topic scope to claimed tenant/site values stored in NVS
- `apps/firmware/esp32/main/deye_command_handler.*`
  - parses `command/request` payloads from the MQTT contract
  - validates control targets against the generated profile
  - executes safe single-register holding writes for supported controls
  - enforces command expiry, expected value type, and number min/max/step validation for profile-backed controls
- `apps/firmware/esp32/main/deye_runtime_agent.*`
  - runs FreeRTOS tasks for RS485 polling, MQTT publishing, command consumption, and periodic OTA policy checks
  - serializes RS485 access through a shared mutex so polling and control writes do not collide
- `apps/firmware/esp32/main/deye_time_utils.*`
  - formats runtime timestamps for telemetry messages and device-side status tracking
- `apps/firmware/esp32/main/deye_telemetry_payload.*`
  - raw telemetry, state snapshot, and device status JSON builders aligned to the MQTT contract
- `apps/firmware/esp32/main/deye_register_codec.*`
  - decodes raw Modbus words into scaled numeric, bool, and string telemetry samples
  - includes key-specific string decoding for `device.running_status`, `device.type`, `device.serial_number`, `device.alarm`, and `device.fault`
- `apps/firmware/esp32/main/deye_topics.*`
  - MQTT topic builder aligned with the platform topic contract
- `apps/firmware/esp32/main/app_main.c`
  - ESP-IDF boot entrypoint that validates the generated profile, board config, poll plan, Modbus RTU framing, register decoding, local management UI startup, and then starts background polling/MQTT/OTA tasks

This means the firmware is no longer starting from an empty template. The descriptor catalog is already tied back to the repository's YAML source of truth.

## Data Model Strategy

The firmware should not hardcode UI labels. It should work with:

- register descriptors
- canonical metric keys
- canonical control keys
- validation rules

That matches the current repository better than copying sensor names directly from ESPHome entities.

## Command Pipeline

1. Receive `command/request`
2. Validate `target_key` against assigned profile
3. Validate value type and local safety rules
4. Write Modbus register or registers
5. Read back if verification is required
6. Publish `command/ack`
7. Publish `command/result`
8. Update state cache if successful

Current implementation note:

- the firmware now subscribes to `command/request` and executes supported single holding-register controls through `deye_command_handler.*`
- unsupported controls are rejected locally with a reason in `command/result`
- unauthenticated local HTTP requests are rejected before exposing setup credentials or RS485 debug data
- OTA deployments can now be applied either manually from the local UI or automatically when `ota_auto_apply` is enabled, with mandatory releases still allowed to bypass manual mode
- successful writes update the device debug cache immediately, while the retained `telemetry/state` snapshot refreshes on the next poll cycle

## Suggested Profile Format

The current YAML files can become build-time input for a profile compiler.

Profile entries should capture:

- metric key
- register address
- register type
- value type
- scaling and offset
- enum mappings
- bitmask
- response word spans for multi-register reads
- read/write capability
- min and max for controls

## Failure Modes to Handle

- inverter not responding
- partial Modbus read failures
- Wi-Fi disconnected
- MQTT disconnected
- invalid command value
- flash storage nearly full
- OTA download interrupted

## Production Rules

- no command execution without explicit profile metadata
- no OTA install without signature verification
- keep local safe defaults in firmware, not only in the cloud
- use monotonic sequence numbers on outgoing telemetry
