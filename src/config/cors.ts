import cors from 'cors';

export const allowedOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:5173')
   .split(',')
   .map((origin) => origin.trim())
   .filter(Boolean);

export const apiCors = cors({ origin: allowedOrigins });
