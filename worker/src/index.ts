import dotenv from 'dotenv';
import { Worker, Job } from 'bullmq';
import Redis from 'ioredis';
import { processBreachCheck } from './processors/breachCheck';
import { processEscalation } from './processors/escalation';
import { processMetricsUpdate, processDailyAggregate } from './processors/metrics';
import { processWeeklyDigest } from './processors/reports';

dotenv.config();

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';

const connection = new Redis(redisUrl, {
  maxRetriesPerRequest: null,
  enableReadyCheck: false
});

console.log('🚀 Starting SLA Engine Worker...');

// Escalation Worker
const escalationWorker = new Worker(
  'sla-escalations',
  async (job: Job) => {
    console.log(`Processing escalation job: ${job.name} (${job.id})`);
    
    switch (job.name) {
      case 'check-breaches':
        return await processBreachCheck(job);
      case 'execute-escalation':
        return await processEscalation(job);
      default:
        console.log(`Unknown job type: ${job.name}`);
    }
  },
  { 
    connection,
    concurrency: 5,
    limiter: {
      max: 100,
      duration: 60000
    }
  }
);

escalationWorker.on('completed', (job) => {
  console.log(`✅ Job completed: ${job.name} (${job.id})`);
});

escalationWorker.on('failed', (job, err) => {
  console.error(`❌ Job failed: ${job?.name} (${job?.id}):`, err);
});

// Metrics Worker
const metricsWorker = new Worker(
  'sla-metrics',
  async (job: Job) => {
    console.log(`Processing metrics job: ${job.name} (${job.id})`);
    
    switch (job.name) {
      case 'update-metrics':
        return await processMetricsUpdate(job);
      case 'aggregate-daily':
        return await processDailyAggregate(job);
      default:
        console.log(`Unknown job type: ${job.name}`);
    }
  },
  { 
    connection,
    concurrency: 3
  }
);

metricsWorker.on('completed', (job) => {
  console.log(`✅ Metrics job completed: ${job.name}`);
});

metricsWorker.on('failed', (job, err) => {
  console.error(`❌ Metrics job failed: ${job?.name}:`, err);
});

// Reports Worker
const reportsWorker = new Worker(
  'sla-reports',
  async (job: Job) => {
    console.log(`Processing report job: ${job.name} (${job.id})`);
    
    switch (job.name) {
      case 'weekly-digest':
        return await processWeeklyDigest(job);
      default:
        console.log(`Unknown job type: ${job.name}`);
    }
  },
  { 
    connection,
    concurrency: 1
  }
);

reportsWorker.on('completed', (job) => {
  console.log(`✅ Report job completed: ${job.name}`);
});

reportsWorker.on('failed', (job, err) => {
  console.error(`❌ Report job failed: ${job?.name}:`, err);
});

console.log('✅ Workers started and listening for jobs');

// Graceful shutdown
async function shutdown() {
  console.log('Shutting down workers...');
  await escalationWorker.close();
  await metricsWorker.close();
  await reportsWorker.close();
  await connection.quit();
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
