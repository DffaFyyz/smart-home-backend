# Smart Home API Contract

Local base URL: `http://127.0.0.1:8000`. Device IDs and MQTT payloads are
case-sensitive. Browser clients use REST and Socket.IO; they do not need broker
credentials.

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

## Voice

### `GET /api/voice/health`

HTTP `200`: `{"msg":"success","data":{"reachable":true,"modelReady":true,"modelStatus":"ready"}}`.
The model status mirrors Python: `ready`, `loading`, or `unavailable`.
Only `ready` sets `modelReady` to `true`. A connection failure (`503`) or
timeout (`504`) includes `data: {"reachable":false,"modelReady":false,"modelStatus":"unreachable"}`.
An unexpected or invalid upstream health response returns `502`.
The separate `/api/health` response is unchanged.

### `POST /api/voice/command`

```sh
curl -i -F 'audio=@./close-door.webm;type=audio/webm' \
  http://127.0.0.1:8000/api/voice/command
```

Send exactly one non-empty file in multipart field `audio`. The maximum
file size is 5 MiB, and Python accepts up to 10 seconds of decoded audio.
Supported formats are WAV, WebM/Opus, Ogg/Opus, and MP4/AAC. Express checks
the declared MIME type and accepts `application/octet-stream` for unlabeled
recordings. Python checks the actual file and codec. Audio and transcripts
are not stored.

HTTP `202`:

```json
{
  "msg": "success",
  "data": {
    "transcription": "Close the door.",
    "command": { "device": "door", "action": "CLOSE" },
    "source": "voice",
    "status": "pending_device_confirmation"
  }
}
```

Allowed actions are `ON` and `OFF` for `light` and `fan`, and `OPEN` and
`CLOSE` for `door`. `202` acknowledges acceptance for MQTT delivery.
Check the existing device state endpoint for confirmation and the reported
state (`CLOSED` for a door close).

HTTP `200` when Python recognizes no supported command:

```json
{
  "msg": "success",
  "data": {
    "transcription": "Hello, how are you?",
    "command": null,
    "status": "no_command"
  }
}
```

Silence has the same shape with `transcription: ""`. Repeated and compound
commands also return `no_command` when Python returns `command: null`.
No command is published for these outcomes or invalid recognition results.

| Status | Voice command error |
| --- | --- |
| `400` | Missing/empty audio, malformed multipart, or more than one file. |
| `409` | Speech service busy or the device already has a pending command. |
| `413` | Audio upload or decoded duration exceeds the limit. |
| `415` | Unsupported declared audio type, decoded format, or codec. |
| `422` | Corrupted file or no decodable audio. |
| `502` | Speech service failure, invalid response, unsupported recognized command, or MQTT publish failure. |
| `503` | Speech service unreachable, model not ready, or MQTT broker disconnected. |
| `504` | Speech service request timed out. |
| `500` | Unexpected Express error. |

Errors after a valid command reaches the device service preserve the
recognition result in `data`. Speech or upload errors have no such data.
For example, HTTP `503` when MQTT is disconnected:

```json
{
  "status": "error",
  "msg": "MQTT broker is disconnected",
  "data": {
    "transcription": "Close the door.",
    "command": { "device": "door", "action": "CLOSE" },
    "source": "voice",
    "status": "execution_failed"
  }
}
```

If the MQTT publish fails, delivery may be uncertain. Express does not
retry transcription requests or device commands.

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

## Socket.IO

Connect a Socket.IO v4 client to `http://127.0.0.1:8000` (the server origin,
without `/api`) using the default `/socket.io/` path. HTTP polling and
WebSocket are enabled. Browser origins must match `CORS_ORIGINS` exactly
on both transports. Requests with no `Origin` header are accepted for
same-origin and local tooling. The server has no client command events.

The types below describe JSON on the wire. `DeviceReport` is the `data` object
under [Device State](#device-state) and `SensorReadings` is the `data` object
under [Sensors](#sensors). Timestamps are ISO 8601 strings or `null` as in REST.

```ts
type Revision = { instanceId: string; revision: number };
type MqttStatus = { connected: boolean };
type SensorUpdate = {
  [Sensor in keyof SensorReadings]: {
    sensor: Sensor;
    reading: SensorReadings[Sensor];
  };
}[keyof SensorReadings];

interface ServerEvents {
  "system:snapshot": (event: Revision & {
    devices: DeviceReport[];
    sensors: SensorReadings;
    mqtt: MqttStatus;
  }) => void;
  "device:updated": (event: Revision & { device: DeviceReport }) => void;
  "sensor:updated": (event: Revision & SensorUpdate) => void;
  "mqtt:status": (event: Revision & { mqtt: MqttStatus }) => void;
}
```

| Event | When sent |
| --- | --- |
| `system:snapshot` | Once to each newly connected or reconnected socket. Contains current device and command state, sensors, and broker connectivity. Unknown values remain `null`. |
| `device:updated` | A stored state or report timestamp changes, a command becomes pending, is confirmed or times out, or a failed publish clears `lastCommand`. |
| `sensor:updated` | A valid stored reading or timestamp changes. Zero is a valid reading; invalid payloads do not emit. |
| `mqtt:status` | The same `connected` boolean as `/api/health` changes. Disconnect, reconnect attempts, and connection errors remain `false` until connected. Last reported data is kept. |

Pending tracking starts before MQTT publication. A live matching report can
therefore lead to a `confirmed` event before HTTP `202` reaches the caller.
After five seconds without a matching live report, a successful publish is
marked `timeout`. Retained and late reports can update the reported state;
they cannot confirm the command. MQTT has no command IDs, and the `lastCommand`
record is only the latest command for that device. Socket.IO does not improve
MQTT delivery guarantees. Voice transcriptions stay in the originating HTTP
response.

### Ordering and React integration

- `instanceId` identifies the running backend. `revision` starts at `0` and
  increases by one per broadcast across all update types. The initial
  snapshot shares the current revision and does not increment it. It is
  captured and sent synchronously, before later updates for that connection.
- In Phase 4.4.2, register all listeners before connecting. Replace monitored
  state from the new connection's snapshot; apply newer updates for that
  instance in revision order. Ignore stale or duplicate events and discard
  callbacks from a previous connection. After restart, accept the fresh
  snapshot and reset the revision baseline for the new `instanceId`.
- Events are not replayed after a disconnect. Resume REST polling while
  disconnected or unsynchronized, and use the fresh snapshot on reconnection
  or after a revision gap. Stop or disregard in-flight REST polling results
  when the socket snapshot takes over: REST responses do not carry a socket
  revision. Keep REST for commands, voice uploads, health, and recovery.
- Socket connectivity and broker connectivity are separate. Broker
  connectivity does not prove the ESP32 is online. This service is
  unauthenticated; the origin allowlist is not an access control mechanism.

See the [README](README.md#socketio) for a local test client.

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
