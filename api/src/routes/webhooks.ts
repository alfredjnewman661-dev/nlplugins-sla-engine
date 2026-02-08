import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb } from '../models/database';
import { createSlaTimer, recordFirstResponse, recordResolution } from '../services/sla';

export const webhooksRouter = Router();

interface ChatwootWebhookPayload {
  event: string;
  id?: number;
  account?: { id: number };
  inbox?: { id: number };
  conversation?: {
    id: number;
    account_id: number;
    inbox_id: number;
    status: string;
    priority?: string;
    labels?: { title: string }[];
    created_at: string;
    first_reply_created_at?: string;
  };
  message?: {
    id: number;
    message_type: number; // 0 = incoming, 1 = outgoing
    created_at: string;
    conversation_id: number;
    account_id: number;
    sender_type: string;
  };
}

// Verify webhook signature
function verifyWebhookSignature(payload: string, signature: string, secret: string): boolean {
  if (!secret) return true; // Skip if no secret configured
  
  const expectedSignature = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('hex');
  
  return crypto.timingSafeEqual(
    Buffer.from(signature),
    Buffer.from(expectedSignature)
  );
}

// POST /webhooks/chatwoot
webhooksRouter.post('/chatwoot', async (req: Request, res: Response) => {
  try {
    const signature = req.headers['x-chatwoot-signature'] as string;
    const rawBody = JSON.stringify(req.body);
    
    const payload: ChatwootWebhookPayload = req.body;
    const accountId = payload.account?.id || payload.conversation?.account_id || payload.message?.account_id;
    
    if (!accountId) {
      console.log('Webhook received without account ID, ignoring');
      return res.status(200).json({ status: 'ignored' });
    }
    
    // Verify signature if configured
    const db = getDb();
    const config = await db('chatwoot_config').where('account_id', accountId).first();
    
    if (config?.webhook_secret && signature) {
      if (!verifyWebhookSignature(rawBody, signature, config.webhook_secret)) {
        console.error('Invalid webhook signature');
        return res.status(401).json({ error: 'Invalid signature' });
      }
    }
    
    console.log(`Webhook received: ${payload.event} for account ${accountId}`);
    
    // Handle different events
    switch (payload.event) {
      case 'conversation_created':
        await handleConversationCreated(payload);
        break;
        
      case 'conversation_status_changed':
        await handleConversationStatusChanged(payload);
        break;
        
      case 'message_created':
        await handleMessageCreated(payload);
        break;
        
      case 'conversation_updated':
        await handleConversationUpdated(payload);
        break;
        
      default:
        console.log(`Unhandled event: ${payload.event}`);
    }
    
    res.status(200).json({ status: 'processed' });
  } catch (error) {
    console.error('Webhook processing error:', error);
    res.status(500).json({ error: 'Processing failed' });
  }
});

async function handleConversationCreated(payload: ChatwootWebhookPayload): Promise<void> {
  const conversation = payload.conversation;
  if (!conversation) return;
  
  console.log(`New conversation created: ${conversation.id}`);
  
  // Create SLA timer for the new conversation
  await createSlaTimer({
    id: conversation.id,
    accountId: conversation.account_id,
    inboxId: conversation.inbox_id,
    status: conversation.status,
    priority: conversation.priority,
    labels: conversation.labels?.map(l => l.title) || [],
    createdAt: conversation.created_at
  });
}

async function handleConversationStatusChanged(payload: ChatwootWebhookPayload): Promise<void> {
  const conversation = payload.conversation;
  if (!conversation) return;
  
  console.log(`Conversation ${conversation.id} status changed to: ${conversation.status}`);
  
  // If resolved, record the resolution
  if (conversation.status === 'resolved') {
    await recordResolution(conversation.id, new Date());
  }
  
  // If reopened, we might want to create a new timer or update existing
  if (conversation.status === 'open') {
    // Check if timer exists
    const db = getDb();
    const timer = await db('sla_timers').where('conversation_id', conversation.id).first();
    
    if (!timer) {
      // Create new timer
      await createSlaTimer({
        id: conversation.id,
        accountId: conversation.account_id,
        inboxId: conversation.inbox_id,
        status: conversation.status,
        priority: conversation.priority,
        labels: conversation.labels?.map(l => l.title) || [],
        createdAt: conversation.created_at
      });
    }
  }
}

async function handleMessageCreated(payload: ChatwootWebhookPayload): Promise<void> {
  const message = payload.message;
  if (!message) return;
  
  // Only care about outgoing messages (agent responses)
  // message_type: 0 = incoming, 1 = outgoing
  if (message.message_type !== 1) return;
  
  // Skip if sender is not an agent
  if (message.sender_type !== 'User') return;
  
  console.log(`Agent message in conversation ${message.conversation_id}`);
  
  // Record first response
  await recordFirstResponse(message.conversation_id, new Date(message.created_at));
}

async function handleConversationUpdated(payload: ChatwootWebhookPayload): Promise<void> {
  const conversation = payload.conversation;
  if (!conversation) return;
  
  console.log(`Conversation ${conversation.id} updated`);
  
  // Could handle priority changes, label changes, etc.
  // For now, just log
}

// Health check for webhooks
webhooksRouter.get('/health', (req: Request, res: Response) => {
  res.json({ status: 'ok', endpoint: 'webhooks' });
});
