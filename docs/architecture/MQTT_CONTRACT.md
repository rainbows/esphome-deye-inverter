# MQTT Contract

This document defines MQTT topics, payload contracts, and delivery rules for the standalone inverter platform.

## Goals

- predictable routing for multi-tenant fleets
- safe separation between telemetry, commands, and OTA
- enough structure for auditability and replay
- device payloads that are compact enough for ESP32 firmware

## Topic Naming

Topic format:

```text
pv/v1/{tenant_id}/{site_id}/{device_id}/{channel}/{message_type}
```

Allowed channels and message types:

```text
pv/v1/{tenant_id}/{site_id}/{device_id}/telemetry/raw
pv/v1/{tenant_id}/{site_id}/{device_id}/telemetry/state
pv/v1/{tenant_id}/{site_id}/{device_id}/event/status
pv/v1/{tenant_id}/{site_id}/{device_id}/event/fault
pv/v1/{tenant_id}/{site_id}/{device_id}/command/request
pv/v1/{tenant_id}/{site_id}/{device_id}/command/ack
pv/v1/{tenant_id}/{site_id}/{device_id}/command/result
pv/v1/{tenant_id}/{site_id}/{device_id}/ota/request
pv/v1/{tenant_id}/{site_id}/{device_id}/ota/result
pv/v1/{tenant_id}/{site_id}/{device_id}/provision/claim
pv/v1/{tenant_id}/{site_id}/{device_id}/provision/result
pv/v1/{tenant_id}/{site_id}/{device_id}/lwt
```

## Delivery Rules

- `telemetry/raw`: QoS 1, not retained
- `telemetry/state`: QoS 1, retained
- `event/status`: QoS 1, retained for the latest online health state
- `event/fault`: QoS 1, not retained
- `command/request`: QoS 1, not retained
- `command/ack`: QoS 1, not retained
- `command/result`: QoS 1, not retained
- `ota/request`: QoS 1, not retained
- `ota/result`: QoS 1, not retained
- `lwt`: retained, payload becomes `{"status":"offline"}` on unexpected disconnect

## Access Control

- devices publish only to their own `telemetry/*`, `event/*`, `command/ack`, `command/result`, `ota/result`, `provision/*`, and `lwt`
- devices subscribe only to their own `command/request` and `ota/request`
- backend services can publish and subscribe across a tenant scope
- web clients should not connect directly to the broker in production

## Canonical Metric Keys

These keys are designed to map onto existing register semantics from the current ESPHome configuration.

Examples:

- `battery.soc_pct`
- `battery.power_w`
- `battery.current_a`
- `battery.voltage_v`
- `battery.temperature_c`
- `battery.grid_charging_enabled`
- `grid.power_w`
- `grid.voltage_v`
- `grid.frequency_hz`
- `grid.energy_bought_total_kwh`
- `grid.energy_sold_total_kwh`
- `load.power_w`
- `load.frequency_hz`
- `load.energy_total_kwh`
- `inverter.ac_temperature_c`
- `inverter.dc_temperature_c`
- `pv.1.power_w`
- `pv.2.power_w`
- `pv.1.voltage_v`
- `pv.2.voltage_v`
- `pv.total.power_w`
- `generator.running`
- `generator.power_w`
- `device.running_status`
- `device.alarm_text`
- `device.fault_text`
- `work_mode.system`

## Telemetry Payload

Topic:

```text
pv/v1/{tenant_id}/{site_id}/{device_id}/telemetry/raw
```

Payload:

```json
{
  "message_id": "01JQ8C2K4V8CMV0R6QJ4Y5T6A2",
  "sent_at": "2026-04-07T09:15:03Z",
  "sample_window_ms": 5000,
  "seq": 18273,
  "profile_key": "deye_hybrid_1p_lv",
  "firmware_version": "0.1.0",
  "connectivity": {
    "wifi_rssi_dbm": -59,
    "uptime_s": 128300
  },
  "metrics": {
    "battery.soc_pct": 78,
    "battery.power_w": -840,
    "battery.voltage_v": 52.61,
    "grid.power_w": -520,
    "grid.voltage_v": 230.4,
    "grid.frequency_hz": 49.98,
    "load.power_w": 1840,
    "generator.running": false,
    "device.running_status": "normal"
  }
}
```

Current implementation bridge:

- the repository now includes `POST /v1/devices/{deviceId}/telemetry` as an HTTP ingest path for ESP32 firmware and local bridge services
- a broker worker can map the MQTT `metrics` object into the HTTP/API array form without changing metric keys
- this lets the backend persist raw telemetry now while MQTT broker wiring is still being completed
- `apps/api/src/mqtt-worker.ts` now implements that bridge locally by subscribing to `pv/v1/+/+/+/telemetry/raw`

## State Snapshot Payload

Topic:

```text
pv/v1/{tenant_id}/{site_id}/{device_id}/telemetry/state
```

Payload:

```json
{
  "updated_at": "2026-04-07T09:15:03Z",
  "profile_key": "deye_hybrid_1p_lv",
  "state": {
    "battery.soc_pct": { "value": 78, "quality": "good" },
    "battery.power_w": { "value": -840, "quality": "good" },
    "grid.power_w": { "value": -520, "quality": "good" },
    "load.power_w": { "value": 1840, "quality": "good" },
    "device.running_status": { "value": "normal", "quality": "good" }
  }
}
```

## Status Event Payload

Topic:

```text
pv/v1/{tenant_id}/{site_id}/{device_id}/event/status
```

Payload:

```json
{
  "status": "online",
  "reported_at": "2026-04-07T09:15:05Z",
  "details": {
    "boot_reason": "power_on",
    "network": "wifi",
    "profile_key": "deye_hybrid_1p_lv"
  }
}
```

## Fault Event Payload

Topic:

```text
pv/v1/{tenant_id}/{site_id}/{device_id}/event/fault
```

Payload:

```json
{
  "reported_at": "2026-04-07T09:16:21Z",
  "severity": "warning",
  "code": "device.alarm_text",
  "title": "Meter communication failure",
  "details": {
    "raw_register": 101,
    "source": "inverter"
  }
}
```

## Command Request Payload

Topic:

```text
pv/v1/{tenant_id}/{site_id}/{device_id}/command/request
```

Payload:

```json
{
  "command_id": "01JQ8C5VJ4N3ZBXWW4NW96Z3Q5",
  "requested_at": "2026-04-07T09:20:00Z",
  "requested_by": {
    "type": "user",
    "id": "usr_01JQ8BWF4Y8B0RW87R6X18TV85"
  },
  "kind": "set_control",
  "target_key": "work_mode.system",
  "target_value": "Zero Export To Load",
  "expected_value_type": "enum",
  "expires_at": "2026-04-07T09:20:45Z",
  "safety": {
    "policy_version": "2026-04-01",
    "require_local_validation": true
  }
}
```

## Command Ack Payload

Topic:

```text
pv/v1/{tenant_id}/{site_id}/{device_id}/command/ack
```

Payload:

```json
{
  "command_id": "01JQ8C5VJ4N3ZBXWW4NW96Z3Q5",
  "ack_at": "2026-04-07T09:20:01Z",
  "accepted": true,
  "device_time": "2026-04-07T09:20:01Z",
  "reason": null
}
```

## Command Result Payload

Topic:

```text
pv/v1/{tenant_id}/{site_id}/{device_id}/command/result
```

Payload:

```json
{
  "command_id": "01JQ8C5VJ4N3ZBXWW4NW96Z3Q5",
  "finished_at": "2026-04-07T09:20:02Z",
  "status": "applied",
  "target_key": "work_mode.system",
  "previous_value": "Selling First",
  "new_value": "Zero Export To Load",
  "register_writes": [
    { "address": 244, "value": 1 }
  ],
  "reason": null
}
```

## OTA Request Payload

Topic:

```text
pv/v1/{tenant_id}/{site_id}/{device_id}/ota/request
```

Payload:

```json
{
  "rollout_id": "roll_01JQ8C8F1JQKP8M7FQ3K7H3D7E",
  "release_version": "0.2.0",
  "manifest_url": "https://downloads.example.com/fw/deye-agent-0.2.0.json",
  "sha256": "b34df40d6ef9b0f8e867d241f1d0e7ec5dd7a7f3be8066ef1c949c7f7d87d56c",
  "signature": "base64-encoded-signature"
}
```

## Provision Claim Payload

Topic:

```text
pv/v1/{tenant_id}/{site_id}/{device_id}/provision/claim
```

Payload:

```json
{
  "claim_code": "8J9K-22R4",
  "serial_no": "DYE12345678",
  "hardware_rev": "waveshare-esp32-s3-rs485-can",
  "firmware_version": "0.1.0",
  "profile_key": "deye_hybrid_1p_lv"
}
```

## Device Validation Rules

- reject unknown `profile_key` values
- reject telemetry payloads older than a configured skew threshold
- reject commands whose `target_key` is not in the assigned profile
- reject commands with mismatched `expected_value_type`
- reject write commands that violate device-local safety rules

## Historical Charting Support

To support web dashboards with retrospective charts, devices should publish the same canonical metric keys consistently over time for:

- solar production
- grid flow
- load consumption
- inverter AC and DC temperatures
- PV string voltages
- battery SoC and battery voltage

The broker contract does not need separate chart topics; historical views are produced from stored telemetry samples and rollups.

## Topic Naming for Shared Fleet Events

If a shared ops feed is needed, bridge device topics into internal service topics rather than broadening device ACLs.

Examples:

```text
internal/v1/alerts/opened
internal/v1/alerts/resolved
internal/v1/commands/timeout
internal/v1/devices/offline
```
