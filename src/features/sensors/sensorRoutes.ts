import express from 'express';
import type { Router } from 'express';
import { listSensors } from './sensorController.js';

const router: Router = express.Router();

router.get('/', listSensors);

export default router;
