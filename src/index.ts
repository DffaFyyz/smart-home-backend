import 'dotenv/config';
import { createServer } from 'node:http';
import express from 'express';
import { apiCors } from '@/config/cors.js';
import { mqttClient } from '@/config/mqtt.js';
import { attachSocketServer } from '@/config/socket.js';
import { recordDeviceState } from '@/features/devices/deviceService.js';
import { recordSensorReading } from '@/features/sensors/sensorService.js';
import { globalErrorHandler } from '@/middleware/errorMiddleware.js';
import routes from '@/routes/routes.js';
import { AppError } from '@/utils/appError.js';

const app = express();
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 8000);

app.use(apiCors);
app.use(express.json());
app.use('/api', routes);
app.use((_req, _res, next) => {
   next(new AppError('Route not found', 404));
});
app.use(globalErrorHandler);

const server = createServer(app);
const sockets = attachSocketServer(server);

mqttClient.on('message', (topic, payload, packet) => {
   const message = payload.toString();
   console.log(`MQTT ${topic}: ${message}`);
   recordDeviceState(topic, message, packet.retain);
   const sensorUpdate = recordSensorReading(topic, message);
   if (sensorUpdate) sockets.publishSensorUpdate(sensorUpdate);
});

server.listen(port, host, () => {
   console.log(`Server is listening on ${host}:${port}`);
});

let shuttingDown = false;
const shutdown = async () => {
   if (shuttingDown) return;
   shuttingDown = true;

   try {
      // Socket.IO also closes the shared HTTP server.
      await sockets.close().finally(() => mqttClient.endAsync(true));
   } catch (error) {
      console.error('Server shutdown failed:', error);
      process.exitCode = 1;
   }
};

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
