# Device Onboarding

This document defines the recommended first-boot flow for shipping an ESP32 gateway to an installer or end customer and bringing it online in the standalone platform.

## Goal

The onboarding flow should take a device from:

- unboxed hardware
- wired to RS485 and powered on
- connected to local Wi-Fi
- claimed into a tenant and site
- visible in the cloud dashboard

## Recommended Roles

- `admin`
  - creates the tenant and site
  - generates a claim code for the shipped device
- `installer`
  - wires RS485 and powers the ESP32
  - joins the local setup access point
  - enters Wi-Fi and claim code
  - validates RS485 reads locally
- `device`
  - stores Wi-Fi and claim settings
  - calls the backend claim endpoint
  - starts publishing telemetry with its assigned scope
- `platform`
  - validates the claim code
  - binds the device to the correct site
  - exposes telemetry and OTA state in the dashboard

## Installer Journey

1. Admin creates the tenant and site in the web app.
2. Admin opens `Admin -> Claim Device` and generates a claim code for a `device_id`.
3. Installer mounts the ESP32 gateway and connects RS485 to the inverter.
4. Installer powers on the gateway.
5. Gateway boots into setup AP mode if Wi-Fi is not configured.
6. Installer joins the setup SSID and opens the local web page.
7. Installer enters:
   - Wi-Fi SSID and password
   - cloud base URL
   - claim code
8. Installer checks RS485 debug values to confirm inverter communication.
9. Installer presses `Claim Device`.
10. Backend validates the claim code and assigns the device to the target site.
11. Gateway stores claimed tenant/site scope locally.
12. Gateway starts publishing telemetry to the platform.
13. Admin dashboard shows the device online.

## Sequence Diagram

```mermaid
sequenceDiagram
    actor Admin
    actor Installer
    participant Web as Admin Web
    participant API as Platform API
    participant ESP as ESP32 Gateway
    participant INV as Deye Inverter
    participant MQTT as MQTT Broker

    Admin->>Web: Create tenant and site
    Web->>API: POST /v1/admin/tenants
    Web->>API: POST /v1/admin/sites

    Admin->>Web: Generate device claim code
    Web->>API: POST /v1/admin/device-claims
    API-->>Web: claim_code + device assignment

    Installer->>INV: Wire RS485
    Installer->>ESP: Power on
    ESP-->>Installer: Setup AP available
    Installer->>ESP: Open local web UI
    Installer->>ESP: Save Wi-Fi + cloud URL + claim code

    ESP->>INV: Read RS485 registers
    INV-->>ESP: Telemetry data
    ESP-->>Installer: Local debug values visible

    Installer->>ESP: Press Claim Device
    ESP->>API: POST /v1/provision/claim
    API-->>ESP: tenant/site/profile assignment
    ESP->>MQTT: Connect and publish telemetry
    MQTT->>API: Telemetry consumer ingest
    API-->>Web: Device appears online
```

## Current Repository Support

The current codebase now supports these steps directly:

- admin can generate claim codes in the web UI
- admin can set claim expiry, cancel pending claims, and hand off a QR-ready setup payload
- QR payload now opens an installer page in the cloud web app and can forward prefilled values to `http://192.168.4.1`
- platform API can validate a provision claim and attach the device to a site
- ESP32 local UI can store a claim code and call the provision claim endpoint
- ESP32 stores claimed tenant/site scope in NVS
- MQTT topic scope can switch to the claimed tenant/site values at runtime

## Operational Notes

- use one `device_id` per physical gateway
- print the `device_id` on the hardware label or QR sticker
- keep `claim_code` short-lived in ops workflows and cancel any unused claims after installation windows close
- treat the cloud base URL as the same root used for OTA and provisioning
- the local ESP32 setup page can be opened with query params such as `claimCode`, `deviceLabel`, and `otaBaseUrl` for prefilled onboarding
- local RS485 debug should be considered mandatory before pressing `Claim Device`

## Failure Cases

- Wi-Fi connects but RS485 is wired incorrectly
- claim code is wrong or already used
- device claims successfully but cloud broker is unreachable
- device has not yet published telemetry after claim
- admin generated a claim for the wrong site

## Recommended Future Hardening

- let the installer page verify cloud reachability and last-seen device state after claim
- allow broker URL and auth credentials to be returned from `/v1/provision/claim`
- add signed bootstrap credentials for device identity
