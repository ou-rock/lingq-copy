/**
 * Express Server Setup
 * Configures same-origin API safeguards, JSON parsing, and all API routes.
 * Exports the app for testing; conditionally starts listening when run directly.
 */

import express from 'express';
import lessonsRouter from './routes/lessons';
import vocabularyRouter from './routes/vocabulary';
import reviewRouter from './routes/review';
import statisticsRouter from './routes/statistics';
import settingsRouter from './routes/settings';
import readingAidsRouter from './routes/reading-aids';
import ttsRouter from './routes/tts';
import authRouter from './routes/auth';
import discoveryRouter from './routes/discovery';
import { attachUserContext, requireSameOrigin, requireSession } from './middleware/auth';

const app = express();

app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});
app.use(express.json({ limit: '1mb' }));
app.use(attachUserContext);
// Covers public auth state changes as well as the resource routers below.
app.use('/api', requireSameOrigin);

// Health check
app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// API Routes
app.use('/api/auth', authRouter);
// Public authentication stops above. Every other API surface is user data and
// must be closed even before the first administrator has been created.
app.use('/api', requireSession);
app.use('/api/discovery', discoveryRouter);
app.use('/api/lessons', lessonsRouter);
app.use('/api', vocabularyRouter);
app.use('/api/review', reviewRouter);
app.use('/api/stats', statisticsRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/tts', ttsRouter);
app.use('/api', readingAidsRouter);

export default app;
