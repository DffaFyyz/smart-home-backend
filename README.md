# Smart Home Backend

Express and TypeScript API for the Deep Learning-Based Voice-Controlled IoT
Smart Home System with Real-Time Web Monitoring and Control.

The backend sends device commands through Mosquitto and exposes the latest
ESP32/Wokwi reports over REST and Socket.IO. It forwards completed voice
recordings and cumulative preview snapshots to the local Faster-Whisper
service. Readings and command status are kept in memory. Audio and transcripts
are not stored.

## Getting Started

Use Node.js 24 and npm. From the backend repository root:

```sh
npm ci
cp .env.example .env
npm run dev
```

The API listens on `http://127.0.0.1:8000` by default. It starts without
Mosquitto or the Python speech service; speech availability does not affect
manual control or monitoring.

## Environment

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | HTTP bind address. Change only for intentional remote access on a trusted network. |
| `PORT` | `8000` | HTTP port. |
| `CORS_ORIGINS` | `http://localhost:5173` | Comma-separated exact origins for REST CORS and Socket.IO polling/WebSocket. No paths or trailing slashes. |
| `MQTT_BROKER_URL` | `mqtt://127.0.0.1:1883` | MQTT 5 broker URL. |
| `MQTT_USERNAME` | Unset | Required only if the broker requires a login. |
| `MQTT_PASSWORD` | Unset | Required only if the broker requires a password. |
| `SPEECH_SERVICE_URL` | `http://127.0.0.1:8001` | Base URL of the FastAPI speech service. |
| `SPEECH_SERVICE_TIMEOUT_MS` | `30000` | Deadline for a Python HTTP request, including its response body. |

Keep credentials in the ignored `.env` or injected environment variables.
Use `MQTT_USERNAME` and `MQTT_PASSWORD` rather than embedding credentials in
the URL. The control API has no authentication. Keep it local or on a trusted
demonstration network; do not expose it publicly. CORS is not authentication.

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
| `GET` | `/api/voice/health` | Python service reachability and model readiness |
| `POST` | `/api/voice/command` | Transcription and optional device command |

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
set `VITE_API_BASE_URL=http://127.0.0.1:8000/api` locally and add the
dashboard's origin to `CORS_ORIGINS` if it differs from the default.

## Voice API

Start FastAPI from `main` in the
[Speech Recognition and Embedded Systems repository](https://github.com/Arthurchrst/Speech-Reconition-and-Embedded-System-Project).
Create its Python 3.13 virtual environment if needed, then run:

```sh
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m uvicorn speech_service:app --host 127.0.0.1 --port 8001
```

Run Express and Mosquitto alongside FastAPI. Python only recognizes commands;
Express sends them through the same device service that handles manual control.
`voice_mqtt.py` is still available as a separate terminal fallback.

```sh
curl http://127.0.0.1:8000/api/voice/health
curl -i -F 'audio=@./turn-on-light.wav;type=audio/wav' \
  http://127.0.0.1:8000/api/voice/command
```

Health returns `200` with `{"msg":"success","data":{"reachable":true,"modelReady":true,"modelStatus":"ready"}}`
when the model is ready. A reachable model can also be `loading` or
`unavailable` with `modelReady: false`. An unreachable service returns `503`;
a timeout returns `504`.

Upload one non-empty file named `audio` as `multipart/form-data`. Multer keeps
uploads in memory and limits each file to **5 MiB**. Python checks the codec and
enforces **10 seconds** of decoded audio. Use WAV, WebM/Opus, Ogg/Opus, or MP4/AAC.

Example `202` from “Turn on the light”:

```json
{
  "msg": "success",
  "data": {
    "transcription": "Turn on the light.",
    "command": { "device": "light", "action": "ON" },
    "source": "voice",
    "status": "pending_device_confirmation"
  }
}
```

`202` means accepted for delivery. Use `GET /api/devices/light/state` to
observe the reported state, confirmation, or timeout. For unrelated speech,
silence, or a repeated/compound command, Express returns `200` with
`data.command: null` and `data.status: "no_command"` and publishes nothing.

Errors use `status` and `msg`. If recognition succeeded but publishing was
blocked or failed, the error includes the transcription and command in
`data`, with `status: "execution_failed"`. A `502` MQTT publish failure
can leave delivery uncertain. Express does not retry these requests.
See [the voice contract](API.md#voice) for the full status codes and examples.

React uploads each completed recording to Express and follows device reports,
with REST polling available as a fallback.

## Socket.IO

Socket.IO shares Express's listener at `http://127.0.0.1:8000` and uses
`/socket.io/`. No additional environment variables are required. The server
sends `system:snapshot` on connect, then broadcasts `device:updated`,
`sensor:updated`, and `mqtt:status` as data changes. On reconnect, it sends a
fresh snapshot; it does not replay missed events.

To try it without changing the frontend, install `socket.io-client@4` in a
scratch directory and run this example there as `watch.mjs` with `node watch.mjs`:

```js
import { io } from 'socket.io-client';

const socket = io('http://127.0.0.1:8000', { autoConnect: false });
for (const event of ['system:snapshot', 'device:updated', 'sensor:updated', 'mqtt:status']) {
   socket.on(event, (payload) => console.log(event, payload));
}
socket.on('connect_error', (error) => console.error(error.message));
socket.connect();
```

Run two watchers to compare broadcasts. Send a manual command or upload a
recording through REST, then check the pending device event and its confirmation
or timeout. While the watcher is connected, change a Wokwi sensor or restart the
test broker to observe sensor and connectivity updates. See the
[event payloads and ordering rules](API.md#socketio) for Phase 4.4.2.

### Try voice previews without the frontend

Start FastAPI with `POST /transcribe/partial` available, then run Express.
Phase 4.5.1 measured warmed loopback medians of 352 to 394 ms for 1 to 8 seconds
of cumulative audio. Express checks for new audio every second and lets the
existing final REST upload take priority.

In the same scratch directory as the watcher, create a raw PCM sample from a
spoken recording. FFmpeg is only used to prepare this test fixture.

```sh
ffmpeg -i recording.wav -t 4 -ac 1 -ar 16000 -c:a pcm_s16le -f s16le recording.pcm
```

Save as `preview.mjs` and run `node preview.mjs recording.pcm`:

```js
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { io } from 'socket.io-client';

const pcm = await readFile(process.argv[2]);
const socket = io('http://127.0.0.1:8000', { autoConnect: false, reconnection: false });
socket.on('voice:partial', ({ sequence, transcription }) => {
   console.log(sequence, transcription);
});
socket.on('voice:error', ({ statusCode, msg }) => console.error(statusCode, msg));

const send = async (event, payload) => {
   const reply = await socket.timeout(5000).emitWithAck(event, payload);
   if (!reply.ok) throw new Error(`${reply.statusCode}: ${reply.msg}`);
   return reply;
};

try {
   await new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
      socket.connect();
   });
   const { sessionId } = await send('voice:start', { format: 'pcm_s16le_16000_mono' });
   for (let offset = 0; offset < pcm.length; offset += 8000) {
      await send('voice:chunk', {
         sessionId,
         sequence: offset / 8000,
         pcm: pcm.subarray(offset, offset + 8000),
      });
      await sleep(250);
   }
   console.log(await send('voice:stop', { sessionId }));
} finally {
   socket.disconnect();
}
```

The example only shows previews. The dashboard sends resampled microphone
audio over Socket.IO and keeps a complete local recording for REST. It
discards the old session ID on reconnect. On stop, it flushes the last chunk,
waits for acknowledgements within bounded deadlines, and submits the completed
recording once through REST. Cancel discards the preview session and the
recording. If the socket disconnects or preview fails, REST can still accept
the completed recording when Python is available. See the
[voice streaming contract](API.md#voice-streaming) for limits, error handling,
and the `busy` and `uncertain` stop outcomes.

## Local Testing with Mosquitto and Wokwi

1. In the Python/ESP32 project directory, run `mosquitto -c mosquitto-lan.conf -v`
   if the broker is not already running. Set the corresponding broker settings
   in this backend's `.env`, start `npm run dev`, and wait for `MQTT subscribed`.
2. Start Wokwi and wait for `MQTT connected!`. Send the light command from
   [API.md](API.md) in Postman (**Body → raw → JSON**) or with `curl`. Expect
   `202`. Check the green LED and poll `GET /api/devices/light/state` for `ON`
   and `confirmed`. Repeat for fan and door; command `CLOSE` expects `CLOSED`.
3. Start FastAPI and wait for `/api/voice/health` to report `modelReady: true`.
   Upload prerecorded commands for light, fan, and door using the voice curl
   example. Expect `202`, `source: "voice"`, and the same device reports as
   manual control. Change temperature/humidity or trigger the PIR in Wokwi,
   then call `GET /api/sensors`.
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
├── config/socket.ts
├── config/speech.ts
├── features/devices/
│   ├── deviceController.ts
│   ├── deviceRoutes.ts
│   └── deviceService.ts
├── features/sensors/
│   ├── sensorController.ts
│   ├── sensorRoutes.ts
│   └── sensorService.ts
├── features/voice/
│   ├── voiceController.ts
│   ├── voiceRoutes.ts
│   ├── voiceService.ts
│   └── voiceSocket.ts
├── middleware/errorMiddleware.ts
├── routes/routes.ts
├── utils/appError.ts
└── index.ts
```

`index.ts` configures Express and mounts the API router under `/api`. The health
check lives in the router, as in the HIMTI backend.
