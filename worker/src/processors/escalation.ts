import { Job } from 'bullmq';
import knex, { Knex } from 'knex';
import axios from 'axios';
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

interface EscalationJobData {
  conversationId: number;
  accountId: number;
  slaTimerId: string;
  slaRuleId: string;
  triggerType: string;
}

export async function processEscalation(job: Job<EscalationJobData>): Promise<void> {
  const { conversationId, accountId, slaTimerId, slaRuleId, triggerType } = job.data;
  const database = await getDb();
  
  console.log(`Processing escalation for conversation ${conversationId}, trigger: ${triggerType}`);
  
  // Get escalation rules for this SLA rule and trigger type
  const escalationRules = await database('escalation_rules')
    .where('sla_rule_id', slaRuleId)
    .where('trigger_type', triggerType)
    .where('enabled', true)
    .orderBy('order', 'asc');
  
  if (escalationRules.length === 0) {
    console.log(`No escalation rules found for ${triggerType}`);
    return;
  }
  
  // Get Chatwoot config for API calls
  const chatwootConfig = await database('chatwoot_config')
    .where('account_id', accountId)
    .first();
  
  for (const rule of escalationRules) {
    const actionConfig = JSON.parse(rule.action_config || '{}');
    let success = false;
    let errorMessage: string | undefined;
    let actionResult: any;
    
    try {
      switch (rule.action_type) {
        case 'reassign':
          actionResult = await executeReassign(chatwootConfig, conversationId, actionConfig);
          success = actionResult.success;
          break;
          
        case 'slack':
          actionResult = await executeSlack(accountId, conversationId, triggerType, actionConfig);
          success = actionResult.success;
          break;
          
        case 'email':
          actionResult = await executeEmail(accountId, conversationId, triggerType, actionConfig);
          success = actionResult.success;
          break;
          
        case 'webhook':
          actionResult = await executeWebhook(accountId, conversationId, triggerType, actionConfig);
          success = actionResult.success;
          break;
          
        case 'note':
          actionResult = await executeNote(chatwootConfig, conversationId, triggerType, actionConfig);
          success = actionResult.success;
          break;
          
        default:
          console.log(`Unknown action type: ${rule.action_type}`);
          continue;
      }
    } catch (error) {
      success = false;
      errorMessage = error instanceof Error ? error.message : 'Unknown error';
      console.error(`Escalation action failed:`, error);
    }
    
    // Log the escalation
    await database('escalation_logs').insert({
      id: require('crypto').randomUUID(),
      sla_timer_id: slaTimerId,
      conversation_id: conversationId,
      escalation_rule_id: rule.id,
      trigger_type: triggerType,
      action_type: rule.action_type,
      action_result: JSON.stringify(actionResult),
      success,
      error_message: errorMessage,
      executed_at: new Date().toISOString()
    });
    
    console.log(`Escalation ${rule.action_type} ${success ? 'succeeded' : 'failed'} for conversation ${conversationId}`);
  }
}

async function executeReassign(
  config: any,
  conversationId: number,
  actionConfig: { assigneeId?: number; teamId?: number }
): Promise<{ success: boolean }> {
  if (!config) {
    console.error('No Chatwoot config available');
    return { success: false };
  }
  
  try {
    await axios.post(
      `${config.api_url}/api/v1/accounts/${config.account_id}/conversations/${conversationId}/assignments`,
      {
        assignee_id: actionConfig.assigneeId,
        team_id: actionConfig.teamId
      },
      {
        headers: {
          'api_access_token': config.api_token,
          'Content-Type': 'application/json'
        }
      }
    );
    return { success: true };
  } catch (error) {
    console.error('Reassign failed:', error);
    return { success: false };
  }
}

async function executeSlack(
  accountId: number,
  conversationId: number,
  triggerType: string,
  config: { webhookUrl: string; channel?: string; mentionUsers?: string[] }
): Promise<{ success: boolean }> {
  const emoji = triggerType.includes('breach') ? '🚨' : '⚠️';
  const status = triggerType.replace(/_/g, ' ').toUpperCase();
  const mentions = config.mentionUsers?.map(u => `<@${u}>`).join(' ') || '';
  
  const payload = {
    channel: config.channel,
    text: `${emoji} SLA ${status} - Conversation #${conversationId} ${mentions}`,
    blocks: [
      {
        type: 'header',
        text: {
          type: 'plain_text',
          text: `${emoji} SLA ${status}`,
          emoji: true
        }
      },
      {
        type: 'section',
        fields: [
          {
            type: 'mrkdwn',
            text: `*Conversation:* #${conversationId}`
          },
          {
            type: 'mrkdwn',
            text: `*Account:* ${accountId}`
          }
        ]
      }
    ]
  };
  
  try {
    await axios.post(config.webhookUrl, payload);
    return { success: true };
  } catch (error) {
    console.error('Slack notification failed:', error);
    return { success: false };
  }
}

async function executeEmail(
  accountId: number,
  conversationId: number,
  triggerType: string,
  config: { to: string[]; subject?: string }
): Promise<{ success: boolean }> {
  // Placeholder - in production, integrate with nodemailer or email API
  const status = triggerType.replace(/_/g, ' ').toUpperCase();
  console.log(`[EMAIL] Would send to ${config.to.join(', ')}: SLA ${status} - Conversation #${conversationId}`);
  return { success: true };
}

async function executeWebhook(
  accountId: number,
  conversationId: number,
  triggerType: string,
  config: { url: string; method?: string; headers?: Record<string, string> }
): Promise<{ success: boolean }> {
  const payload = {
    event: 'sla_escalation',
    trigger: triggerType,
    conversationId,
    accountId,
    timestamp: new Date().toISOString()
  };
  
  try {
    await axios({
      method: (config.method || 'POST') as any,
      url: config.url,
      headers: config.headers,
      data: payload
    });
    return { success: true };
  } catch (error) {
    console.error('Webhook failed:', error);
    return { success: false };
  }
}

async function executeNote(
  config: any,
  conversationId: number,
  triggerType: string,
  actionConfig: { message: string }
): Promise<{ success: boolean }> {
  if (!config) {
    console.error('No Chatwoot config available');
    return { success: false };
  }
  
  const status = triggerType.replace(/_/g, ' ').toUpperCase();
  const message = actionConfig.message.replace('{{status}}', status);
  
  try {
    await axios.post(
      `${config.api_url}/api/v1/accounts/${config.account_id}/conversations/${conversationId}/messages`,
      {
        content: message,
        message_type: 'activity',
        private: true
      },
      {
        headers: {
          'api_access_token': config.api_token,
          'Content-Type': 'application/json'
        }
      }
    );
    return { success: true };
  } catch (error) {
    console.error('Note failed:', error);
    return { success: false };
  }
}
