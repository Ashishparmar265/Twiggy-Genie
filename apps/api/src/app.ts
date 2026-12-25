import cors from 'cors';
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { GuardrailError } from '@twiggy/shared';
import { handleMcpDelete, handleMcpGet, handleMcpPost } from './mcp/server';
import { authRouter } from './routes/auth.routes';
import { commerceRouter } from './routes/commerce.routes';
import { eventsRouter } from './routes/events.routes';
import { groupOrdersRouter } from './routes/group-orders.routes';
import { profileRouter } from './routes/profile.routes';

export function createApp(): Express {
  const app = express();

  const corsOrigins = process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',').map((s) => s.trim())
    : true;

  app.use(
    cors({
      origin: corsOrigins,
      credentials: true,
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'Mcp-Session-Id',
        'Last-Event-ID',
      ],
      exposedHeaders: ['Mcp-Session-Id'],
    }),
  );

  app.use(express.json({ limit: '2mb' }));

  app.get('/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'twiggy-api-mcp',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api', authRouter);
  app.use('/api', profileRouter);
  app.use('/api', commerceRouter);
  app.use('/api', groupOrdersRouter);
  app.use('/api', eventsRouter);

  app.post('/mcp', (req, res, next) => {
    handleMcpPost(req, res).catch(next);
  });
  app.get('/mcp', (req, res, next) => {
    handleMcpGet(req, res).catch(next);
  });
  app.delete('/mcp', (req, res, next) => {
    handleMcpDelete(req, res).catch(next);
  });

  app.use(
    (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      if (err instanceof GuardrailError) {
        res.status(err.statusCode).json({
          error: err.code,
          message: err.message,
          details: err.details ?? null,
        });
        return;
      }

      console.error('[API Error]', err);
      res.status(500).json({
        error: 'INTERNAL_SERVER_ERROR',
        message:
          err instanceof Error ? err.message : 'An unexpected error occurred.',
      });
    },
  );

  return app;
}
