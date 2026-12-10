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

class SpeechTransportError extends AppError {}

const requestSpeech = async (
   path: '/health' | '/transcribe' | '/transcribe/partial',
   body?: FormData,
) => {
   const timeoutMs = path === '/transcribe/partial'
      ? Math.min(speechService.timeoutMs, 3000)
      : speechService.timeoutMs;
   const signal = AbortSignal.timeout(timeoutMs);
   let response: Response;
   try {
      response = await fetch(`${speechService.url}${path}`, {
         method: body ? 'POST' : 'GET',
         body,
         signal,
         redirect: 'manual',
      });
   } catch {
      if (signal.aborted) {
         throw new SpeechTransportError('Speech service request timed out', 504);
      }
      throw new SpeechTransportError('Speech service is unreachable', 503);
   }

   if (response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      const msg = path !== '/health' && transcriptionErrors[response.status];
      if (msg) throw new AppError(msg, response.status);
      throw new AppError('Speech service returned an unexpected error', 502);
   }

   try {
      const result: unknown = await response.json();
      return result;
   } catch {
      if (signal.aborted) {
         throw new SpeechTransportError('Speech service request timed out', 504);
      }
      throw new AppError('Speech service returned an invalid response', 502);
   }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
   typeof value === 'object' && value !== null && !Array.isArray(value);

const audioForm = (audio: Buffer, type: string, name: string) => {
   const form = new FormData();
   form.append('audio', new Blob([new Uint8Array(audio)], { type }), name);
   return form;
};

export type PartialDrain = 'drained' | 'busy' | 'uncertain';
type PartialResult = { transcription: string } | { error: AppError; drain: PartialDrain };

const finalHandoffMs = 2000;
let partialRequest: Promise<PartialResult> | undefined;
let finalRequested = false;
let finalHandoffUntil = 0;

const requestPartial = async (wav: Buffer): Promise<PartialResult> => {
   try {
      const result = await requestSpeech(
         '/transcribe/partial',
         audioForm(wav, 'audio/wav', 'snapshot.wav'),
      );
      if (
         !isRecord(result) ||
         Object.keys(result).length !== 2 ||
         typeof result.transcription !== 'string' ||
         result.isFinal !== false
      ) {
         throw new AppError('Speech service returned an invalid partial transcription', 502);
      }
      return { transcription: result.transcription };
   } catch (cause) {
      const error = cause instanceof AppError
         ? cause
         : new AppError('Partial transcription failed', 502);
      let drain: PartialDrain = 'drained';
      if (error instanceof SpeechTransportError) drain = 'uncertain';
      else if (error.statusCode === 409) drain = 'busy';
      return { error, drain };
   }
};

export const startPartialTranscription = (snapshot: () => Buffer) => {
   if (partialRequest || finalRequested || performance.now() < finalHandoffUntil) return;
   const request = requestPartial(snapshot());
   partialRequest = request;
   void request.then(() => {
      partialRequest = undefined;
   });
   return request;
};

export const prioritizeFinalTranscription = () => {
   finalHandoffUntil = performance.now() + finalHandoffMs;
};

export const drainPartialTranscription = async (previous: PartialDrain) => {
   prioritizeFinalTranscription();
   const result = await partialRequest;
   prioritizeFinalTranscription();
   if (!result) return previous;
   return 'error' in result ? result.drain : 'drained';
};

const requestFinal = async (audio: Express.Multer.File) => {
   if (finalRequested) throw new AppError('Speech service is busy', 409);
   finalRequested = true;
   try {
      const partial = await partialRequest;
      // A timed-out transport does not prove that Python finished inference.
      if (partial && 'error' in partial && partial.drain === 'uncertain') {
         throw partial.error;
      }
      return await requestSpeech(
         '/transcribe',
         audioForm(audio.buffer, audio.mimetype, audio.originalname),
      );
   } finally {
      finalRequested = false;
   }
};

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
   const result = await requestFinal(audio);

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
