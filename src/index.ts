import 'dotenv/config';
import express from 'express';
import { apiCors } from '@/config/cors.js';
import { globalErrorHandler } from '@/middleware/errorMiddleware.js';
import routes from '@/routes/routes.js';
import { AppError } from '@/utils/appError.js';

const app = express();
const port = Number(process.env.PORT || 8000);

app.use(apiCors);
app.use(express.json());
app.use('/api', routes);
app.use((_req, _res, next) => {
   next(new AppError('Route not found', 404));
});
app.use(globalErrorHandler);

app.listen(port, () => {
   console.log(`Server is running at http://localhost:${port}`);
});
