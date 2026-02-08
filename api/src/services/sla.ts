import { v4 as uuidv4 } from 'uuid';
import { getDb } from '../models/database';
import { setTimerState, getTimerState, deleteTimerState, TimerState } from './redis';
import { getBusinessHours, calculateBusinessDeadline } from './businessHours';
import { queueEscalation, queueMetricsUpdate } from './queue';
import { addMinutes } from 'date-fns';

export interface SlaRule {
  id: string;
  name: string;
  description?: string;
  accountId: number;
  inboxIds: number[];
  labels: string[];
  priorities: string[];
  firstResponseTime: number; // minutes
  resolutionTime: number; // minutes
  useBusinessHours: boolean;
  businessHoursId?: string;
  warningThreshold: number; // percentage (e.g., 75)
  enabled: boolean;
  priority: number;
}

export interface SlaTimer {
  id: string;
  conversationId: number;
  accountId: number;
  slaRuleId: string;
  conversationCreatedAt: Date;
  firstResponseDueAt: Date | null;
  firstResponseAt: Date | null;
  resolutionDueAt: Date | null;
  resolvedAt: Date | null;
  status: 'active' | 'first_response_breached' | 'resolution_breached' | 'met';
  firstResponseBreached: boolean;
  resolutionBreached: boolean;
}

export interface ConversationData {
  id: number;
  accountId: number;
  inboxId: number;
  status: string;
  priority?: string;
  labels?: string[];
  createdAt: string;
  firstReplyCreatedAt?: string;
}

/**
 * Find the matching SLA rule for a conversation
 */
export async function findMatchingSlaRule(conversation: ConversationData): Promise<SlaRule | null> {
  const db = getDb();
  
  const rules = await db('sla_rules')
    .where('account_id', conversation.accountId)
    .where('enabled', true)
    .orderBy('priority', 'desc');
  
  for (const row of rules) {
    const rule = parseRuleRow(row);
    
    // Check inbox match
    if (rule.inboxIds.length > 0 && !rule.inboxIds.includes(conversation.inboxId)) {
      continue;
    }
    
    // Check priority match
    if (rule.priorities.length > 0 && conversation.priority && !rule.priorities.includes(conversation.priority)) {
      continue;
    }
    
    // Check label match (conversation must have at least one matching label)
    if (rule.labels.length > 0) {
      const conversationLabels = conversation.labels || [];
      const hasMatchingLabel = rule.labels.some(label => conversationLabels.includes(label));
      if (!hasMatchingLabel) {
        continue;
      }
    }
    
    return rule;
  }
  
  return null;
}

/**
 * Create or update SLA timer for a conversation
 */
export async function createSlaTimer(conversation: ConversationData): Promise<SlaTimer | null> {
  const rule = await findMatchingSlaRule(conversation);
  
  if (!rule) {
    console.log(`No SLA rule found for conversation ${conversation.id}`);
    return null;
  }
  
  const db = getDb();
  const conversationCreatedAt = new Date(conversation.createdAt);
  
  // Calculate deadlines
  let firstResponseDueAt: Date;
  let resolutionDueAt: Date;
  
  if (rule.useBusinessHours && rule.businessHoursId) {
    const businessHours = await getBusinessHours(rule.businessHoursId);
    if (businessHours) {
      firstResponseDueAt = calculateBusinessDeadline(conversationCreatedAt, rule.firstResponseTime, businessHours);
      resolutionDueAt = calculateBusinessDeadline(conversationCreatedAt, rule.resolutionTime, businessHours);
    } else {
      firstResponseDueAt = addMinutes(conversationCreatedAt, rule.firstResponseTime);
      resolutionDueAt = addMinutes(conversationCreatedAt, rule.resolutionTime);
    }
  } else {
    firstResponseDueAt = addMinutes(conversationCreatedAt, rule.firstResponseTime);
    resolutionDueAt = addMinutes(conversationCreatedAt, rule.resolutionTime);
  }
  
  const timerId = uuidv4();
  const timer: SlaTimer = {
    id: timerId,
    conversationId: conversation.id,
    accountId: conversation.accountId,
    slaRuleId: rule.id,
    conversationCreatedAt,
    firstResponseDueAt,
    firstResponseAt: null,
    resolutionDueAt,
    resolvedAt: null,
    status: 'active',
    firstResponseBreached: false,
    resolutionBreached: false
  };
  
  // Save to database
  await db('sla_timers').insert({
    id: timer.id,
    conversation_id: timer.conversationId,
    account_id: timer.accountId,
    sla_rule_id: timer.slaRuleId,
    conversation_created_at: timer.conversationCreatedAt.toISOString(),
    first_response_due_at: timer.firstResponseDueAt?.toISOString(),
    resolution_due_at: timer.resolutionDueAt?.toISOString(),
    status: timer.status
  }).onConflict('conversation_id').merge();
  
  // Cache in Redis
  await setTimerState(conversation.id, {
    conversationId: conversation.id,
    accountId: conversation.accountId,
    slaRuleId: rule.id,
    firstResponseDueAt: timer.firstResponseDueAt?.toISOString() || null,
    resolutionDueAt: timer.resolutionDueAt?.toISOString() || null,
    firstResponseAt: null,
    resolvedAt: null,
    status: 'active',
    createdAt: timer.conversationCreatedAt.toISOString()
  });
  
  console.log(`Created SLA timer for conversation ${conversation.id}, first response due at ${firstResponseDueAt.toISOString()}`);
  
  return timer;
}

/**
 * Record first response for a conversation
 */
export async function recordFirstResponse(conversationId: number, responseTime: Date): Promise<void> {
  const db = getDb();
  
  const timer = await db('sla_timers').where('conversation_id', conversationId).first();
  if (!timer || timer.first_response_at) return;
  
  const dueAt = new Date(timer.first_response_due_at);
  const breached = responseTime > dueAt;
  const timeTaken = Math.floor((responseTime.getTime() - new Date(timer.conversation_created_at).getTime()) / 1000);
  
  await db('sla_timers')
    .where('conversation_id', conversationId)
    .update({
      first_response_at: responseTime.toISOString(),
      first_response_breached: breached,
      status: breached ? 'first_response_breached' : timer.status,
      updated_at: new Date().toISOString()
    });
  
  // Update Redis cache
  const state = await getTimerState(conversationId);
  if (state) {
    state.firstResponseAt = responseTime.toISOString();
    state.status = breached ? 'first_response_breached' : state.status;
    await setTimerState(conversationId, state);
  }
  
  // Queue metrics update
  await queueMetricsUpdate({
    accountId: timer.account_id,
    conversationId,
    eventType: 'first_response',
    timeTaken,
    breached,
    inboxId: undefined // Would need to be passed in
  });
  
  console.log(`Recorded first response for conversation ${conversationId}, breached: ${breached}`);
}

/**
 * Record conversation resolution
 */
export async function recordResolution(conversationId: number, resolvedTime: Date): Promise<void> {
  const db = getDb();
  
  const timer = await db('sla_timers').where('conversation_id', conversationId).first();
  if (!timer || timer.resolved_at) return;
  
  const dueAt = new Date(timer.resolution_due_at);
  const breached = resolvedTime > dueAt;
  const timeTaken = Math.floor((resolvedTime.getTime() - new Date(timer.conversation_created_at).getTime()) / 1000);
  
  const newStatus = breached ? 'resolution_breached' : 'met';
  
  await db('sla_timers')
    .where('conversation_id', conversationId)
    .update({
      resolved_at: resolvedTime.toISOString(),
      resolution_breached: breached,
      status: newStatus,
      updated_at: new Date().toISOString()
    });
  
  // Update Redis cache
  const state = await getTimerState(conversationId);
  if (state) {
    state.resolvedAt = resolvedTime.toISOString();
    state.status = newStatus;
    await setTimerState(conversationId, state);
  }
  
  // Queue metrics update
  await queueMetricsUpdate({
    accountId: timer.account_id,
    conversationId,
    eventType: 'resolution',
    timeTaken,
    breached
  });
  
  console.log(`Recorded resolution for conversation ${conversationId}, breached: ${breached}`);
}

/**
 * Get timer status for dashboard display
 */
export async function getTimerStatus(conversationId: number): Promise<{
  firstResponse: TimerDisplayData | null;
  resolution: TimerDisplayData | null;
} | null> {
  const state = await getTimerState(conversationId);
  
  if (!state) {
    const db = getDb();
    const timer = await db('sla_timers').where('conversation_id', conversationId).first();
    if (!timer) return null;
    
    return formatTimerDisplay(timer);
  }
  
  return {
    firstResponse: state.firstResponseDueAt && !state.firstResponseAt ? {
      dueAt: state.firstResponseDueAt,
      completedAt: state.firstResponseAt,
      status: calculateTimerStatus(state.firstResponseDueAt, state.firstResponseAt)
    } : null,
    resolution: state.resolutionDueAt && !state.resolvedAt ? {
      dueAt: state.resolutionDueAt,
      completedAt: state.resolvedAt,
      status: calculateTimerStatus(state.resolutionDueAt, state.resolvedAt)
    } : null
  };
}

interface TimerDisplayData {
  dueAt: string;
  completedAt: string | null;
  status: 'ok' | 'warning' | 'breached';
}

function calculateTimerStatus(dueAt: string, completedAt: string | null): 'ok' | 'warning' | 'breached' {
  const now = new Date();
  const due = new Date(dueAt);
  
  if (completedAt) {
    return new Date(completedAt) <= due ? 'ok' : 'breached';
  }
  
  if (now > due) {
    return 'breached';
  }
  
  const totalTime = due.getTime() - (now.getTime() - (due.getTime() - now.getTime()));
  const elapsed = now.getTime();
  const percentRemaining = ((due.getTime() - now.getTime()) / (due.getTime() - elapsed)) * 100;
  
  return percentRemaining <= 25 ? 'warning' : 'ok';
}

function formatTimerDisplay(timer: any): { firstResponse: TimerDisplayData | null; resolution: TimerDisplayData | null } {
  return {
    firstResponse: timer.first_response_due_at && !timer.first_response_at ? {
      dueAt: timer.first_response_due_at,
      completedAt: timer.first_response_at,
      status: calculateTimerStatus(timer.first_response_due_at, timer.first_response_at)
    } : null,
    resolution: timer.resolution_due_at && !timer.resolved_at ? {
      dueAt: timer.resolution_due_at,
      completedAt: timer.resolved_at,
      status: calculateTimerStatus(timer.resolution_due_at, timer.resolved_at)
    } : null
  };
}

function parseRuleRow(row: any): SlaRule {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    accountId: row.account_id,
    inboxIds: JSON.parse(row.inbox_ids || '[]'),
    labels: JSON.parse(row.labels || '[]'),
    priorities: JSON.parse(row.priorities || '[]'),
    firstResponseTime: row.first_response_time,
    resolutionTime: row.resolution_time,
    useBusinessHours: row.use_business_hours,
    businessHoursId: row.business_hours_id,
    warningThreshold: row.warning_threshold,
    enabled: row.enabled,
    priority: row.priority
  };
}

export async function getSlaRulesForAccount(accountId: number): Promise<SlaRule[]> {
  const db = getDb();
  const rows = await db('sla_rules').where('account_id', accountId).orderBy('priority', 'desc');
  return rows.map(parseRuleRow);
}

export async function getSlaRule(id: string): Promise<SlaRule | null> {
  const db = getDb();
  const row = await db('sla_rules').where('id', id).first();
  return row ? parseRuleRow(row) : null;
}

export async function createSlaRule(rule: Omit<SlaRule, 'id'>): Promise<SlaRule> {
  const db = getDb();
  const id = uuidv4();
  
  await db('sla_rules').insert({
    id,
    name: rule.name,
    description: rule.description,
    account_id: rule.accountId,
    inbox_ids: JSON.stringify(rule.inboxIds),
    labels: JSON.stringify(rule.labels),
    priorities: JSON.stringify(rule.priorities),
    first_response_time: rule.firstResponseTime,
    resolution_time: rule.resolutionTime,
    use_business_hours: rule.useBusinessHours,
    business_hours_id: rule.businessHoursId,
    warning_threshold: rule.warningThreshold,
    enabled: rule.enabled,
    priority: rule.priority
  });
  
  return { ...rule, id };
}

export async function updateSlaRule(id: string, updates: Partial<SlaRule>): Promise<SlaRule | null> {
  const db = getDb();
  
  const updateData: any = { updated_at: new Date().toISOString() };
  if (updates.name !== undefined) updateData.name = updates.name;
  if (updates.description !== undefined) updateData.description = updates.description;
  if (updates.inboxIds !== undefined) updateData.inbox_ids = JSON.stringify(updates.inboxIds);
  if (updates.labels !== undefined) updateData.labels = JSON.stringify(updates.labels);
  if (updates.priorities !== undefined) updateData.priorities = JSON.stringify(updates.priorities);
  if (updates.firstResponseTime !== undefined) updateData.first_response_time = updates.firstResponseTime;
  if (updates.resolutionTime !== undefined) updateData.resolution_time = updates.resolutionTime;
  if (updates.useBusinessHours !== undefined) updateData.use_business_hours = updates.useBusinessHours;
  if (updates.businessHoursId !== undefined) updateData.business_hours_id = updates.businessHoursId;
  if (updates.warningThreshold !== undefined) updateData.warning_threshold = updates.warningThreshold;
  if (updates.enabled !== undefined) updateData.enabled = updates.enabled;
  if (updates.priority !== undefined) updateData.priority = updates.priority;
  
  await db('sla_rules').where('id', id).update(updateData);
  
  return getSlaRule(id);
}

export async function deleteSlaRule(id: string): Promise<void> {
  const db = getDb();
  await db('sla_rules').where('id', id).delete();
}
