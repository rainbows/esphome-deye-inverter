# ESPHome Deye Inverter

<!--
Copyright 2025 Lewa-Reka <lewareka.yt@gmail.com>

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
-->

![Maintenance](https://img.shields.io/maintenance/yes/2026?style=for-the-badge)
![GitHub Actions Workflow Status](https://img.shields.io/github/actions/workflow/status/lewa-reka/esphome-deye-inverter/build-ci.yaml?style=for-the-badge)
![GitHub License](https://img.shields.io/github/license/lewa-reka/esphome-deye-inverter?style=for-the-badge)
![GitHub commit activity](https://img.shields.io/github/commit-activity/y/lewa-reka/esphome-deye-inverter?style=for-the-badge)

An ESPHome-based solution for monitoring and controlling Deye photovoltaic inverters via Modbus RTU communication. This project provides comprehensive integration with Home Assistant, enabling real-time monitoring and control of solar power systems.

Installation & Presentation: https://youtu.be/iJjsA_MzmnE [PL]

## 📚 Documentation

- **[Supported Devices](docs/SUPPORTED_DEVICES.md)**: List of supported inverters and specific configurations.
- **[Features & Capabilities](docs/FEATURES.md)**: Detailed overview of features, safety mechanisms, and monitoring capabilities.
- **[Installation Guide](docs/INSTALLATION.md)**: Hardware requirements, wiring diagrams, and step-by-step installation instructions.
- **[Configuration](docs/CONFIGURATION.md)**: Configuration options, parameters, and update instructions.
- **[Troubleshooting](docs/TROUBLESHOOTING.md)**: Common issues and solutions.
- **[Platform Architecture](docs/architecture/README.md)**: Production-ready edge-to-cloud architecture, MQTT contracts, API blueprint, and database schema for a standalone service.
- **[Device Onboarding](docs/architecture/DEVICE_ONBOARDING.md)**: Installer-first setup flow from first boot to claimed and online gateway.
- **[Contributing](docs/CONTRIBUTING.md)**: Guidelines for contributing to the project.

## 🧪 Standalone Platform Dev Runtime

This repository now also contains a standalone web + API prototype backed by a real PostgreSQL server for local development.

- main config file: [deye.config.json](deye.config.json)
- backend, MQTT consumer, and web dev server now read defaults from that single file
- `.env` values remain optional overrides when you need machine-specific secrets or ports

- start the database: `npm run db:up`
- start the broker: `npm run broker:up`
- start both services: `npm run infra:up`
- start the containerized web + api + database stack: `npm run stack:up`
- start the full containerized stack with broker + MQTT worker: `npm run stack:iot:up`
- inspect the containerized stack status: `npm run stack:ps`
- inspect the full stack status: `npm run stack:iot:ps`
- stop the containerized stack: `npm run stack:down`
- stop the full IoT stack: `npm run stack:iot:down`
- tail the stack logs: `npm run stack:logs`
- tail the full stack logs: `npm run stack:iot:logs`
- run an end-to-end MQTT smoke test against the full stack: `npm run smoke:iot`
- start the API: `npm run dev:api`
- start the MQTT consumer: `npm run dev:mqtt`
- start the web UI: `npm run dev:web`
- `DATABASE_MODE=postgres` is the default runtime, and `DATABASE_MODE=memory` remains available as a fallback if Docker is not running yet
- default database URL: `postgresql://postgres:postgres@127.0.0.1:5432/deye_platform`
- default MQTT URL: `mqtt://127.0.0.1:1883`
- web login now supports email/password plus Google Identity Services
- set `GOOGLE_CLIENT_ID` for backend token verification and `VITE_GOOGLE_CLIENT_ID` for the browser sign-in button if you want Google login enabled
- demo local admin account: `admin@example.com` / `password123`
- the admin workspace now has dedicated pages for `Create Tenant`, `Create Site`, `Claim Device`, and `Firmware Deploy`
- the Docker `web` container serves the built React app on `http://127.0.0.1:4173` and reverse-proxies `/v1` plus `/health` to the API container
- `npm run stack:up` starts the core services only: `postgres`, `api`, `web`
- `npm run stack:iot:up` adds the optional ingest profile: `emqx` and `mqtt-worker`
- `npm run smoke:iot` publishes a sample telemetry payload to MQTT and verifies that the worker updates device state plus historical data through the API
- runtime env files such as `.env`, `.env.production`, and `deploy/production.env` are gitignored so secrets stay outside repository history
- staging and production env templates now live under [deploy/staging.env.example](deploy/staging.env.example) and [deploy/production.env.example](deploy/production.env.example)
- a production-oriented compose file now lives at [docker-compose.production.yml](docker-compose.production.yml)
- production defaults are now aligned for Nginx Proxy Manager style deployments:
- web: `8280`
- mqtt: `8281`
- emqx dashboard: `8283`
- deploy shortcuts:
- `npm run deploy:prod`
- `npm run deploy:prod:ps`
- `npm run deploy:prod:logs`
- `npm run deploy:prod:down`
- copy settings from [.env.example](.env.example) if you want to override connection details
- CI now runs a Docker stack smoke workflow at [.github/workflows/platform-stack-smoke.yml](.github/workflows/platform-stack-smoke.yml) to verify `MQTT -> worker -> DB -> API`

## 🔧 ESP32 Firmware

A standalone ESP-IDF firmware scaffold now lives in [apps/firmware/esp32](apps/firmware/esp32).

- regenerate the compiled register catalog from the YAML source of truth: `npm run firmware:generate-profile`
- sync firmware default board/cloud settings from [deye.config.json](deye.config.json): `npm run firmware:sync-config`
- generated profile artifacts land in `apps/firmware/esp32/main/generated`
- the scaffold already includes profile lookup helpers, contiguous Modbus batch planning, Modbus RTU/UART transport helpers, raw register decoders, a login-protected local Wi-Fi/debug web UI with OTA controls, MQTT raw/state/status publishing, a command consumer with safe single-register writes plus contract-aware validation, and OTA client hooks for backend-managed firmware rollouts
- firmware still has two special files that stay separate from the root config:
- [sdkconfig.defaults](apps/firmware/esp32/sdkconfig.defaults) for ESP-IDF build options
- [partitions.csv](apps/firmware/esp32/partitions.csv) for OTA/storage flash layout

## 🎨 Home Assistant Visualization Examples

The integration works seamlessly with the **[Sunsynk Power Flow Card](https://github.com/slipx06/sunsynk-power-flow-card)** by [slipx06](https://github.com/slipx06), providing an elegant visualization of energy flow in your photovoltaic system. Below are example card configurations available for 3-phase inverters:

![Sunsynk Power Flow Card Examples](docs/examples/img/card_3p_all.png)

### Card Styles:

- **[Example 1: Full Style (Modern)](docs/examples/SUNSYNK_POWER_FLOW_CARD.md#example-1-full-style-modern---3-phase)** - Modern style with large fonts, ideal for standard dashboard views
- **[Example 2: Compact Style](docs/examples/SUNSYNK_POWER_FLOW_CARD.md#example-2-compact-style---3-phase)** - Compact style that saves space, featuring a Deye-style inverter icon
- **[Example 3: Wide Style with Dual Battery](docs/examples/SUNSYNK_POWER_FLOW_CARD.md#example-3-wide-style-with-dual-battery---3-phase)** - Wide style with dual battery support, perfect for wider dashboard layouts (tablets, desktops)

Detailed installation instructions and full configurations can be found in the [examples documentation](docs/examples/SUNSYNK_POWER_FLOW_CARD.md)

## 📄 License

This project is licensed under the Apache License 2.0 - see the [LICENSE](LICENSE) file for details.

### Copyright Notice

```
Copyright 2025 Lewa-Reka <lewareka.yt@gmail.com>

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

### Third-Party Components

This project uses ESPHome and related components. Please refer to the [NOTICE](NOTICE) file for additional license information.

## 🙏 Acknowledgments

- [Solarman Stick Logger by David Rapan](https://github.com/davidrapan/ha-solarman) and [pilipphenkel](https://github.com/philipphenkel/esphome-config) for inspirations
- [Sunsynk Power Flow Card by slipx06](https://github.com/slipx06/sunsynk-power-flow-card) for the excellent visualization card
- [ESPHome Team](https://esphome.io/) for the excellent home automation platform
- [Home Assistant Community](https://community.home-assistant.io/) for continuous support and inspiration
- All contributors and testers who helped improve this integration

## 📞 Support

- **GitHub Issues**: [Report bugs or request features](https://github.com/Lewa-Reka/esphome-deye-inverter/issues)
- **Discussions**: [GitHub Discussions](https://github.com/Lewa-Reka/esphome-deye-inverter/discussions) for questions and community support
- **Home Assistant Community**: [ESPHome section](https://community.home-assistant.io/c/esphome/) for general ESPHome help

## 🔗 Related Projects

- [HA-Solarman](https://github.com/davidrapan/ha-solarman) - Alternative WiFi stick integration
- [Sunsynk Power Flow Card](https://github.com/slipx06/sunsynk-power-flow-card) - Home Assistant card for visualizing solar power flow
- [ESPHome Official Docs](https://esphome.io/) - ESPHome documentation

---

**⚠️ Disclaimer**: This project is not officially affiliated with Deye. Use at your own risk and ensure compliance with local electrical codes and regulations. Always consult with a qualified electrician for installation and safety verification. The authors are not responsible for any damage to equipment or injury resulting from the use of this software.
