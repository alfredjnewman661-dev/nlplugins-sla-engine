import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import dotenv from 'dotenv';
import { slaRulesRouter } from './routes/slaRules';
import { conversationsRouter } from './routes/conversations';
import { webhooksRouter } from './routes/webhooks';
import { metricsRouter } from './routes/metrics';
import { businessHoursRouter } from './routes/businessHours';
import { escalationsRouter } from './routes/escalations';
import { initDatabase } from './models/database';
import { initRedis } from './services/redis';
import { initQueues } from './services/queue';
import { errorHandler } from './middleware/errorHandler';
import { apiKeyAuth } from './middleware/auth';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(helmet({
  contentSecurityPolicy: false, // Allow iframe embedding
  crossOriginEmbedderPolicy: false
}));
app.use(cors({
  origin: process.env.CORS_ORIGIN || '*',
  credentials: true
}));
app.use(morgan('combined'));
app.use(express.json());

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// API Routes (protected)
app.use('/api/v1/sla-rules', apiKeyAuth, slaRulesRouter);
app.use('/api/v1/conversations', apiKeyAuth, conversationsRouter);
app.use('/api/v1/metrics', apiKeyAuth, metricsRouter);
app.use('/api/v1/business-hours', apiKeyAuth, businessHoursRouter);
app.use('/api/v1/escalations', apiKeyAuth, escalationsRouter);

// Webhook endpoint (validated via webhook secret)
app.use('/webhooks', webhooksRouter);

// Error handler
app.use(errorHandler);

async function start() {
  try {
    console.log('🚀 Starting SLA Engine API...');
    
    // Initialize database
    await initDatabase();
    console.log('✅ Database initialized');
    
    // Initialize Redis
    await initRedis();
    console.log('✅ Redis connected');
    
    // Initialize job queues
    await initQueues();
    console.log('✅ Job queues initialized');
    
    app.listen(PORT, () => {
      console.log(`✅ SLA Engine API running on port ${PORT}`);
    });
  } catch (error) {
    console.error('❌ Failed to start server:', error);
    process.exit(1);
  }
}

start();

export default app;
