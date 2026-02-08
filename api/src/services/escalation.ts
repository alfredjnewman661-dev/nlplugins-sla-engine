import { v4 as uuidv4 } from 'uuid';
import axios from 'axios';
import { getDb } from '../models/database';
import { assignConversation, addNoteToConversation, getConversation } from './chatwoot';

export type TriggerType = 
  | 'first_response_warning' 
  | 'first_response_breach' 
  | 'resolution_warning' 
  | 'resolution_breach';

export type ActionType = 'reassign' | 'slack' | 'email' | 'webhook' | 'label' | 'note';

export interface EscalationRule {
  id: string;
  slaRuleId: string;
  triggerType: TriggerType;
  triggerThreshold?: number; // for warnings, percentage
  actionType: ActionType;
  actionConfig: Record<string, any>;
  enabled: boolean;
  order: number;
}

export interface ReassignConfig {
  assigneeId?: number;
  teamId?: number;
}

export interface SlackConfig {
  webhookUrl: string;
  channel?: string;
  mentionUsers?: string[];
}

export interface EmailConfig {
  to: string[];
  cc?: string[];
  subject?: string;
  smtpHost?: string;
  smtpPort?: number;
  smtpUser?: string;
  smtpPass?: string;
}

export interface WebhookConfig {
  url: string;
  method?: 'GET' | 'POST' | 'PUT';
  headers?: Record<string, string>;
  includeConversation?: boolean;
}

export interface LabelConfig {
  labels: string[];
}

export interface NoteConfig {
  message: string;
}

export async function getEscalationRules(slaRuleId: string): Promise<EscalationRule[]> {
  const db = getDb();
  const rows = await db('escalation_rules')
    .where('sla_rule_id', slaRuleId)
    .orderBy('order', 'asc');
  
  return rows.map(parseEscalationRow);
}

export async function getEscalationRulesForTrigger(
  slaRuleId: string, 
  triggerType: TriggerType
): Promise<EscalationRule[]> {
  const db = getDb();
  const rows = await db('escalation_rules')
    .where('sla_rule_id', slaRuleId)
    .where('trigger_type', triggerType)
    .where('enabled', true)
    .orderBy('order', 'asc');
  
  return rows.map(parseEscalationRow);
}

export async function createEscalationRule(rule: Omit<EscalationRule, 'id'>): Promise<EscalationRule> {
  const db = getDb();
  const id = uuidv4();
  
  await db('escalation_rules').insert({
    id,
    sla_rule_id: rule.slaRuleId,
    trigger_type: rule.triggerType,
    trigger_threshold: rule.triggerThreshold,
    action_type: rule.actionType,
    action_config: JSON.stringify(rule.actionConfig),
    enabled: rule.enabled,
    order: rule.order
  });
  
  return { ...rule, id };
}

export async function updateEscalationRule(id: string, updates: Partial<EscalationRule>): Promise<void> {
  const db = getDb();
  const updateData: any = {};
  
  if (updates.triggerType !== undefined) updateData.trigger_type = updates.triggerType;
  if (updates.triggerThreshold !== undefined) updateData.trigger_threshold = updates.triggerThreshold;
  if (updates.actionType !== undefined) updateData.action_type = updates.actionType;
  if (updates.actionConfig !== undefined) updateData.action_config = JSON.stringify(updates.actionConfig);
  if (updates.enabled !== undefined) updateData.enabled = updates.enabled;
  if (updates.order !== undefined) updateData.order = updates.order;
  
  await db('escalation_rules').where('id', id).update(updateData);
}

export async function deleteEscalationRule(id: string): Promise<void> {
  const db = getDb();
  await db('escalation_rules').where('id', id).delete();
}

/**
 * Execute an escalation action
 */
export async function executeEscalation(
  rule: EscalationRule,
  conversationId: number,
  accountId: number,
  slaTimerId: string
): Promise<{ success: boolean; error?: string }> {
  const db = getDb();
  const logId = uuidv4();
  
  let success = false;
  let errorMessage: string | undefined;
  let actionResult: any;
  
  try {
    switch (rule.actionType) {
      case 'reassign':
        actionResult = await executeReassign(accountId, conversationId, rule.actionConfig as ReassignConfig);
        success = actionResult.success;
        break;
        
      case 'slack':
        actionResult = await executeSlack(accountId, conversationId, rule.triggerType, rule.actionConfig as SlackConfig);
        success = actionResult.success;
        break;
        
      case 'email':
        actionResult = await executeEmail(accountId, conversationId, rule.triggerType, rule.actionConfig as EmailConfig);
        success = actionResult.success;
        break;
        
      case 'webhook':
        actionResult = await executeWebhook(accountId, conversationId, rule.triggerType, rule.actionConfig as WebhookConfig);
        success = actionResult.success;
        break;
        
      case 'label':
        actionResult = await executeLabel(accountId, conversationId, rule.actionConfig as LabelConfig);
        success = actionResult.success;
        break;
        
      case 'note':
        actionResult = await executeNote(accountId, conversationId, rule.triggerType, rule.actionConfig as NoteConfig);
        success = actionResult.success;
        break;
        
      default:
        throw new Error(`Unknown action type: ${rule.actionType}`);
    }
  } catch (error) {
    success = false;
    errorMessage = error instanceof Error ? error.message : 'Unknown error';
    console.error(`Escalation failed for conversation ${conversationId}:`, error);
  }
  
  // Log the escalation
  await db('escalation_logs').insert({
    id: logId,
    sla_timer_id: slaTimerId,
    conversation_id: conversationId,
    escalation_rule_id: rule.id,
    trigger_type: rule.triggerType,
    action_type: rule.actionType,
    action_result: JSON.stringify(actionResult),
    success,
    error_message: errorMessage,
    executed_at: new Date().toISOString()
  });
  
  return { success, error: errorMessage };
}

async function executeReassign(
  accountId: number, 
  conversationId: number, 
  config: ReassignConfig
): Promise<{ success: boolean }> {
  const success = await assignConversation(accountId, conversationId, config.assigneeId, config.teamId);
  return { success };
}

async function executeSlack(
  accountId: number,
  conversationId: number,
  triggerType: TriggerType,
  config: SlackConfig
): Promise<{ success: boolean }> {
  const conversation = await getConversation(accountId, conversationId);
  
  const emoji = triggerType.includes('breach') ? '🚨' : '⚠️';
  const status = triggerType.replace('_', ' ').toUpperCase();
  
  const mentions = config.mentionUsers?.map(u => `<@${u}>`).join(' ') || '';
  
  const payload = {
    channel: config.channel,
    text: `${emoji} SLA ${status} ${mentions}`,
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
            text: `*Contact:* ${conversation?.contact.name || 'Unknown'}`
          },
          {
            type: 'mrkdwn',
            text: `*Assignee:* ${conversation?.assignee?.name || 'Unassigned'}`
          },
          {
            type: 'mrkdwn',
            text: `*Status:* ${conversation?.status || 'Unknown'}`
          }
        ]
      },
      {
        type: 'actions',
        elements: [
          {
            type: 'button',
            text: {
              type: 'plain_text',
              text: 'View Conversation'
            },
            url: `${process.env.CHATWOOT_URL || 'https://app.chatwoot.com'}/app/accounts/${accountId}/conversations/${conversationId}`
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
  triggerType: TriggerType,
  config: EmailConfig
): Promise<{ success: boolean }> {
  // For now, we'll use a webhook to an email service
  // In production, you'd integrate with nodemailer or an email API
  
  const conversation = await getConversation(accountId, conversationId);
  const status = triggerType.replace('_', ' ').toUpperCase();
  
  const subject = config.subject || `SLA ${status} - Conversation #${conversationId}`;
  const body = `
    SLA Alert: ${status}
    
    Conversation: #${conversationId}
    Contact: ${conversation?.contact.name || 'Unknown'}
    Email: ${conversation?.contact.email || 'N/A'}
    Assignee: ${conversation?.assignee?.name || 'Unassigned'}
    Status: ${conversation?.status || 'Unknown'}
    
    Please take action immediately.
  `;
  
  // This is a placeholder - in production, use nodemailer or email API
  console.log(`[EMAIL] To: ${config.to.join(', ')}\nSubject: ${subject}\n${body}`);
  
  return { success: true };
}

async function executeWebhook(
  accountId: number,
  conversationId: number,
  triggerType: TriggerType,
  config: WebhookConfig
): Promise<{ success: boolean }> {
  let payload: any = {
    event: 'sla_escalation',
    trigger: triggerType,
    conversationId,
    accountId,
    timestamp: new Date().toISOString()
  };
  
  if (config.includeConversation) {
    const conversation = await getConversation(accountId, conversationId);
    payload.conversation = conversation;
  }
  
  try {
    const method = config.method || 'POST';
    await axios({
      method,
      url: config.url,
      headers: config.headers,
      data: method !== 'GET' ? payload : undefined,
      params: method === 'GET' ? payload : undefined
    });
    return { success: true };
  } catch (error) {
    console.error('Webhook failed:', error);
    return { success: false };
  }
}

async function executeLabel(
  accountId: number,
  conversationId: number,
  config: LabelConfig
): Promise<{ success: boolean }> {
  // Would need to implement addLabelToConversation in chatwoot service
  console.log(`[LABEL] Adding labels ${config.labels.join(', ')} to conversation ${conversationId}`);
  return { success: true };
}

async function executeNote(
  accountId: number,
  conversationId: number,
  triggerType: TriggerType,
  config: NoteConfig
): Promise<{ success: boolean }> {
  const status = triggerType.replace('_', ' ').toUpperCase();
  const message = config.message.replace('{{status}}', status);
  
  const success = await addNoteToConversation(accountId, conversationId, message);
  return { success };
}

function parseEscalationRow(row: any): EscalationRule {
  return {
    id: row.id,
    slaRuleId: row.sla_rule_id,
    triggerType: row.trigger_type,
    triggerThreshold: row.trigger_threshold,
    actionType: row.action_type,
    actionConfig: JSON.parse(row.action_config || '{}'),
    enabled: row.enabled,
    order: row.order
  };
}

export async function getEscalationLogs(
  filters: { conversationId?: number; slaTimerId?: string; limit?: number }
): Promise<any[]> {
  const db = getDb();
  let query = db('escalation_logs').orderBy('executed_at', 'desc');
  
  if (filters.conversationId) {
    query = query.where('conversation_id', filters.conversationId);
  }
  if (filters.slaTimerId) {
    query = query.where('sla_timer_id', filters.slaTimerId);
  }
  if (filters.limit) {
    query = query.limit(filters.limit);
  }
  
  return query;
}
