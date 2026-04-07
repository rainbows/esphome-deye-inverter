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
