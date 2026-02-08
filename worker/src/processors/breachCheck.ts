import { Job } from 'bullmq';
import knex, { Knex } from 'knex';
import path from 'path';

let db: Knex | null = null;

async function getDb(): Promise<Knex> {
  if (db) return db;
  
  const dbType = process.env.DB_TYPE || 'sqlite';
  
  const config: Knex.Config = dbType === 'postgres' 
    ? {
        client: 'pg',
        connection: {
          host: process.env.DB_HOST || 'localhost',
          port: parseInt(process.env.DB_PORT || '5432'),
          user: process.env.DB_USER || 'postgres',
          password: process.env.DB_PASSWORD || 'postgres',
          database: process.env.DB_NAME || 'sla_engine'
        }
      }
    : {
        client: 'better-sqlite3',
        connection: {
          filename: process.env.SQLITE_PATH || path.join(__dirname, '../../../api/data/sla-engine.db')
        },
        useNullAsDefault: true
      };

  db = knex(config);
  return db;
}

export async function processBreachCheck(job: Job): Promise<void> {
  const database = await getDb();
  const now = new Date();
  
  console.log(`Checking for SLA breaches at ${now.toISOString()}`);
  
  // Find timers that are about to breach or have breached
  // First response warnings (at warning threshold, e.g., 75%)
  const warningTimers = await database('sla_timers')
    .join('sla_rules', 'sla_timers.sla_rule_id', 'sla_rules.id')
    .whereNull('sla_timers.first_response_at')
    .where('sla_timers.status', 'active')
    .whereRaw(`
      datetime(sla_timers.first_response_due_at) > datetime('now') 
      AND datetime(sla_timers.first_response_due_at) <= datetime('now', '+' || (sla_rules.first_response_time * (100 - sla_rules.warning_threshold) / 100) || ' minutes')
    `)
    .select(
      'sla_timers.id',
      'sla_timers.conversation_id',
      'sla_timers.account_id',
      'sla_timers.sla_rule_id',
      'sla_timers.first_response_due_at'
    );

  console.log(`Found ${warningTimers.length} timers approaching first response deadline`);

  // First response breaches
  const firstResponseBreaches = await database('sla_timers')
    .whereNull('first_response_at')
    .where('status', 'active')
    .where('first_response_due_at', '<', now.toISOString())
    .select('id', 'conversation_id', 'account_id', 'sla_rule_id');

  console.log(`Found ${firstResponseBreaches.length} first response breaches`);

  // Update breached timers
  for (const timer of firstResponseBreaches) {
    await database('sla_timers')
      .where('id', timer.id)
      .update({
        first_response_breached: true,
        status: 'first_response_breached',
        updated_at: now.toISOString()
      });

    // Queue escalation
    await queueEscalation(timer, 'first_response_breach');
  }

  // Resolution warnings
  const resolutionWarnings = await database('sla_timers')
    .join('sla_rules', 'sla_timers.sla_rule_id', 'sla_rules.id')
    .whereNull('sla_timers.resolved_at')
    .whereIn('sla_timers.status', ['active', 'first_response_breached'])
    .whereRaw(`
      datetime(sla_timers.resolution_due_at) > datetime('now') 
      AND datetime(sla_timers.resolution_due_at) <= datetime('now', '+' || (sla_rules.resolution_time * (100 - sla_rules.warning_threshold) / 100) || ' minutes')
    `)
    .select(
      'sla_timers.id',
      'sla_timers.conversation_id',
      'sla_timers.account_id',
      'sla_timers.sla_rule_id',
      'sla_timers.resolution_due_at'
    );

  console.log(`Found ${resolutionWarnings.length} timers approaching resolution deadline`);

  // Resolution breaches
  const resolutionBreaches = await database('sla_timers')
    .whereNull('resolved_at')
    .whereIn('status', ['active', 'first_response_breached'])
    .where('resolution_due_at', '<', now.toISOString())
    .select('id', 'conversation_id', 'account_id', 'sla_rule_id');

  console.log(`Found ${resolutionBreaches.length} resolution breaches`);

  // Update resolution breaches
  for (const timer of resolutionBreaches) {
    await database('sla_timers')
      .where('id', timer.id)
      .update({
        resolution_breached: true,
        status: 'resolution_breached',
        updated_at: now.toISOString()
      });

    // Queue escalation
    await queueEscalation(timer, 'resolution_breach');
  }

  // Queue warning escalations
  for (const timer of warningTimers) {
    await queueEscalation(timer, 'first_response_warning');
  }

  for (const timer of resolutionWarnings) {
    await queueEscalation(timer, 'resolution_warning');
  }

  console.log('Breach check complete');
}

async function queueEscalation(
  timer: { id: string; conversation_id: number; account_id: number; sla_rule_id: string },
  triggerType: string
): Promise<void> {
  const { Queue } = await import('bullmq');
  const Redis = (await import('ioredis')).default;
  
  const connection = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
    maxRetriesPerRequest: null
  });
  
  const queue = new Queue('sla-escalations', { connection });
  
  await queue.add('execute-escalation', {
    conversationId: timer.conversation_id,
    accountId: timer.account_id,
    slaTimerId: timer.id,
    slaRuleId: timer.sla_rule_id,
    triggerType
  }, {
    jobId: `escalation-${timer.conversation_id}-${triggerType}-${Date.now()}`
  });
  
  await queue.close();
  await connection.quit();
}
