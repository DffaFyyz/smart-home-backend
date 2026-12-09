import express from 'express';
import type { RequestHandler, Router } from 'express';
import multer from 'multer';
import { AppError } from '@/utils/appError.js';
import { getVoiceHealth, sendVoiceCommand } from './voiceController.js';

const maxAudioBytes = 5 * 1024 * 1024;
const audioTypes = new Set([
   'application/octet-stream',
   'audio/wav',
   'audio/x-wav',
   'audio/wave',
   'audio/vnd.wave',
   'audio/webm',
   'video/webm',
   'audio/ogg',
   'application/ogg',
   'audio/mp4',
   'video/mp4',
   'audio/x-m4a',
]);

const upload = multer({
   limits: { fileSize: maxAudioBytes, files: 1, fields: 0, parts: 1 },
   fileFilter: (_req, file, callback) => {
      if (!audioTypes.has(file.mimetype.toLowerCase())) {
         return callback(
            new AppError('Use WAV, WebM/Opus, Ogg/Opus, or MP4/AAC', 415),
         );
      }
      callback(null, true);
   },
}).single('audio');

const uploadAudio: RequestHandler = (req, res, next) => {
   if (!req.is('multipart/form-data')) {
      return next(new AppError("Send one file in the multipart field 'audio'", 400));
   }

   upload(req, res, (error: unknown) => {
      if (error instanceof AppError) return next(error);
      if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
         return next(new AppError('Audio upload exceeds 5 MiB', 413));
      }
      if (error) {
         return next(
            new AppError("Invalid multipart upload; send one file in 'audio'", 400),
         );
      }
      next();
   });
};

const router: Router = express.Router();

router.get('/health', getVoiceHealth);
router.post('/command', uploadAudio, sendVoiceCommand);

export default router;
