# Deploy Runtime Notes

## Core Local Stack

- `npm run stack:up`
- exposes `web` on `http://127.0.0.1:4173`
- exposes `api` on `http://127.0.0.1:4010`

## Full IoT Local Stack

- `npm run stack:iot:up`
- `npm run stack:iot:ps`
- adds `emqx` and `mqtt-worker`
- use `npm run smoke:iot` to publish a sample telemetry payload and verify end-to-end ingestion

## Production-Oriented Compose

- use `docker compose -f docker-compose.production.yml --env-file deploy/production.env.example up -d`
- copy `deploy/production.env.example` to `deploy/production.env` before real deployments
- set a real `POSTGRES_PASSWORD` before starting
- keep runtime env files outside git; the repository now ignores `deploy/*.env`
- `web` reverse-proxies `/v1` and `/health` to `api`, so the API does not need a public port

## Recommended Secrets

- `POSTGRES_PASSWORD`
- `GOOGLE_CLIENT_ID`
- `MQTT_TOPIC_FILTER`
- `MQTT_CLIENT_ID`

## CI Smoke Coverage

- `.github/workflows/platform-stack-smoke.yml` builds the project, boots the full Docker stack, and runs `npm run smoke:iot`
