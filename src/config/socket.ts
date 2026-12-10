import { randomUUID } from 'node:crypto';
import type {
   IncomingMessage,
   Server as HttpServer,
   ServerResponse,
} from 'node:http';
import { Server } from 'socket.io';
import {
   getDeviceStates,
   setDeviceUpdateListener,
} from '@/features/devices/deviceService.js';
import {
   getSensorReadings,
   type recordSensorReading,
} from '@/features/sensors/sensorService.js';
import {
   attachVoiceSocket,
   type VoiceClientEvents,
   type VoiceServerEvents,
} from '@/features/voice/voiceSocket.js';
import { allowedOrigins } from './cors.js';
import { mqttClient } from './mqtt.js';

type Revision = { instanceId: string; revision: number };
type MqttStatus = { connected: boolean };
type DeviceReport = ReturnType<typeof getDeviceStates>[number];
type SensorUpdate = NonNullable<ReturnType<typeof recordSensorReading>>;

interface ServerEvents extends VoiceServerEvents {
   'system:snapshot': (payload: Revision & {
      devices: DeviceReport[];
      sensors: ReturnType<typeof getSensorReadings>;
      mqtt: MqttStatus;
   }) => void;
   'device:updated': (payload: Revision & { device: DeviceReport }) => void;
   'sensor:updated': (payload: Revision & SensorUpdate) => void;
   'mqtt:status': (payload: Revision & { mqtt: MqttStatus }) => void;
}

export const attachSocketServer = (server: HttpServer) => {
   const io = new Server<VoiceClientEvents, ServerEvents>(server, {
      cors: { origin: allowedOrigins },
      transports: ['polling', 'websocket'],
   });
   const instanceId = randomUUID();
   let revision = 0;

   // CORS response headers alone cannot restrict WebSocket connections.
   io.engine.use(
      (
         req: IncomingMessage,
         _res: ServerResponse,
         next: (error?: Error) => void,
      ) => {
         const { origin } = req.headers;
         if (origin !== undefined && !allowedOrigins.includes(origin)) {
            return next(new Error('Socket.IO origin is not allowed'));
         }
         next();
      },
   );

   io.on('connection', (socket) => {
      console.log(`Socket.IO client connected: ${socket.id}`);
      socket.emit('system:snapshot', {
         instanceId,
         revision,
         devices: getDeviceStates(),
         sensors: getSensorReadings(),
         mqtt: { connected: mqttClient.connected },
      });
      attachVoiceSocket(socket);
      socket.on('disconnect', (reason) => {
         console.log(`Socket.IO client disconnected: ${socket.id} (${reason})`);
      });
   });

   setDeviceUpdateListener((device) => {
      io.emit('device:updated', { instanceId, revision: ++revision, device });
   });

   let lastMqttConnected = mqttClient.connected;
   const publishMqttStatus = () => {
      const connected = mqttClient.connected;
      if (connected === lastMqttConnected) return;
      lastMqttConnected = connected;
      io.emit('mqtt:status', {
         instanceId,
         revision: ++revision,
         mqtt: { connected },
      });
   };
   const mqttEvents = [
      'connect',
      'close',
      'offline',
      'reconnect',
      'error',
   ] as const;
   for (const event of mqttEvents) mqttClient.on(event, publishMqttStatus);

   return {
      publishSensorUpdate(update: SensorUpdate) {
         io.emit('sensor:updated', {
            instanceId,
            revision: ++revision,
            ...update,
         });
      },
      async close() {
         setDeviceUpdateListener();
         for (const event of mqttEvents) {
            mqttClient.off(event, publishMqttStatus);
         }
         await io.close();
      },
   };
};
