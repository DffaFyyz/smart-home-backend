# Smart Home Backend

Express and TypeScript API for the Deep Learning-Based Voice-Controlled IoT
Smart Home System with Real-Time Web Monitoring and Control.

The backend sends device commands through Mosquitto and exposes the latest
ESP32/Wokwi reports to the dashboard over REST. It uses Node.js, Express 5,
TypeScript, MQTT.js, and dotenv. Readings and command status are kept in memory.

## Getting Started

Use Node.js 24 and npm. From the backend repository root:

```sh
npm ci
cp .env.example .env
npm run dev
```

The API listens on `http://127.0.0.1:8000` by default. You can run it without
Mosquitto to develop against unknown readings and the offline status.

## Environment

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | HTTP bind address. Change only for intentional remote access on a trusted network. |
| `PORT` | `8000` | HTTP port. |
| `CORS_ORIGINS` | `http://localhost:5173` | Comma-separated exact browser origins, without paths or trailing slashes. |
| `MQTT_BROKER_URL` | `mqtt://127.0.0.1:1883` | MQTT 5 broker URL. |
| `MQTT_USERNAME` | Unset | Required only if the broker requires a login. |
| `MQTT_PASSWORD` | Unset | Required only if the broker requires a password. |

Keep credentials in the ignored `.env` or injected environment variables.
Use `MQTT_USERNAME` and `MQTT_PASSWORD` rather than embedding credentials in
the URL. The HTTP API has no authentication; CORS only controls browser access.

## MQTT Contract

| Direction | Topic | Plain-text payload |
| --- | --- | --- |
| Publish | `home/light/set`, `home/fan/set` | `ON` or `OFF` |
| Publish | `home/door/set` | `OPEN` or `CLOSE` |
| Subscribe | `home/light/state`, `home/fan/state` | `ON` or `OFF` |
| Subscribe | `home/door/state` | `OPEN` or `CLOSED` |
| Subscribe | `home/sensors/temperature` | Finite decimal number in Celsius |
| Subscribe | `home/sensors/humidity` | Finite decimal percentage from 0 to 100 |
| Subscribe | `home/sensors/motion` | `DETECTED` or `CLEAR` |

HTTP commands publish at QoS 0 without retaining or queuing messages while
offline. The backend resubscribes after reconnecting. It uses MQTT 5 to
preserve retain flags so retained reports can populate the cache without
confirming a command.

## HTTP API

| Method | Endpoint | Response |
| --- | --- | --- |
| `GET` | `/api/health` | Server uptime and MQTT connection status |
| `GET` | `/api/devices` | All devices and their last reported states |
| `GET` | `/api/devices/:device/state` | One device's state and last command |
| `GET` | `/api/devices/:device` | Compatibility alias for the device state endpoint |
| `POST` | `/api/devices/:device/command` | `202` with pending device confirmation |
| `GET` | `/api/sensors` | Latest temperature, humidity, and motion |

Check startup with `curl http://127.0.0.1:8000/api/health`:

```json
{
  "status": "ok",
  "uptime": 12.5,
  "timestamp": "2026-12-08T10:00:00.000Z",
  "mqtt": { "connected": true }
}
```

Use [API.md](API.md) as the integration reference for JSON request and response
examples, HTTP errors, polling, and state and command semantics. For React,
set the dashboard's API base URL to `http://127.0.0.1:8000` locally and add
the dashboard's origin to `CORS_ORIGINS` if it differs from the default.

Python currently publishes directly to MQTT. In a later phase, Python can
send the parsed command to the same HTTP endpoint with `"source": "voice"`
and use the device state endpoint to check confirmation. A `202` response
would mean accepted for delivery, not that the ESP32 executed the command.

## Local Testing with Mosquitto and Wokwi

1. In the Python/ESP32 project directory, run `mosquitto -c mosquitto-lan.conf -v`
   if the broker is not already running. Set the corresponding broker settings
   in this backend's `.env`, start `npm run dev`, and wait for `MQTT subscribed`.
2. Start Wokwi and wait for `MQTT connected!`. Send the light command from
   [API.md](API.md) in Postman (**Body → raw → JSON**) or with `curl`. Expect
   `202`. Check the green LED and poll `GET /api/devices/light/state` for `ON`
   and `confirmed`. Repeat for fan and door; command `CLOSE` expects `CLOSED`.
3. Change temperature/humidity or trigger the PIR in Wokwi, then call
   `GET /api/sensors`. Try a voice command through `voice_mqtt.py`; the device
   endpoint should reflect its state report without creating an HTTP command.
4. Stop Wokwi while keeping Mosquitto running. Send a command and immediately
   send it again: expect `202`, then `409`. After five seconds the device GET
   should show `timeout`.
5. Stop Mosquitto and check that GET endpoints still return `200` with the last
   reports and `mqtt.connected: false`. A new valid command with no outstanding
   command should return `503`. Restart Mosquitto, wait for `MQTT subscribed`,
   then confirm the backend receives new Wokwi reports again.

To see initial `null` values, start the backend with a fresh broker that has
no retained messages and leave Wokwi stopped.

## Build and Run

```sh
npm run build
npm start
```

## Project Structure

```text
src/
├── config/cors.ts
├── config/mqtt.ts
├── features/devices/
│   ├── deviceController.ts
│   ├── deviceRoutes.ts
│   └── deviceService.ts
├── features/sensors/
│   ├── sensorController.ts
│   ├── sensorRoutes.ts
│   └── sensorService.ts
├── middleware/errorMiddleware.ts
├── routes/routes.ts
├── utils/appError.ts
└── index.ts
```

`index.ts` configures Express and mounts the API router under `/api`. The health
check lives in the router, as in the HIMTI backend.
