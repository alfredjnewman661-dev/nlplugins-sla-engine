import { Job } from 'bullmq';
import knex, { Knex } from 'knex';
import axios from 'axios';
import path from 'path';
import { format, subWeeks, startOfWeek, endOfWeek } from 'date-fns';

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

export async function processWeeklyDigest(job: Job): Promise<void> {
  const database = await getDb();
  
  const lastWeekStart = startOfWeek(subWeeks(new Date(), 1));
  const lastWeekEnd = endOfWeek(subWeeks(new Date(), 1));
  
  console.log(`Generating weekly digest for ${format(lastWeekStart, 'yyyy-MM-dd')} to ${format(lastWeekEnd, 'yyyy-MM-dd')}`);
  
  // Get all accounts with configured notifications
  const accounts = await database('chatwoot_config').select('account_id');
  
  for (const { account_id } of accounts) {
    // Get weekly stats
    const stats = await database('sla_timers')
      .where('account_id', account_id)
      .where('conversation_created_at', '>=', lastWeekStart.toISOString())
      .where('conversation_created_at', '<=', lastWeekEnd.toISOString())
      .select(
        database.raw('COUNT(*) as total'),
        database.raw('SUM(CASE WHEN first_response_breached = 1 OR first_response_breached = true THEN 1 ELSE 0 END) as fr_breached'),
        database.raw('SUM(CASE WHEN resolution_breached = 1 OR resolution_breached = true THEN 1 ELSE 0 END) as res_breached'),
        database.raw('SUM(CASE WHEN status = \'met\' THEN 1 ELSE 0 END) as sla_met')
      )
      .first();
    
    if (!stats || stats.total === 0) {
      console.log(`No data for account ${account_id}`);
      continue;
    }
    
    const total = parseInt(stats.total);
    const frBreached = parseInt(stats.fr_breached || 0);
    const resBreached = parseInt(stats.res_breached || 0);
    const slaMet = parseInt(stats.sla_met || 0);
    
    const frPercentage = total > 0 ? ((total - frBreached) / total * 100).toFixed(1) : 100;
    const resPercentage = total > 0 ? ((total - resBreached) / total * 100).toFixed(1) : 100;
    const slaPercentage = total > 0 ? (slaMet / total * 100).toFixed(1) : 100;
    
    // Get worst offenders
    const worstOffenders = await database('sla_timers')
      .where('account_id', account_id)
      .where('conversation_created_at', '>=', lastWeekStart.toISOString())
      .where('conversation_created_at', '<=', lastWeekEnd.toISOString())
      .where(function() {
        this.where('first_response_breached', true)
            .orWhere('resolution_breached', true);
      })
      .orderBy('updated_at', 'desc')
      .limit(5)
      .select('conversation_id', 'first_response_breached', 'resolution_breached');
    
    // Check for Slack webhook in escalation rules
    const slackRules = await database('escalation_rules')
      .join('sla_rules', 'escalation_rules.sla_rule_id', 'sla_rules.id')
      .where('sla_rules.account_id', account_id)
      .where('escalation_rules.action_type', 'slack')
      .where('escalation_rules.enabled', true)
      .first();
    
    if (slackRules) {
      const config = JSON.parse(slackRules.action_config || '{}');
      await sendSlackDigest(config.webhookUrl, {
        weekStart: format(lastWeekStart, 'MMM d'),
        weekEnd: format(lastWeekEnd, 'MMM d'),
        total,
        frPercentage,
        resPercentage,
        slaPercentage,
        frBreached,
        resBreached,
        worstOffenders: worstOffenders.map(o => o.conversation_id)
      });
    }
    
    console.log(`Weekly digest generated for account ${account_id}`);
  }
  
  console.log('Weekly digest processing complete');
}

async function sendSlackDigest(
  webhookUrl: string,
  data: {
    weekStart: string;
    weekEnd: string;
    total: number;
    frPercentage: string;
    resPercentage: string;
    slaPercentage: string;
    frBreached: number;
    resBreached: number;
    worstOffenders: number[];
  }
): Promise<void> {
  const payload = {
    blocks: [
      {
        type: 'header',
        text: {
          type: 'plain_text',
          text: `📊 SLA Weekly Digest (${data.weekStart} - ${data.weekEnd})`,
          emoji: true
        }
      },
      {
        type: 'section',
        fields: [
          {
            type: 'mrkdwn',
            text: `*Total Conversations:*\n${data.total}`
          },
          {
            type: 'mrkdwn',
            text: `*SLA Met:*\n${data.slaPercentage}%`
          },
          {
            type: 'mrkdwn',
            text: `*First Response On-Time:*\n${data.frPercentage}% (${data.frBreached} breached)`
          },
          {
            type: 'mrkdwn',
            text: `*Resolution On-Time:*\n${data.resPercentage}% (${data.resBreached} breached)`
          }
        ]
      }
    ]
  };
  
  if (data.worstOffenders.length > 0) {
    payload.blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Breached Conversations:* ${data.worstOffenders.map(id => `#${id}`).join(', ')}`
      }
    } as any);
  }
  
  try {
    await axios.post(webhookUrl, payload);
    console.log('Slack digest sent successfully');
  } catch (error) {
    console.error('Failed to send Slack digest:', error);
  }
}
