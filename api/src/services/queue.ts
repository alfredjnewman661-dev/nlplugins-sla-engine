import { Queue } from 'bullmq';
import { getRedis } from './redis';

let escalationQueue: Queue;
let metricsQueue: Queue;
let reportQueue: Queue;

export function getEscalationQueue(): Queue {
  return escalationQueue;
}

export function getMetricsQueue(): Queue {
  return metricsQueue;
}

export function getReportQueue(): Queue {
  return reportQueue;
}

export async function initQueues(): Promise<void> {
  const connection = getRedis();

  // Queue for checking and executing escalations
  escalationQueue = new Queue('sla-escalations', {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: {
        type: 'exponential',
        delay: 1000
      },
      removeOnComplete: 1000,
      removeOnFail: 5000
    }
  });

  // Queue for updating metrics
  metricsQueue = new Queue('sla-metrics', {
    connection,
    defaultJobOptions: {
      attempts: 3,
      removeOnComplete: 100,
      removeOnFail: 1000
    }
  });

  // Queue for generating reports
  reportQueue = new Queue('sla-reports', {
    connection,
    defaultJobOptions: {
      attempts: 2,
      removeOnComplete: 50,
      removeOnFail: 100
    }
  });

  // Schedule recurring jobs
  await scheduleRecurringJobs();
}

async function scheduleRecurringJobs(): Promise<void> {
  // Check for SLA breaches every minute
  await escalationQueue.add(
    'check-breaches',
    {},
    {
      repeat: {
        every: 60000 // every minute
      },
      jobId: 'check-breaches-recurring'
    }
  );

  // Generate daily metrics at midnight
  await metricsQueue.add(
    'aggregate-daily',
    {},
    {
      repeat: {
        cron: '0 0 * * *' // midnight daily
      },
      jobId: 'daily-metrics-recurring'
    }
  );

  // Generate weekly report on Mondays at 9am
  await reportQueue.add(
    'weekly-digest',
    {},
    {
      repeat: {
        cron: '0 9 * * 1' // 9am every Monday
      },
      jobId: 'weekly-report-recurring'
    }
  );

  console.log('✅ Recurring jobs scheduled');
}

export interface EscalationJobData {
  conversationId: number;
  accountId: number;
  slaTimerId: string;
  triggerType: 'first_response_warning' | 'first_response_breach' | 'resolution_warning' | 'resolution_breach';
}

export async function queueEscalation(data: EscalationJobData): Promise<void> {
  await escalationQueue.add('execute-escalation', data, {
    jobId: `escalation-${data.conversationId}-${data.triggerType}-${Date.now()}`
  });
}

export interface MetricsJobData {
  accountId: number;
  conversationId: number;
  eventType: 'first_response' | 'resolution';
  timeTaken: number; // in seconds
  breached: boolean;
  inboxId?: number;
}

export async function queueMetricsUpdate(data: MetricsJobData): Promise<void> {
  await metricsQueue.add('update-metrics', data);
}

export async function closeQueues(): Promise<void> {
  await escalationQueue?.close();
  await metricsQueue?.close();
  await reportQueue?.close();
}
