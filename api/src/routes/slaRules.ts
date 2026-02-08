import { Router, Request, Response } from 'express';
import { z } from 'zod';
import {
  getSlaRulesForAccount,
  getSlaRule,
  createSlaRule,
  updateSlaRule,
  deleteSlaRule
} from '../services/sla';
import {
  getEscalationRules,
  createEscalationRule,
  updateEscalationRule,
  deleteEscalationRule
} from '../services/escalation';

export const slaRulesRouter = Router();

const CreateSlaRuleSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  accountId: z.number().int().positive(),
  inboxIds: z.array(z.number()).default([]),
  labels: z.array(z.string()).default([]),
  priorities: z.array(z.string()).default([]),
  firstResponseTime: z.number().int().positive(), // minutes
  resolutionTime: z.number().int().positive(), // minutes
  useBusinessHours: z.boolean().default(false),
  businessHoursId: z.string().uuid().optional(),
  warningThreshold: z.number().int().min(1).max(99).default(75),
  enabled: z.boolean().default(true),
  priority: z.number().int().default(0)
});

const UpdateSlaRuleSchema = CreateSlaRuleSchema.partial();

// GET /api/v1/sla-rules?accountId=1
slaRulesRouter.get('/', async (req: Request, res: Response) => {
  try {
    const accountId = parseInt(req.query.accountId as string);
    if (isNaN(accountId)) {
      return res.status(400).json({ error: 'accountId is required' });
    }
    
    const rules = await getSlaRulesForAccount(accountId);
    res.json({ data: rules });
  } catch (error) {
    console.error('Failed to get SLA rules:', error);
    res.status(500).json({ error: 'Failed to get SLA rules' });
  }
});

// GET /api/v1/sla-rules/:id
slaRulesRouter.get('/:id', async (req: Request, res: Response) => {
  try {
    const rule = await getSlaRule(req.params.id);
    if (!rule) {
      return res.status(404).json({ error: 'SLA rule not found' });
    }
    res.json({ data: rule });
  } catch (error) {
    console.error('Failed to get SLA rule:', error);
    res.status(500).json({ error: 'Failed to get SLA rule' });
  }
});

// POST /api/v1/sla-rules
slaRulesRouter.post('/', async (req: Request, res: Response) => {
  try {
    const parsed = CreateSlaRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation failed', details: parsed.error.errors });
    }
    
    const rule = await createSlaRule(parsed.data);
    res.status(201).json({ data: rule });
  } catch (error) {
    console.error('Failed to create SLA rule:', error);
    res.status(500).json({ error: 'Failed to create SLA rule' });
  }
});

// PUT /api/v1/sla-rules/:id
slaRulesRouter.put('/:id', async (req: Request, res: Response) => {
  try {
    const parsed = UpdateSlaRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation failed', details: parsed.error.errors });
    }
    
    const rule = await updateSlaRule(req.params.id, parsed.data);
    if (!rule) {
      return res.status(404).json({ error: 'SLA rule not found' });
    }
    res.json({ data: rule });
  } catch (error) {
    console.error('Failed to update SLA rule:', error);
    res.status(500).json({ error: 'Failed to update SLA rule' });
  }
});

// DELETE /api/v1/sla-rules/:id
slaRulesRouter.delete('/:id', async (req: Request, res: Response) => {
  try {
    await deleteSlaRule(req.params.id);
    res.status(204).send();
  } catch (error) {
    console.error('Failed to delete SLA rule:', error);
    res.status(500).json({ error: 'Failed to delete SLA rule' });
  }
});

// Escalation Rules endpoints

const CreateEscalationRuleSchema = z.object({
  slaRuleId: z.string().uuid(),
  triggerType: z.enum(['first_response_warning', 'first_response_breach', 'resolution_warning', 'resolution_breach']),
  triggerThreshold: z.number().int().min(1).max(99).optional(),
  actionType: z.enum(['reassign', 'slack', 'email', 'webhook', 'label', 'note']),
  actionConfig: z.record(z.any()),
  enabled: z.boolean().default(true),
  order: z.number().int().default(0)
});

// GET /api/v1/sla-rules/:id/escalations
slaRulesRouter.get('/:id/escalations', async (req: Request, res: Response) => {
  try {
    const rules = await getEscalationRules(req.params.id);
    res.json({ data: rules });
  } catch (error) {
    console.error('Failed to get escalation rules:', error);
    res.status(500).json({ error: 'Failed to get escalation rules' });
  }
});

// POST /api/v1/sla-rules/:id/escalations
slaRulesRouter.post('/:id/escalations', async (req: Request, res: Response) => {
  try {
    const parsed = CreateEscalationRuleSchema.safeParse({
      ...req.body,
      slaRuleId: req.params.id
    });
    
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation failed', details: parsed.error.errors });
    }
    
    const rule = await createEscalationRule(parsed.data);
    res.status(201).json({ data: rule });
  } catch (error) {
    console.error('Failed to create escalation rule:', error);
    res.status(500).json({ error: 'Failed to create escalation rule' });
  }
});

// PUT /api/v1/sla-rules/:slaRuleId/escalations/:id
slaRulesRouter.put('/:slaRuleId/escalations/:id', async (req: Request, res: Response) => {
  try {
    await updateEscalationRule(req.params.id, req.body);
    res.json({ success: true });
  } catch (error) {
    console.error('Failed to update escalation rule:', error);
    res.status(500).json({ error: 'Failed to update escalation rule' });
  }
});

// DELETE /api/v1/sla-rules/:slaRuleId/escalations/:id
slaRulesRouter.delete('/:slaRuleId/escalations/:id', async (req: Request, res: Response) => {
  try {
    await deleteEscalationRule(req.params.id);
    res.status(204).send();
  } catch (error) {
    console.error('Failed to delete escalation rule:', error);
    res.status(500).json({ error: 'Failed to delete escalation rule' });
  }
});
