import { STATUS_CODES } from 'node:http';
import type { NextFunction, Request, Response } from 'express';
import { AppError } from '@/utils/appError.js';

export const globalErrorHandler = (
   err: unknown,
   _req: Request,
   res: Response,
   next: NextFunction,
) => {
   if (res.headersSent) {
      return next(err);
   }

   if (err instanceof AppError) {
      return res.status(err.statusCode).json({
         status: err.status,
         msg: err.message,
         ...(err.data === undefined ? {} : { data: err.data }),
      });
   }

   if (
      err instanceof Error &&
      'status' in err &&
      typeof err.status === 'number' &&
      err.status >= 400 &&
      err.status < 500
   ) {
      return res.status(err.status).json({
         status: 'fail',
         msg: STATUS_CODES[err.status] ?? 'Bad Request',
      });
   }

   console.error('ERROR:', err);

   return res.status(500).json({
      status: 'error',
      msg: 'Internal Server Error',
   });
};
