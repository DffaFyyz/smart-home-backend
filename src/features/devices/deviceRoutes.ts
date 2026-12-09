import express from 'express';
import type { Router } from 'express';
import {
   getDevice,
   listDevices,
   sendDeviceCommand,
} from './deviceController.js';

const router: Router = express.Router();

router.get('/', listDevices);
router.get('/:device', getDevice);
router.get('/:device/state', getDevice);
router.post('/:device/command', sendDeviceCommand);

export default router;
