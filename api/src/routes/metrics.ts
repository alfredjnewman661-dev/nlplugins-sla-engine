import { Router, Request, Response } from 'express';
import { getDb } from '../models/database';
import { format, subDays, startOfDay, endOfDay, subWeeks, subMonths } from 'date-fns';

export const metricsRouter = Router();

// GET /api/v1/metrics/summary?accountId=1&period=week
metricsRouter.get('/summary', async (req: Request, res: Response) => {
  try {
    const accountId = parseInt(req.query.accountId as string);
    const period = (req.query.period as string) || 'week';
    
    if (isNaN(accountId)) {
      return res.status(400).json({ error: 'accountId is required' });
    }
    
    const db = getDb();
    const now = new Date();
    let startDate: Date;
    
    switch (period) {
      case 'day':
        startDate = startOfDay(now);
        break;
      case 'week':
        startDate = subWeeks(now, 1);
        break;
      case 'month':
        startDate = subMonths(now, 1);
        break;
      default:
        startDate = subWeeks(now, 1);
    }
    
    // Get timer statistics
    const stats = await db('sla_timers')
      .where('account_id', accountId)
      .where('created_at', '>=', startDate.toISOString())
      .select(
        db.raw('COUNT(*) as total'),
        db.raw('SUM(CASE WHEN first_response_breached = 1 OR first_response_breached = true THEN 1 ELSE 0 END) as first_response_breached'),
        db.raw('SUM(CASE WHEN resolution_breached = 1 OR resolution_breached = true THEN 1 ELSE 0 END) as resolution_breached'),
        db.raw('SUM(CASE WHEN status = \'met\' THEN 1 ELSE 0 END) as sla_met')
      )
      .first();
    
    // Calculate averages
    const avgStats = await db('sla_timers')
      .where('account_id', accountId)
      .where('created_at', '>=', startDate.toISOString())
      .whereNotNull('first_response_at')
      .select(
        db.raw('AVG(CAST((julianday(first_response_at) - julianday(conversation_created_at)) * 86400 AS INTEGER)) as avg_first_response'),
        db.raw('AVG(CAST((julianday(resolved_at) - julianday(conversation_created_at)) * 86400 AS INTEGER)) as avg_resolution')
      )
      .first();
    
    const total = parseInt(stats?.total || '0');
    const firstResponseBreached = parseInt(stats?.first_response_breached || '0');
    const resolutionBreached = parseInt(stats?.resolution_breached || '0');
    const slaMet = parseInt(stats?.sla_met || '0');
    
    res.json({
      data: {
        period,
        startDate: startDate.toISOString(),
        endDate: now.toISOString(),
        totalConversations: total,
        slaMetPercentage: total > 0 ? ((slaMet / total) * 100).toFixed(1) : 0,
        firstResponse: {
          breached: firstResponseBreached,
          met: total - firstResponseBreached,
          percentage: total > 0 ? (((total - firstResponseBreached) / total) * 100).toFixed(1) : 100,
          avgTimeSeconds: Math.round(avgStats?.avg_first_response || 0)
        },
        resolution: {
          breached: resolutionBreached,
          met: total - resolutionBreached,
          percentage: total > 0 ? (((total - resolutionBreached) / total) * 100).toFixed(1) : 100,
          avgTimeSeconds: Math.round(avgStats?.avg_resolution || 0)
        }
      }
    });
  } catch (error) {
    console.error('Failed to get metrics summary:', error);
    res.status(500).json({ error: 'Failed to get metrics summary' });
  }
});

// GET /api/v1/metrics/daily?accountId=1&days=7
metricsRouter.get('/daily', async (req: Request, res: Response) => {
  try {
    const accountId = parseInt(req.query.accountId as string);
    const days = parseInt(req.query.days as string) || 7;
    
    if (isNaN(accountId)) {
      return res.status(400).json({ error: 'accountId is required' });
    }
    
    const db = getDb();
    const startDate = subDays(new Date(), days);
    
    // Get daily aggregates from sla_metrics table
    const metrics = await db('sla_metrics')
      .where('account_id', accountId)
      .where('date', '>=', format(startDate, 'yyyy-MM-dd'))
      .orderBy('date', 'asc');
    
    // If no pre-aggregated data, calculate from timers
    if (metrics.length === 0) {
      const timers = await db('sla_timers')
        .where('account_id', accountId)
        .where('created_at', '>=', startDate.toISOString())
        .select(
          db.raw('DATE(created_at) as date'),
          db.raw('COUNT(*) as total'),
          db.raw('SUM(CASE WHEN first_response_breached = 1 OR first_response_breached = true THEN 1 ELSE 0 END) as first_response_breached'),
          db.raw('SUM(CASE WHEN resolution_breached = 1 OR resolution_breached = true THEN 1 ELSE 0 END) as resolution_breached')
        )
        .groupBy(db.raw('DATE(created_at)'))
        .orderBy('date', 'asc');
      
      res.json({ data: timers });
      return;
    }
    
    res.json({ data: metrics });
  } catch (error) {
    console.error('Failed to get daily metrics:', error);
    res.status(500).json({ error: 'Failed to get daily metrics' });
  }
});

// GET /api/v1/metrics/by-inbox?accountId=1&period=week
metricsRouter.get('/by-inbox', async (req: Request, res: Response) => {
  try {
    const accountId = parseInt(req.query.accountId as string);
    const period = (req.query.period as string) || 'week';
    
    if (isNaN(accountId)) {
      return res.status(400).json({ error: 'accountId is required' });
    }
    
    const db = getDb();
    const startDate = period === 'month' ? subMonths(new Date(), 1) : subWeeks(new Date(), 1);
    
    // This would need inbox_id in the timers table
    // For now, return aggregated metrics by inbox from the metrics table
    const metrics = await db('sla_metrics')
      .where('account_id', accountId)
      .where('date', '>=', format(startDate, 'yyyy-MM-dd'))
      .whereNotNull('inbox_id')
      .select('inbox_id')
      .sum('total_conversations as total')
      .sum('first_response_met as first_response_met')
      .sum('first_response_breached as first_response_breached')
      .sum('resolution_met as resolution_met')
      .sum('resolution_breached as resolution_breached')
      .groupBy('inbox_id');
    
    res.json({ data: metrics });
  } catch (error) {
    console.error('Failed to get inbox metrics:', error);
    res.status(500).json({ error: 'Failed to get inbox metrics' });
  }
});

// GET /api/v1/metrics/worst-offenders?accountId=1&limit=10
metricsRouter.get('/worst-offenders', async (req: Request, res: Response) => {
  try {
    const accountId = parseInt(req.query.accountId as string);
    const limit = parseInt(req.query.limit as string) || 10;
    
    if (isNaN(accountId)) {
      return res.status(400).json({ error: 'accountId is required' });
    }
    
    const db = getDb();
    const startDate = subWeeks(new Date(), 1);
    
    // Get conversations with the longest breach times
    const offenders = await db('sla_timers')
      .where('account_id', accountId)
      .where('created_at', '>=', startDate.toISOString())
      .where(function() {
        this.where('first_response_breached', true)
            .orWhere('resolution_breached', true);
      })
      .orderBy('updated_at', 'desc')
      .limit(limit);
    
    res.json({ data: offenders });
  } catch (error) {
    console.error('Failed to get worst offenders:', error);
    res.status(500).json({ error: 'Failed to get worst offenders' });
  }
});

// GET /api/v1/metrics/export?accountId=1&format=csv
metricsRouter.get('/export', async (req: Request, res: Response) => {
  try {
    const accountId = parseInt(req.query.accountId as string);
    const exportFormat = (req.query.format as string) || 'json';
    const period = (req.query.period as string) || 'week';
    
    if (isNaN(accountId)) {
      return res.status(400).json({ error: 'accountId is required' });
    }
    
    const db = getDb();
    const startDate = period === 'month' ? subMonths(new Date(), 1) : subWeeks(new Date(), 1);
    
    const timers = await db('sla_timers')
      .where('account_id', accountId)
      .where('created_at', '>=', startDate.toISOString())
      .orderBy('created_at', 'desc');
    
    if (exportFormat === 'csv') {
      const headers = [
        'conversation_id',
        'created_at',
        'first_response_due_at',
        'first_response_at',
        'first_response_breached',
        'resolution_due_at',
        'resolved_at',
        'resolution_breached',
        'status'
      ];
      
      const rows = timers.map(t => [
        t.conversation_id,
        t.conversation_created_at,
        t.first_response_due_at,
        t.first_response_at || '',
        t.first_response_breached ? 'Yes' : 'No',
        t.resolution_due_at,
        t.resolved_at || '',
        t.resolution_breached ? 'Yes' : 'No',
        t.status
      ].join(','));
      
      const csv = [headers.join(','), ...rows].join('\n');
      
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename=sla-report-${format(new Date(), 'yyyy-MM-dd')}.csv`);
      res.send(csv);
      return;
    }
    
    res.json({ data: timers });
  } catch (error) {
    console.error('Failed to export metrics:', error);
    res.status(500).json({ error: 'Failed to export metrics' });
  }
});
