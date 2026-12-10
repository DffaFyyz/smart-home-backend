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
| `409` | Another final transcription is pending, Python is busy, or the device already has a pending command. |
| `413` | Audio upload or decoded duration exceeds the limit. |
| `415` | Unsupported declared audio type, decoded format, or codec. |
| `422` | Corrupted file or no decodable audio. |
| `502` | Speech service failure, invalid response, unsupported recognized command, or MQTT publish failure. |
| `503` | Speech service unreachable, model not ready, or MQTT broker disconnected. |
| `504` | The final speech request or a partial it was waiting for timed out. |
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
same-origin and local tooling. Device commands still use REST.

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
MQTT delivery guarantees. Final voice transcriptions stay in the originating
HTTP response. Voice previews are private Socket.IO events and do not advance
the device and sensor revision.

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

### Voice streaming

Use the same Socket.IO connection. All four client events take a payload and a
Socket.IO acknowledgement callback. Calls without a callback are ignored.

| Client event | Payload | Successful acknowledgement |
| --- | --- | --- |
| `voice:start` | `{ format: "pcm_s16le_16000_mono" }` | `{ ok: true, sessionId }` |
| `voice:chunk` | `{ sessionId, sequence, pcm }` | `{ ok: true, sessionId, sequence }` |
| `voice:stop` | `{ sessionId }` | `{ ok: true, sessionId, drain }` |
| `voice:cancel` | `{ sessionId }` | `{ ok: true, sessionId }` |

The server creates a unique `sessionId`. Only the socket that started a session
can use it. This backend process supports one live session at a time, including
the drain after an explicit stop. Sessions do not resume after reconnect.

Send raw **mono, 16 kHz, signed 16-bit little-endian PCM** as a binary
`ArrayBuffer` or `Uint8Array` (a `Buffer` works in Node.js). Do not send WAV
headers, JSON arrays, base64, or MediaRecorder fragments as chunks. Send between
**2 and 16,000 bytes** per chunk in whole samples. Use consecutive integer
sequence numbers starting at `0`. An invalid chunk does not advance the
sequence. Check each acknowledgement before sending the next chunk. Deliver
the last chunk and receive its acknowledgement before sending `voice:stop`.
The server accepts no chunks after it processes stop or cancel.

The limit is **320,000 PCM bytes**, or **10 seconds** of audio. Each complete WAV
snapshot adds 44 bytes and stays below Python's **5 MiB** upload limit. A
session also expires after **3 seconds without an accepted chunk** or
**15 seconds from start**, whichever comes first. Cancel, disconnect, expiry,
and size-limit violations discard the buffer and timers. Nothing is stored on
disk.

| Server event | Payload | Behavior |
| --- | --- | --- |
| `voice:partial` | `{ sessionId, sequence, transcription, isFinal: false }` | A cumulative hypothesis, sent only to the owner. `sequence` is the last included chunk sequence. Empty text is valid. |
| `voice:error` | `{ sessionId, statusCode, msg, terminal }` | An inference error (`terminal: false`) or expiration (`terminal: true`), sent only to the owner. |

Replace the displayed preview for the current `sessionId` when its sequence is
newer. Ignore events for stopped, cancelled, or old sessions. Earlier words
can change in a later hypothesis. Only the existing
[`POST /api/voice/command`](#post-apivoicecommand) flow can execute a command.

Failed acknowledgements have the shape `{ ok: false, statusCode, msg }`.
`400` means invalid binary audio, `404` means absent, closed, or non-owned
session, `409` means the session slot is occupied or the chunk sequence is
wrong, and `415` means unsupported format. `413` closes the session for a chunk
or cumulative size limit violation. Expiration sends a terminal `408`.
Packets above Socket.IO's transport limit can disconnect before the backend
can acknowledge them.
Preview failures use `409` for Python busy, `503` for loading, unavailable or
unreachable speech, `504` for a timeout, and `502` for invalid or unexpected
upstream responses. Python audio validation errors retain their `4xx` codes.
When the transport fails and inference completion is unknown, further
previews for that recording are paused. Keep the completed audio available for
the REST flow.

#### Scheduling and final handoff

Express checks for new audio once per second, after at least **0.5 seconds**
has accumulated. It sends an immutable cumulative WAV snapshot to Python's
`POST /transcribe/partial` and keeps at most one partial HTTP request in flight.
If busy, it skips intermediate snapshots and uses the latest audio on a later
tick. It never retries the same snapshot. The partial deadline is
the smaller of `SPEECH_SERVICE_TIMEOUT_MS` and **3 seconds**.

`voice:stop` discards buffered audio immediately and waits for outstanding
partial work. The acknowledgement's `drain` is:

| `drain` | Meaning |
| --- | --- |
| `drained` | No outstanding Express partial remains, and no busy or uncertain outcome was observed for the last attempt. This does not reserve Python's slot. |
| `busy` | Python reported `409`; it may still be processing other work. |
| `uncertain` | A timeout or transport failure prevented Express from confirming completion. Closing the HTTP request does not interrupt Python inference. |

`voice:cancel` acknowledges immediately, makes no claim about upstream
completion, and never submits a final recording. Disconnect also drops
the session and its results. An explicit stop leaves a **2-second** window
after draining before previews can resume. Disconnect, expiry, and a size-limit
closure pause previews for **2 seconds** starting at cleanup. These windows
give the completed upload time to arrive; they do not reserve the slot for a
particular caller.

Once a final REST upload is accepted, it blocks new partial requests and waits
for any pending partial, including after a socket disconnect. Express rejects
a second concurrent final request with `409`. If a pending partial times out
or loses its connection while the final is waiting, Express returns `504` or
`503` without forwarding the final. Otherwise the final is forwarded once.
Python can still return `409`, for example if work started outside this Express
process or a previous partial timed out. Health reports readiness, not slot
availability. Express does not automatically retry final requests.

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
