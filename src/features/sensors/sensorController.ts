import type { Request, Response } from 'express';
import { mqttClient } from '@/config/mqtt.js';
import { getSensorReadings } from './sensorService.js';

export const listSensors = (_req: Request, res: Response) => {
   res.json({
      msg: 'success',
      data: getSensorReadings(),
      mqtt: { connected: mqttClient.connected },
   });
};
