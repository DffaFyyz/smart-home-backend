import type { Request, Response } from 'express';
import { mqttClient } from '@/config/mqtt.js';
import { AppError } from '@/utils/appError.js';
import {
   getDeviceState,
   getDeviceStates,
   publishDeviceCommand,
} from './deviceService.js';

export const listDevices = (_req: Request, res: Response) => {
   res.json({
      msg: 'success',
      data: getDeviceStates(),
      mqtt: { connected: mqttClient.connected },
   });
};

export const getDevice = (req: Request<{ device: string }>, res: Response) => {
   res.json({
      msg: 'success',
      data: getDeviceState(req.params.device),
      mqtt: { connected: mqttClient.connected },
   });
};

export const sendDeviceCommand = async (
   req: Request<{ device: string }>,
   res: Response,
) => {
   const body: unknown = req.body;
   if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new AppError('Request body must be a JSON object', 400);
   }

   if (!('action' in body) || typeof body.action !== 'string') {
      throw new AppError('Action must be a string', 400);
   }

   if (
      !('source' in body) ||
      (body.source !== 'dashboard' && body.source !== 'voice')
   ) {
      throw new AppError('Source must be dashboard or voice', 400);
   }

   const { device } = req.params;
   const { action, source } = body;
   await publishDeviceCommand(device, action);

   res.status(202).json({
      msg: 'success',
      data: {
         device,
         action,
         source,
         status: 'pending_device_confirmation',
      },
   });
};
