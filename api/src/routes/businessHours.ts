import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { getDb } from '../models/database';
import { getBusinessHoursForAccount, isWithinBusinessHours } from '../services/businessHours';

export const businessHoursRouter = Router();

const DayScheduleSchema = z.object({
  start: z.string().regex(/^\d{2}:\d{2}$/),
  end: z.string().regex(/^\d{2}:\d{2}$/)
}).optional();

const CreateBusinessHoursSchema = z.object({
  name: z.string().min(1),
  accountId: z.number().int().positive(),
  timezone: z.string().default('UTC'),
  schedule: z.object({
    '0': DayScheduleSchema, // Sunday
    '1': DayScheduleSchema,
    '2': DayScheduleSchema,
    '3': DayScheduleSchema,
    '4': DayScheduleSchema,
    '5': DayScheduleSchema,
    '6': DayScheduleSchema  // Saturday
  }),
  holidays: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).default([])
});

// GET /api/v1/business-hours?accountId=1
businessHoursRouter.get('/', async (req: Request, res: Response) => {
  try {
    const accountId = parseInt(req.query.accountId as string);
    if (isNaN(accountId)) {
      return res.status(400).json({ error: 'accountId is required' });
    }
    
    const businessHours = await getBusinessHoursForAccount(accountId);
    res.json({ data: businessHours });
  } catch (error) {
    console.error('Failed to get business hours:', error);
    res.status(500).json({ error: 'Failed to get business hours' });
  }
});

// GET /api/v1/business-hours/:id
businessHoursRouter.get('/:id', async (req: Request, res: Response) => {
  try {
    const db = getDb();
    const row = await db('business_hours').where('id', req.params.id).first();
    
    if (!row) {
      return res.status(404).json({ error: 'Business hours not found' });
    }
    
    res.json({
      data: {
        id: row.id,
        name: row.name,
        accountId: row.account_id,
        timezone: row.timezone,
        schedule: JSON.parse(row.schedule || '{}'),
        holidays: JSON.parse(row.holidays || '[]')
      }
    });
  } catch (error) {
    console.error('Failed to get business hours:', error);
    res.status(500).json({ error: 'Failed to get business hours' });
  }
});

// POST /api/v1/business-hours
businessHoursRouter.post('/', async (req: Request, res: Response) => {
  try {
    const parsed = CreateBusinessHoursSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation failed', details: parsed.error.errors });
    }
    
    const db = getDb();
    const id = uuidv4();
    
    await db('business_hours').insert({
      id,
      name: parsed.data.name,
      account_id: parsed.data.accountId,
      timezone: parsed.data.timezone,
      schedule: JSON.stringify(parsed.data.schedule),
      holidays: JSON.stringify(parsed.data.holidays)
    });
    
    res.status(201).json({
      data: {
        id,
        ...parsed.data
      }
    });
  } catch (error) {
    console.error('Failed to create business hours:', error);
    res.status(500).json({ error: 'Failed to create business hours' });
  }
});

// PUT /api/v1/business-hours/:id
businessHoursRouter.put('/:id', async (req: Request, res: Response) => {
  try {
    const db = getDb();
    const updateData: any = { updated_at: new Date().toISOString() };
    
    if (req.body.name) updateData.name = req.body.name;
    if (req.body.timezone) updateData.timezone = req.body.timezone;
    if (req.body.schedule) updateData.schedule = JSON.stringify(req.body.schedule);
    if (req.body.holidays) updateData.holidays = JSON.stringify(req.body.holidays);
    
    await db('business_hours').where('id', req.params.id).update(updateData);
    
    const updated = await db('business_hours').where('id', req.params.id).first();
    
    if (!updated) {
      return res.status(404).json({ error: 'Business hours not found' });
    }
    
    res.json({
      data: {
        id: updated.id,
        name: updated.name,
        accountId: updated.account_id,
        timezone: updated.timezone,
        schedule: JSON.parse(updated.schedule || '{}'),
        holidays: JSON.parse(updated.holidays || '[]')
      }
    });
  } catch (error) {
    console.error('Failed to update business hours:', error);
    res.status(500).json({ error: 'Failed to update business hours' });
  }
});

// DELETE /api/v1/business-hours/:id
businessHoursRouter.delete('/:id', async (req: Request, res: Response) => {
  try {
    const db = getDb();
    await db('business_hours').where('id', req.params.id).delete();
    res.status(204).send();
  } catch (error) {
    console.error('Failed to delete business hours:', error);
    res.status(500).json({ error: 'Failed to delete business hours' });
  }
});

// GET /api/v1/business-hours/:id/check - Check if currently within business hours
businessHoursRouter.get('/:id/check', async (req: Request, res: Response) => {
  try {
    const db = getDb();
    const row = await db('business_hours').where('id', req.params.id).first();
    
    if (!row) {
      return res.status(404).json({ error: 'Business hours not found' });
    }
    
    const businessHours = {
      id: row.id,
      name: row.name,
      accountId: row.account_id,
      timezone: row.timezone,
      schedule: JSON.parse(row.schedule || '{}'),
      holidays: JSON.parse(row.holidays || '[]')
    };
    
    const now = new Date();
    const isOpen = isWithinBusinessHours(now, businessHours);
    
    res.json({
      data: {
        isOpen,
        checkedAt: now.toISOString(),
        timezone: businessHours.timezone
      }
    });
  } catch (error) {
    console.error('Failed to check business hours:', error);
    res.status(500).json({ error: 'Failed to check business hours' });
  }
});

// GET /api/v1/business-hours/timezones - List available timezones
businessHoursRouter.get('/timezones/list', async (req: Request, res: Response) => {
  const timezones = [
    'UTC',
    'America/New_York',
    'America/Chicago',
    'America/Denver',
    'America/Los_Angeles',
    'America/Sao_Paulo',
    'Europe/London',
    'Europe/Paris',
    'Europe/Berlin',
    'Europe/Moscow',
    'Asia/Dubai',
    'Asia/Kolkata',
    'Asia/Singapore',
    'Asia/Tokyo',
    'Asia/Shanghai',
    'Australia/Sydney',
    'Pacific/Auckland'
  ];
  
  res.json({ data: timezones });
});
