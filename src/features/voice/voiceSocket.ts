import { randomUUID } from 'node:crypto';
import type { Socket } from 'socket.io';
import {
   drainPartialTranscription,
   prioritizeFinalTranscription,
   startPartialTranscription,
   type PartialDrain,
} from './voiceService.js';

const format = 'pcm_s16le_16000_mono';
const sampleRate = 16_000;
const bytesPerSample = 2;
const bytesPerSecond = sampleRate * bytesPerSample;
const maxPcmBytes = bytesPerSecond * 10;
const maxChunkBytes = bytesPerSecond / 2;
const minPreviewBytes = bytesPerSecond / 2;
const previewIntervalMs = 1000;
const inactivityMs = 3000;
const lifetimeMs = 15_000;

type SessionRef = { sessionId: string };
type VoiceFailure = { ok: false; statusCode: number; msg: string };
type VoiceAck<T extends object> = (reply: ({ ok: true } & T) | VoiceFailure) => void;

export interface VoiceClientEvents {
   'voice:start': (
      payload: { format: typeof format },
      ack: VoiceAck<SessionRef>,
   ) => void;
   'voice:chunk': (
      payload: SessionRef & { sequence: number; pcm: ArrayBuffer | Uint8Array },
      ack: VoiceAck<SessionRef & { sequence: number }>,
   ) => void;
   'voice:stop': (
      payload: SessionRef,
      ack: VoiceAck<SessionRef & { drain: PartialDrain }>,
   ) => void;
   'voice:cancel': (payload: SessionRef, ack: VoiceAck<SessionRef>) => void;
}

export interface VoiceServerEvents {
   'voice:partial': (payload: SessionRef & {
      sequence: number;
      transcription: string;
      isFinal: false;
   }) => void;
   'voice:error': (payload: SessionRef & {
      statusCode: number;
      msg: string;
      terminal: boolean;
   }) => void;
}

type Session = {
   id: string;
   owner: string;
   pcm: Buffer;
   bytes: number;
   nextSequence: number;
   submittedBytes: number;
   lastDrain: PartialDrain;
   stopping: boolean;
   lifetimeEndsAt: number;
   expiresAt: number;
   expiryTimer?: NodeJS.Timeout;
   previewTimer?: NodeJS.Timeout;
};

let activeSession: Session | undefined;

const failure = (statusCode: number, msg: string): VoiceFailure =>
   ({ ok: false, statusCode, msg });

const releaseAudio = (session: Session) => {
   clearTimeout(session.expiryTimer);
   clearInterval(session.previewTimer);
   session.pcm = Buffer.alloc(0);
};

const closeSession = (session: Session) => {
   releaseAudio(session);
   activeSession = undefined;
};

const wavSnapshot = ({ pcm, bytes }: Session) => {
   const wav = Buffer.alloc(44 + bytes);
   wav.write('RIFF', 0);
   wav.writeUInt32LE(wav.length - 8, 4);
   wav.write('WAVEfmt ', 8);
   wav.writeUInt32LE(16, 16);
   wav.writeUInt16LE(1, 20); // PCM encoding
   wav.writeUInt16LE(1, 22); // Mono
   wav.writeUInt32LE(sampleRate, 24);
   wav.writeUInt32LE(bytesPerSecond, 28);
   wav.writeUInt16LE(bytesPerSample, 32);
   wav.writeUInt16LE(bytesPerSample * 8, 34);
   wav.write('data', 36);
   wav.writeUInt32LE(bytes, 40);
   pcm.copy(wav, 44, 0, bytes);
   return wav;
};

export const attachVoiceSocket = (
   socket: Socket<VoiceClientEvents, VoiceServerEvents>,
) => {
   const expireSession = (session: Session) => {
      closeSession(session);
      prioritizeFinalTranscription();
      socket.emit('voice:error', {
         sessionId: session.id,
         statusCode: 408,
         msg: 'Recording session expired',
         terminal: true,
      });
   };

   const ownedSession = (payload: SessionRef) => {
      const session = activeSession;
      if (
         session?.owner !== socket.id ||
         session.id !== payload?.sessionId ||
         session.stopping
      ) return;
      if (performance.now() >= session.expiresAt) {
         expireSession(session);
         return;
      }
      return session;
   };

   const armExpiry = (session: Session) => {
      clearTimeout(session.expiryTimer);
      const now = performance.now();
      session.expiresAt = Math.min(now + inactivityMs, session.lifetimeEndsAt);
      session.expiryTimer = setTimeout(
         () => expireSession(session),
         Math.ceil(session.expiresAt - now),
      ).unref();
   };

   const preview = async (session: Session) => {
      if (
         session.bytes < minPreviewBytes ||
         session.bytes === session.submittedBytes ||
         session.lastDrain === 'uncertain' ||
         performance.now() >= session.expiresAt
      ) return;

      const request = startPartialTranscription(() => wavSnapshot(session));
      if (!request) return;
      session.submittedBytes = session.bytes;
      const sequence = session.nextSequence - 1;
      const result = await request;
      if (
         activeSession !== session ||
         session.stopping ||
         !socket.connected ||
         performance.now() >= session.expiresAt
      ) return;
      if ('error' in result) {
         session.lastDrain = result.drain;
         socket.emit('voice:error', {
            sessionId: session.id,
            statusCode: result.error.statusCode,
            msg: result.error.message,
            terminal: false,
         });
         return;
      }
      session.lastDrain = 'drained';
      socket.emit('voice:partial', {
         sessionId: session.id,
         sequence,
         transcription: result.transcription,
         isFinal: false,
      });
   };

   socket.on('voice:start', (payload, ack) => {
      if (typeof ack !== 'function') return;
      if (payload?.format !== format) {
         return ack(failure(415, 'Unsupported recording format'));
      }
      if (activeSession) {
         return ack(failure(409, 'A live recording session is already active'));
      }

      const session: Session = {
         id: randomUUID(),
         owner: socket.id,
         pcm: Buffer.alloc(maxPcmBytes),
         bytes: 0,
         nextSequence: 0,
         submittedBytes: 0,
         lastDrain: 'drained',
         stopping: false,
         lifetimeEndsAt: performance.now() + lifetimeMs,
         expiresAt: 0,
      };
      activeSession = session;
      armExpiry(session);
      session.previewTimer = setInterval(() => {
         void preview(session);
      }, previewIntervalMs).unref();
      ack({ ok: true, sessionId: session.id });
   });

   socket.on('voice:chunk', (payload, ack) => {
      if (typeof ack !== 'function') return;
      const session = ownedSession(payload);
      if (!session) return ack(failure(404, 'Recording session not found'));
      if (payload.sequence !== session.nextSequence) {
         return ack(failure(409, 'Audio chunk is out of order'));
      }
      const { pcm } = payload;
      if (!Buffer.isBuffer(pcm) || pcm.length === 0 || pcm.length % bytesPerSample !== 0) {
         return ack(failure(400, 'Send a non-empty binary chunk with whole PCM samples'));
      }
      if (pcm.length > maxChunkBytes || session.bytes + pcm.length > maxPcmBytes) {
         closeSession(session);
         prioritizeFinalTranscription();
         const msg = pcm.length > maxChunkBytes
            ? 'Audio chunk exceeds 16000 bytes'
            : 'Recording exceeds 10 seconds';
         return ack(failure(413, msg));
      }

      pcm.copy(session.pcm, session.bytes);
      session.bytes += pcm.length;
      session.nextSequence++;
      armExpiry(session);
      ack({ ok: true, sessionId: session.id, sequence: payload.sequence });
   });

   socket.on('voice:stop', async (payload, ack) => {
      if (typeof ack !== 'function') return;
      const session = ownedSession(payload);
      if (!session) return ack(failure(404, 'Recording session not found'));
      // Keep the slot during the bounded drain, without holding recording data.
      session.stopping = true;
      releaseAudio(session);
      const drain = await drainPartialTranscription(session.lastDrain);
      activeSession = undefined;
      if (socket.connected) ack({ ok: true, sessionId: session.id, drain });
   });

   socket.on('voice:cancel', (payload, ack) => {
      if (typeof ack !== 'function') return;
      const session = ownedSession(payload);
      if (!session) return ack(failure(404, 'Recording session not found'));
      closeSession(session);
      ack({ ok: true, sessionId: session.id });
   });

   socket.on('disconnect', () => {
      const session = activeSession;
      if (session?.owner !== socket.id || session.stopping) return;
      closeSession(session);
      prioritizeFinalTranscription();
   });
};
