# Smart Home Backend

Express and TypeScript API for the Deep Learning-Based Voice-Controlled IoT
Smart Home System with Real-Time Web Monitoring and Control.

## Getting Started

Use Node.js 24 and npm. From the backend repository root:

```sh
npm ci
cp .env.example .env
npm run dev
```

The server starts at `http://localhost:8000`. Set `PORT` in `.env` to change the
port. Set `CORS_ORIGINS` to a comma-separated list of frontend origins, such as
`http://localhost:5173`, without trailing slashes. Keep `.env` local.

## MQTT Configuration

| Variable | Value |
| --- | --- |
| `MQTT_BROKER_URL` | Broker URL. Defaults to `mqtt://127.0.0.1:1883`. |
| `MQTT_USERNAME` | Broker username, such as `iotuser` for the existing setup. Leave blank for anonymous access. |
| `MQTT_PASSWORD` | Broker password. Leave blank for anonymous access. |

To test with the existing system:

1. In the Python/ESP32 project directory, start Mosquitto if it isn't running:
   `mosquitto -c mosquitto-lan.conf -v`.
2. In this backend's `.env`, enter the same MQTT username and password you use
   for Whisper and Wokwi. Start the backend with `npm run dev` and look for
   `MQTT connected` and `MQTT subscribed`.
3. Start Wokwi and wait for `MQTT connected!` in its serial output. Start
   `.venv/bin/python voice_mqtt.py` from the Python/ESP32 project directory.
4. Say “Turn on the light,” “Turn on the fan,” or “Open the door.” Check the
   backend terminal for the corresponding `home/.../state` messages. Wokwi
   also reports temperature and humidity periodically and motion when the
   PIR sensor changes.
5. To check reconnection, stop Mosquitto and call the health endpoint. It
   should still return HTTP `200` with `mqtt.connected: false`. Restart
   Mosquitto and check that `mqtt.connected` returns to `true` and incoming
   state and sensor messages appear again.

## Health Check

```sh
curl http://localhost:8000/api/health
```

`GET /api/health` returns HTTP `200` with `status: "ok"`, the server uptime in
seconds, an ISO timestamp, and `mqtt.connected` (`true` or `false`). The
endpoint stays available when the broker is offline.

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
├── middleware/errorMiddleware.ts
├── routes/routes.ts
├── utils/appError.ts
└── index.ts
```

`index.ts` configures Express and mounts the API router under `/api`. The health
check lives in the router, as in the HIMTI backend.
