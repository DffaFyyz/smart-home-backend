import express from 'express';
import type { Request, Response, Router } from 'express';
import { mqttClient } from '@/config/mqtt.js';
import deviceRoutes from '@/features/devices/deviceRoutes.js';
import sensorRoutes from '@/features/sensors/sensorRoutes.js';

const router: Router = express.Router();

router.get('/health', (_req: Request, res: Response) => {
   res.status(200).json({
      status: 'ok',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      mqtt: { connected: mqttClient.connected },
   });
});

router.use('/devices', deviceRoutes);
router.use('/sensors', sensorRoutes);

export default router;
