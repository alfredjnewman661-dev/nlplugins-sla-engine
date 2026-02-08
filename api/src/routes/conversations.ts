import { Router, Request, Response } from 'express';
import { getDb } from '../models/database';
import { getTimerState, getActiveTimerIds } from '../services/redis';
import { getTimerStatus } from '../services/sla';

export const conversationsRouter = Router();

// GET /api/v1/conversations/:id/sla - Get SLA status for a conversation
conversationsRouter.get('/:id/sla', async (req: Request, res: Response) => {
  try {
    const conversationId = parseInt(req.params.id);
    if (isNaN(conversationId)) {
      return res.status(400).json({ error: 'Invalid conversation ID' });
    }
    
    const status = await getTimerStatus(conversationId);
    
    if (!status) {
      return res.status(404).json({ error: 'No SLA timer found for this conversation' });
    }
    
    res.json({ data: status });
  } catch (error) {
    console.error('Failed to get conversation SLA:', error);
    res.status(500).json({ error: 'Failed to get conversation SLA' });
  }
});

// GET /api/v1/conversations/:id/sla/timer - Get detailed timer for dashboard app
conversationsRouter.get('/:id/sla/timer', async (req: Request, res: Response) => {
  try {
    const conversationId = parseInt(req.params.id);
    if (isNaN(conversationId)) {
      return res.status(400).json({ error: 'Invalid conversation ID' });
    }
    
    // First try Redis cache
    let timerState = await getTimerState(conversationId);
    
    // Fallback to database
    if (!timerState) {
      const db = getDb();
      const timer = await db('sla_timers').where('conversation_id', conversationId).first();
      
      if (!timer) {
        return res.status(404).json({ error: 'No SLA timer found' });
      }
      
      timerState = {
        conversationId: timer.conversation_id,
        accountId: timer.account_id,
        slaRuleId: timer.sla_rule_id,
        firstResponseDueAt: timer.first_response_due_at,
        resolutionDueAt: timer.resolution_due_at,
        firstResponseAt: timer.first_response_at,
        resolvedAt: timer.resolved_at,
        status: timer.status,
        createdAt: timer.conversation_created_at
      };
    }
    
    const now = new Date();
    
    // Calculate timer display data
    const response = {
      conversationId,
      status: timerState.status,
      firstResponse: timerState.firstResponseDueAt ? {
        dueAt: timerState.firstResponseDueAt,
        completedAt: timerState.firstResponseAt,
        ...calculateTimeRemaining(timerState.firstResponseDueAt, timerState.firstResponseAt, now)
      } : null,
      resolution: timerState.resolutionDueAt ? {
        dueAt: timerState.resolutionDueAt,
        completedAt: timerState.resolvedAt,
        ...calculateTimeRemaining(timerState.resolutionDueAt, timerState.resolvedAt, now)
      } : null,
      serverTime: now.toISOString()
    };
    
    res.json({ data: response });
  } catch (error) {
    console.error('Failed to get timer:', error);
    res.status(500).json({ error: 'Failed to get timer' });
  }
});

// GET /api/v1/conversations/active?accountId=1 - Get all active SLA timers
conversationsRouter.get('/active', async (req: Request, res: Response) => {
  try {
    const accountId = parseInt(req.query.accountId as string);
    if (isNaN(accountId)) {
      return res.status(400).json({ error: 'accountId is required' });
    }
    
    const db = getDb();
    const timers = await db('sla_timers')
      .where('account_id', accountId)
      .whereIn('status', ['active', 'first_response_breached'])
      .whereNull('resolved_at')
      .orderBy('first_response_due_at', 'asc')
      .limit(100);
    
    const now = new Date();
    
    const data = timers.map(timer => ({
      conversationId: timer.conversation_id,
      status: timer.status,
      firstResponse: timer.first_response_due_at ? {
        dueAt: timer.first_response_due_at,
        completedAt: timer.first_response_at,
        ...calculateTimeRemaining(timer.first_response_due_at, timer.first_response_at, now)
      } : null,
      resolution: timer.resolution_due_at ? {
        dueAt: timer.resolution_due_at,
        completedAt: timer.resolved_at,
        ...calculateTimeRemaining(timer.resolution_due_at, timer.resolved_at, now)
      } : null
    }));
    
    res.json({ data, total: timers.length });
  } catch (error) {
    console.error('Failed to get active timers:', error);
    res.status(500).json({ error: 'Failed to get active timers' });
  }
});

// GET /api/v1/conversations/breached?accountId=1 - Get breached conversations
conversationsRouter.get('/breached', async (req: Request, res: Response) => {
  try {
    const accountId = parseInt(req.query.accountId as string);
    if (isNaN(accountId)) {
      return res.status(400).json({ error: 'accountId is required' });
    }
    
    const db = getDb();
    const timers = await db('sla_timers')
      .where('account_id', accountId)
      .where(function() {
        this.where('first_response_breached', true)
            .orWhere('resolution_breached', true);
      })
      .orderBy('updated_at', 'desc')
      .limit(100);
    
    res.json({ data: timers, total: timers.length });
  } catch (error) {
    console.error('Failed to get breached timers:', error);
    res.status(500).json({ error: 'Failed to get breached timers' });
  }
});

function calculateTimeRemaining(dueAt: string, completedAt: string | null, now: Date): {
  remainingMs: number;
  remainingFormatted: string;
  percentageElapsed: number;
  timerStatus: 'ok' | 'warning' | 'breached';
} {
  const due = new Date(dueAt);
  
  // If completed, calculate based on completion time
  if (completedAt) {
    const completed = new Date(completedAt);
    const breached = completed > due;
    return {
      remainingMs: 0,
      remainingFormatted: breached ? formatDuration(completed.getTime() - due.getTime()) + ' over' : 'Completed',
      percentageElapsed: 100,
      timerStatus: breached ? 'breached' : 'ok'
    };
  }
  
  const remainingMs = due.getTime() - now.getTime();
  
  if (remainingMs <= 0) {
    return {
      remainingMs,
      remainingFormatted: formatDuration(Math.abs(remainingMs)) + ' overdue',
      percentageElapsed: 100,
      timerStatus: 'breached'
    };
  }
  
  // Calculate percentage elapsed (assuming we know the start time)
  // For now, use a simple threshold-based approach
  const totalMs = due.getTime() - (now.getTime() - remainingMs * 2); // Approximate
  const percentageElapsed = Math.min(100, Math.max(0, ((totalMs - remainingMs) / totalMs) * 100));
  
  let timerStatus: 'ok' | 'warning' | 'breached' = 'ok';
  if (percentageElapsed >= 75) {
    timerStatus = 'warning';
  }
  
  return {
    remainingMs,
    remainingFormatted: formatDuration(remainingMs),
    percentageElapsed,
    timerStatus
  };
}

function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  
  if (days > 0) {
    return `${days}d ${hours % 24}h`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes % 60}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds % 60}s`;
  }
  return `${seconds}s`;
}
