import { Router, Request, Response } from 'express';
import { getDb } from '../models/database';
import { getEscalationLogs } from '../services/escalation';
import { saveChatwootConfig, getChatwootConfig } from '../services/chatwoot';
import { z } from 'zod';

export const escalationsRouter = Router();

// GET /api/v1/escalations/logs?conversationId=123
escalationsRouter.get('/logs', async (req: Request, res: Response) => {
  try {
    const conversationId = req.query.conversationId 
      ? parseInt(req.query.conversationId as string) 
      : undefined;
    const limit = parseInt(req.query.limit as string) || 50;
    
    const logs = await getEscalationLogs({ conversationId, limit });
    res.json({ data: logs });
  } catch (error) {
    console.error('Failed to get escalation logs:', error);
    res.status(500).json({ error: 'Failed to get escalation logs' });
  }
});

// GET /api/v1/escalations/stats?accountId=1
escalationsRouter.get('/stats', async (req: Request, res: Response) => {
  try {
    const accountId = parseInt(req.query.accountId as string);
    if (isNaN(accountId)) {
      return res.status(400).json({ error: 'accountId is required' });
    }
    
    const db = getDb();
    
    // Get escalation stats for the last 7 days
    const stats = await db('escalation_logs')
      .join('sla_timers', 'escalation_logs.sla_timer_id', 'sla_timers.id')
      .where('sla_timers.account_id', accountId)
      .where('escalation_logs.executed_at', '>=', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString())
      .select(
        db.raw('COUNT(*) as total'),
        db.raw('SUM(CASE WHEN escalation_logs.success = 1 OR escalation_logs.success = true THEN 1 ELSE 0 END) as successful'),
        db.raw('COUNT(DISTINCT escalation_logs.conversation_id) as unique_conversations')
      )
      .first();
    
    // Get by action type
    const byActionType = await db('escalation_logs')
      .join('sla_timers', 'escalation_logs.sla_timer_id', 'sla_timers.id')
      .where('sla_timers.account_id', accountId)
      .where('escalation_logs.executed_at', '>=', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString())
      .select('action_type')
      .count('* as count')
      .groupBy('action_type');
    
    // Get by trigger type
    const byTriggerType = await db('escalation_logs')
      .join('sla_timers', 'escalation_logs.sla_timer_id', 'sla_timers.id')
      .where('sla_timers.account_id', accountId)
      .where('escalation_logs.executed_at', '>=', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString())
      .select('trigger_type')
      .count('* as count')
      .groupBy('trigger_type');
    
    res.json({
      data: {
        total: parseInt(stats?.total || '0'),
        successful: parseInt(stats?.successful || '0'),
        failed: parseInt(stats?.total || '0') - parseInt(stats?.successful || '0'),
        uniqueConversations: parseInt(stats?.unique_conversations || '0'),
        byActionType,
        byTriggerType
      }
    });
  } catch (error) {
    console.error('Failed to get escalation stats:', error);
    res.status(500).json({ error: 'Failed to get escalation stats' });
  }
});

// Chatwoot Configuration

const ChatwootConfigSchema = z.object({
  accountId: z.number().int().positive(),
  apiUrl: z.string().url(),
  apiToken: z.string().min(1),
  webhookSecret: z.string().optional()
});

// GET /api/v1/escalations/chatwoot-config?accountId=1
escalationsRouter.get('/chatwoot-config', async (req: Request, res: Response) => {
  try {
    const accountId = parseInt(req.query.accountId as string);
    if (isNaN(accountId)) {
      return res.status(400).json({ error: 'accountId is required' });
    }
    
    const config = await getChatwootConfig(accountId);
    
    if (!config) {
      return res.status(404).json({ error: 'Chatwoot config not found' });
    }
    
    // Don't expose full token
    res.json({
      data: {
        accountId: config.accountId,
        apiUrl: config.apiUrl,
        apiTokenConfigured: !!config.apiToken
      }
    });
  } catch (error) {
    console.error('Failed to get Chatwoot config:', error);
    res.status(500).json({ error: 'Failed to get Chatwoot config' });
  }
});

// POST /api/v1/escalations/chatwoot-config
escalationsRouter.post('/chatwoot-config', async (req: Request, res: Response) => {
  try {
    const parsed = ChatwootConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation failed', details: parsed.error.errors });
    }
    
    await saveChatwootConfig({
      accountId: parsed.data.accountId,
      apiUrl: parsed.data.apiUrl,
      apiToken: parsed.data.apiToken
    });
    
    // Also save webhook secret if provided
    if (parsed.data.webhookSecret) {
      const db = getDb();
      await db('chatwoot_config')
        .where('account_id', parsed.data.accountId)
        .update({ webhook_secret: parsed.data.webhookSecret });
    }
    
    res.status(201).json({ success: true });
  } catch (error) {
    console.error('Failed to save Chatwoot config:', error);
    res.status(500).json({ error: 'Failed to save Chatwoot config' });
  }
});

// POST /api/v1/escalations/test - Test escalation action
escalationsRouter.post('/test', async (req: Request, res: Response) => {
  try {
    const { actionType, actionConfig, accountId, conversationId } = req.body;
    
    if (!actionType || !actionConfig) {
      return res.status(400).json({ error: 'actionType and actionConfig are required' });
    }
    
    // Import and execute the escalation
    const { executeEscalation } = await import('../services/escalation');
    
    const testRule = {
      id: 'test',
      slaRuleId: 'test',
      triggerType: 'first_response_warning' as const,
      actionType,
      actionConfig,
      enabled: true,
      order: 0
    };
    
    const result = await executeEscalation(
      testRule,
      conversationId || 0,
      accountId || 0,
      'test'
    );
    
    res.json({ data: result });
  } catch (error) {
    console.error('Failed to test escalation:', error);
    res.status(500).json({ error: 'Failed to test escalation' });
  }
});
