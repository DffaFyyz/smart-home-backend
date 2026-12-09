import type { Request, Response } from 'express';
import { AppError } from '@/utils/appError.js';
import { getSpeechHealth, recognizeAndSendCommand } from './voiceService.js';

export const getVoiceHealth = async (_req: Request, res: Response) => {
   const data = await getSpeechHealth();
   res.json({ msg: 'success', data });
};

export const sendVoiceCommand = async (req: Request, res: Response) => {
   const audio = req.file;
   if (!audio?.size) {
      throw new AppError("Send a non-empty file in the multipart field 'audio'", 400);
   }

   const data = await recognizeAndSendCommand(audio);
   res.status(data.command === null ? 200 : 202).json({ msg: 'success', data });
};
