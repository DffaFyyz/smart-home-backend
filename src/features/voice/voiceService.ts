import { speechService } from '@/config/speech.js';
import { publishDeviceCommand } from '@/features/devices/deviceService.js';
import { AppError } from '@/utils/appError.js';

const transcriptionErrors: Record<number, string> = {
   400: 'Speech service rejected the audio upload',
   409: 'Speech service is busy',
   413: 'Audio exceeds the 5 MiB upload or 10-second recording limit',
   415: 'Unsupported audio format; use WAV, WebM/Opus, Ogg/Opus, or MP4/AAC',
   422: 'Audio is corrupted or contains no decodable audio',
   503: 'Speech model is not ready',
};

const requestSpeech = async (
   path: '/health' | '/transcribe',
   body?: FormData,
) => {
   const signal = AbortSignal.timeout(speechService.timeoutMs);
   let response: Response;
   try {
      response = await fetch(`${speechService.url}${path}`, {
         method: body ? 'POST' : 'GET',
         body,
         signal,
         redirect: 'manual',
      });
   } catch {
      if (signal.aborted) throw new AppError('Speech service request timed out', 504);
      throw new AppError('Speech service is unreachable', 503);
   }

   if (response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      const msg = path === '/transcribe' && transcriptionErrors[response.status];
      if (msg) throw new AppError(msg, response.status);
      throw new AppError('Speech service returned an unexpected error', 502);
   }

   try {
      const result: unknown = await response.json();
      return result;
   } catch {
      if (signal.aborted) throw new AppError('Speech service request timed out', 504);
      throw new AppError('Speech service returned an invalid response', 502);
   }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
   typeof value === 'object' && value !== null && !Array.isArray(value);

export const getSpeechHealth = async () => {
   let result: unknown;
   try {
      result = await requestSpeech('/health');
   } catch (error) {
      if (
         error instanceof AppError &&
         (error.statusCode === 503 || error.statusCode === 504)
      ) {
         throw new AppError(error.message, error.statusCode, {
            reachable: false,
            modelReady: false,
            modelStatus: 'unreachable',
         });
      }
      throw error;
   }

   if (
      !isRecord(result) ||
      result.status !== 'ok' ||
      (result.modelStatus !== 'ready' &&
         result.modelStatus !== 'loading' &&
         result.modelStatus !== 'unavailable') ||
      result.modelReady !== (result.modelStatus === 'ready')
   ) {
      throw new AppError('Speech service returned invalid health information', 502);
   }
   return {
      reachable: true,
      modelReady: result.modelReady,
      modelStatus: result.modelStatus,
   };
};

export const recognizeAndSendCommand = async (audio: Express.Multer.File) => {
   const form = new FormData();
   const file = new Blob([new Uint8Array(audio.buffer)], { type: audio.mimetype });
   form.append('audio', file, audio.originalname);
   const result = await requestSpeech('/transcribe', form);

   if (
      !isRecord(result) ||
      Object.keys(result).length !== 2 ||
      typeof result.transcription !== 'string'
   ) {
      throw new AppError('Speech service returned an invalid transcription', 502);
   }

   const { transcription, command } = result;
   if (command === null) {
      return { transcription, command, status: 'no_command' };
   }
   if (
      !transcription.trim() ||
      !isRecord(command) ||
      Object.keys(command).length !== 2 ||
      typeof command.device !== 'string' ||
      typeof command.action !== 'string'
   ) {
      throw new AppError('Speech service returned an invalid device command', 502);
   }

   const { device, action } = command;
   try {
      // The shared device service checks the device/action pair before touching MQTT.
      const { source, status } = await publishDeviceCommand(device, action, 'voice');
      return { transcription, command: { device, action }, source, status };
   } catch (error) {
      const data = {
         transcription,
         command: { device, action },
         source: 'voice',
         status: 'execution_failed',
      };
      if (error instanceof AppError) {
         if (error.statusCode === 400 || error.statusCode === 404) {
            throw new AppError('Speech service returned an unsupported device command', 502);
         }
         throw new AppError(error.message, error.statusCode, data);
      }
      console.error('Voice command execution failed:', error);
      throw new AppError('Internal Server Error', 500, data);
   }
};
