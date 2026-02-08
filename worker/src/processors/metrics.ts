import { Job } from 'bullmq';
import knex, { Knex } from 'knex';
import path from 'path';
import { format, subDays } from 'date-fns';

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

interface MetricsJobData {
  accountId: number;
  conversationId: number;
  eventType: 'first_response' | 'resolution';
  timeTaken: number;
  breached: boolean;
  inboxId?: number;
}

export async function processMetricsUpdate(job: Job<MetricsJobData>): Promise<void> {
  const { accountId, eventType, timeTaken, breached, inboxId } = job.data;
  const database = await getDb();
  const today = format(new Date(), 'yyyy-MM-dd');
  
  console.log(`Updating metrics for account ${accountId}, event: ${eventType}, breached: ${breached}`);
  
  // Try to update existing record
  const existing = await database('sla_metrics')
    .where('account_id', accountId)
    .where('inbox_id', inboxId || null)
    .where('date', today)
    .first();
  
  if (existing) {
    const updates: any = {
      total_conversations: database.raw('total_conversations + 1')
    };
    
    if (eventType === 'first_response') {
      if (breached) {
        updates.first_response_breached = database.raw('first_response_breached + 1');
      } else {
        updates.first_response_met = database.raw('first_response_met + 1');
      }
      // Update average (simple moving average approximation)
      updates.avg_first_response_time = database.raw(
        '(avg_first_response_time * (first_response_met + first_response_breached) + ?) / (first_response_met + first_response_breached + 1)',
        [timeTaken]
      );
    } else {
      if (breached) {
        updates.resolution_breached = database.raw('resolution_breached + 1');
      } else {
        updates.resolution_met = database.raw('resolution_met + 1');
      }
      updates.avg_resolution_time = database.raw(
        '(avg_resolution_time * (resolution_met + resolution_breached) + ?) / (resolution_met + resolution_breached + 1)',
        [timeTaken]
      );
    }
    
    await database('sla_metrics')
      .where('id', existing.id)
      .update(updates);
  } else {
    // Create new record
    const id = require('crypto').randomUUID();
    await database('sla_metrics').insert({
      id,
      account_id: accountId,
      inbox_id: inboxId,
      date: today,
      total_conversations: 1,
      first_response_met: eventType === 'first_response' && !breached ? 1 : 0,
      first_response_breached: eventType === 'first_response' && breached ? 1 : 0,
      resolution_met: eventType === 'resolution' && !breached ? 1 : 0,
      resolution_breached: eventType === 'resolution' && breached ? 1 : 0,
      avg_first_response_time: eventType === 'first_response' ? timeTaken : null,
      avg_resolution_time: eventType === 'resolution' ? timeTaken : null
    });
  }
  
  console.log('Metrics updated successfully');
}

export async function processDailyAggregate(job: Job): Promise<void> {
  const database = await getDb();
  const yesterday = format(subDays(new Date(), 1), 'yyyy-MM-dd');
  
  console.log(`Aggregating metrics for ${yesterday}`);
  
  // Get all accounts with timers
  const accounts = await database('sla_timers')
    .distinct('account_id')
    .select('account_id');
  
  for (const { account_id } of accounts) {
    // Aggregate yesterday's data from sla_timers
    const stats = await database('sla_timers')
      .where('account_id', account_id)
      .whereRaw('DATE(conversation_created_at) = ?', [yesterday])
      .select(
        database.raw('COUNT(*) as total'),
        database.raw('SUM(CASE WHEN first_response_breached = 1 OR first_response_breached = true THEN 1 ELSE 0 END) as fr_breached'),
        database.raw('SUM(CASE WHEN first_response_at IS NOT NULL AND (first_response_breached = 0 OR first_response_breached = false) THEN 1 ELSE 0 END) as fr_met'),
        database.raw('SUM(CASE WHEN resolution_breached = 1 OR resolution_breached = true THEN 1 ELSE 0 END) as res_breached'),
        database.raw('SUM(CASE WHEN resolved_at IS NOT NULL AND (resolution_breached = 0 OR resolution_breached = false) THEN 1 ELSE 0 END) as res_met')
      )
      .first();
    
    if (stats && stats.total > 0) {
      // Check if record exists
      const existing = await database('sla_metrics')
        .where('account_id', account_id)
        .whereNull('inbox_id')
        .where('date', yesterday)
        .first();
      
      const data = {
        total_conversations: parseInt(stats.total),
        first_response_met: parseInt(stats.fr_met || 0),
        first_response_breached: parseInt(stats.fr_breached || 0),
        resolution_met: parseInt(stats.res_met || 0),
        resolution_breached: parseInt(stats.res_breached || 0)
      };
      
      if (existing) {
        await database('sla_metrics')
          .where('id', existing.id)
          .update(data);
      } else {
        await database('sla_metrics').insert({
          id: require('crypto').randomUUID(),
          account_id,
          inbox_id: null,
          date: yesterday,
          ...data
        });
      }
      
      console.log(`Aggregated metrics for account ${account_id}: ${stats.total} conversations`);
    }
  }
  
  console.log('Daily aggregation complete');
}
