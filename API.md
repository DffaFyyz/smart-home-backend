# Smart Home API Contract

Local base URL: `http://127.0.0.1:8000`. Device IDs and MQTT payloads are
case-sensitive. The browser uses HTTP; it does not need broker credentials.

## Health

`GET /api/health` returns HTTP `200` with `status: "ok"`, numeric `uptime`
in seconds, ISO 8601 `timestamp`, and `mqtt: {"connected": true}` or
`{"connected": false}`. The MQTT flag describes the backend's connection to
the broker, not whether the ESP32 is online or the subscriptions succeeded.

## Device State

`GET /api/devices/:device/state` returns one device record. The existing
`GET /api/devices/:device` route is an alias with the same response. `GET
/api/devices` returns the same envelope with `data` as an array containing
`light`, `fan`, and `door`.

Example `GET /api/devices/door/state` response, HTTP `200`:

```json
{
  "msg": "success",
  "data": {
    "id": "door",
    "lastReportedState": "CLOSED",
    "lastUpdatedAt": "2026-12-08T10:00:01.000Z",
    "lastCommand": {
      "action": "CLOSE",
      "expectedState": "CLOSED",
      "requestedAt": "2026-12-08T10:00:00.000Z",
      "status": "confirmed"
    }
  },
  "mqtt": { "connected": true }
}
```

`lastReportedState` is `ON` or `OFF` for light and fan, and `OPEN` or
`CLOSED` for the door. Both `lastReportedState` and `lastUpdatedAt` are `null`
until a valid report arrives. The timestamp records when the backend received
the report, including retained messages. Readings remain available offline,
but even when connected the API cannot verify the current physical state.

`lastCommand` is `null` when there is no tracked HTTP command. Otherwise its
status is one of:

| Status | Meaning |
| --- | --- |
| `pending_device_confirmation` | A request is in progress or waiting for a matching report. |
| `confirmed` | A matching, non-retained state arrived within five seconds of the request. |
| `timeout` | No matching report arrived in time. The device may still have executed the command. |

An already matching cached state does not confirm a new command. A late
report can update `lastReportedState` without changing a timed-out command.
Confirmation is best effort because the firmware does not include command IDs.
Only the latest tracked command is exposed; no command history survives a
backend restart.

## Device Commands

```sh
curl -i -X POST http://127.0.0.1:8000/api/devices/light/command \
  -H 'Content-Type: application/json' \
  -d '{"action":"ON","source":"dashboard"}'
```

Both string fields are required. Sources are `dashboard` and `voice`.
Actions are `ON`/`OFF` for light and fan, and `OPEN`/`CLOSE` for the door.
The command for closing a door is `CLOSE`; its expected report is `CLOSED`.

HTTP `202` response:

```json
{
  "msg": "success",
  "data": {
    "device": "light",
    "action": "ON",
    "source": "dashboard",
    "status": "pending_device_confirmation"
  }
}
```

`202` means the MQTT publish was accepted for delivery. It does not imply
broker or device acknowledgement. Wait for a state report instead of updating
the displayed device state from this response.

## Sensors

`GET /api/sensors` returns HTTP `200`:

```json
{
  "msg": "success",
  "data": {
    "temperature": { "value": 24.5, "lastUpdatedAt": "2026-12-08T10:00:00.000Z" },
    "humidity": { "value": 41.2, "lastUpdatedAt": "2026-12-08T10:00:00.000Z" },
    "motion": { "value": "CLEAR", "lastUpdatedAt": "2026-12-08T10:00:02.000Z" }
  },
  "mqtt": { "connected": true }
}
```

Temperature is a number in Celsius, humidity is a numeric percentage
(0–100), and motion is `DETECTED` or `CLEAR`. Each sensor's `value` and
`lastUpdatedAt` are independently `null` until its first valid reading.
Invalid MQTT messages do not overwrite a valid reading or timestamp.

## HTTP Errors

Errors use `{"status":"fail","msg":"..."}` for `4xx` and
`{"status":"error","msg":"..."}` for `5xx`. Use the HTTP status for control
flow; `msg` is human-readable.

| Status | When it occurs |
| --- | --- |
| `400` | Missing, malformed, or invalid command body, action, or source. |
| `404` | Unknown device or route. |
| `409` | Another command for the device is still pending. |
| `413` / `415` | JSON body exceeds the parser's limit or uses an unsupported charset or encoding. |
| `502` | MQTT publish failed or did not finish within five seconds. Delivery may be uncertain. |
| `503` | Broker disconnected when a new command was checked; the command was not queued. |
| `500` | Unexpected server error. |

Example HTTP `409`: `{"status":"fail","msg":"Device already has a pending command"}`.

## React Polling

- Start by fetching `/api/health`, `/api/devices`, and `/api/sensors` in
  parallel. Repeat at a modest interval, such as every two seconds. Prevent
  overlapping polls and stop them when the view unmounts.
- After `202`, poll the device state or wait for the next device-list poll.
  Show pending, confirmed, or timeout using `lastCommand.status`. Disable
  another command on that device while pending and handle `409` if another
  client sent one first.
- Display `null` as unknown. When `mqtt.connected` is false, keep the last
  reported values visible and label them as offline. Use `lastUpdatedAt` to
  show report age; an old device timestamp does not by itself mean failure,
  because device state reports are event-driven.
- Use `http://localhost:5173` as the local React origin or configure the exact
  origin in `CORS_ORIGINS`. A cross-origin JSON POST is preflighted; the
  client should send `Content-Type: application/json`.
