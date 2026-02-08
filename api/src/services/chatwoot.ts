import axios, { AxiosInstance } from 'axios';
import { getDb } from '../models/database';

interface ChatwootConfig {
  accountId: number;
  apiUrl: string;
  apiToken: string;
}

const clientCache = new Map<number, AxiosInstance>();

export async function getChatwootConfig(accountId: number): Promise<ChatwootConfig | null> {
  const db = getDb();
  const config = await db('chatwoot_config').where('account_id', accountId).first();
  
  if (!config) return null;
  
  return {
    accountId: config.account_id,
    apiUrl: config.api_url,
    apiToken: config.api_token
  };
}

export async function saveChatwootConfig(config: ChatwootConfig): Promise<void> {
  const db = getDb();
  await db('chatwoot_config')
    .insert({
      account_id: config.accountId,
      api_url: config.apiUrl,
      api_token: config.apiToken
    })
    .onConflict('account_id')
    .merge();
  
  // Clear cache
  clientCache.delete(config.accountId);
}

async function getClient(accountId: number): Promise<AxiosInstance> {
  if (clientCache.has(accountId)) {
    return clientCache.get(accountId)!;
  }
  
  const config = await getChatwootConfig(accountId);
  if (!config) {
    throw new Error(`Chatwoot config not found for account ${accountId}`);
  }
  
  const client = axios.create({
    baseURL: `${config.apiUrl}/api/v1/accounts/${accountId}`,
    headers: {
      'api_access_token': config.apiToken,
      'Content-Type': 'application/json'
    },
    timeout: 10000
  });
  
  clientCache.set(accountId, client);
  return client;
}

export interface ConversationDetails {
  id: number;
  accountId: number;
  inboxId: number;
  status: string;
  priority: string | null;
  labels: string[];
  assignee: {
    id: number;
    name: string;
    email: string;
  } | null;
  team: {
    id: number;
    name: string;
  } | null;
  contact: {
    id: number;
    name: string;
    email: string | null;
  };
  createdAt: string;
  firstReplyCreatedAt: string | null;
}

export async function getConversation(accountId: number, conversationId: number): Promise<ConversationDetails | null> {
  try {
    const client = await getClient(accountId);
    const response = await client.get(`/conversations/${conversationId}`);
    const data = response.data;
    
    return {
      id: data.id,
      accountId: data.account_id,
      inboxId: data.inbox_id,
      status: data.status,
      priority: data.priority,
      labels: data.labels?.map((l: any) => l.title) || [],
      assignee: data.meta?.assignee ? {
        id: data.meta.assignee.id,
        name: data.meta.assignee.name,
        email: data.meta.assignee.email
      } : null,
      team: data.meta?.team ? {
        id: data.meta.team.id,
        name: data.meta.team.name
      } : null,
      contact: {
        id: data.meta?.sender?.id,
        name: data.meta?.sender?.name || 'Unknown',
        email: data.meta?.sender?.email
      },
      createdAt: data.created_at,
      firstReplyCreatedAt: data.first_reply_created_at
    };
  } catch (error) {
    console.error(`Failed to get conversation ${conversationId}:`, error);
    return null;
  }
}

export async function assignConversation(
  accountId: number,
  conversationId: number,
  assigneeId?: number,
  teamId?: number
): Promise<boolean> {
  try {
    const client = await getClient(accountId);
    await client.post(`/conversations/${conversationId}/assignments`, {
      assignee_id: assigneeId,
      team_id: teamId
    });
    return true;
  } catch (error) {
    console.error(`Failed to assign conversation ${conversationId}:`, error);
    return false;
  }
}

export async function addLabelToConversation(
  accountId: number,
  conversationId: number,
  labels: string[]
): Promise<boolean> {
  try {
    const client = await getClient(accountId);
    await client.post(`/conversations/${conversationId}/labels`, {
      labels
    });
    return true;
  } catch (error) {
    console.error(`Failed to add labels to conversation ${conversationId}:`, error);
    return false;
  }
}

export async function addNoteToConversation(
  accountId: number,
  conversationId: number,
  content: string
): Promise<boolean> {
  try {
    const client = await getClient(accountId);
    await client.post(`/conversations/${conversationId}/messages`, {
      content,
      message_type: 'activity',
      private: true
    });
    return true;
  } catch (error) {
    console.error(`Failed to add note to conversation ${conversationId}:`, error);
    return false;
  }
}

export async function getTeamMembers(accountId: number, teamId: number): Promise<{ id: number; name: string; email: string }[]> {
  try {
    const client = await getClient(accountId);
    const response = await client.get(`/teams/${teamId}/team_members`);
    return response.data.map((member: any) => ({
      id: member.id,
      name: member.name,
      email: member.email
    }));
  } catch (error) {
    console.error(`Failed to get team members for team ${teamId}:`, error);
    return [];
  }
}

export async function getAgents(accountId: number): Promise<{ id: number; name: string; email: string; role: string }[]> {
  try {
    const client = await getClient(accountId);
    const response = await client.get('/agents');
    return response.data.map((agent: any) => ({
      id: agent.id,
      name: agent.name,
      email: agent.email,
      role: agent.role
    }));
  } catch (error) {
    console.error(`Failed to get agents for account ${accountId}:`, error);
    return [];
  }
}

export async function getInboxes(accountId: number): Promise<{ id: number; name: string; channelType: string }[]> {
  try {
    const client = await getClient(accountId);
    const response = await client.get('/inboxes');
    return response.data.payload.map((inbox: any) => ({
      id: inbox.id,
      name: inbox.name,
      channelType: inbox.channel_type
    }));
  } catch (error) {
    console.error(`Failed to get inboxes for account ${accountId}:`, error);
    return [];
  }
}

export async function getLabels(accountId: number): Promise<{ id: number; title: string; color: string }[]> {
  try {
    const client = await getClient(accountId);
    const response = await client.get('/labels');
    return response.data.payload.map((label: any) => ({
      id: label.id,
      title: label.title,
      color: label.color
    }));
  } catch (error) {
    console.error(`Failed to get labels for account ${accountId}:`, error);
    return [];
  }
}

export async function getTeams(accountId: number): Promise<{ id: number; name: string; description: string }[]> {
  try {
    const client = await getClient(accountId);
    const response = await client.get('/teams');
    return response.data.map((team: any) => ({
      id: team.id,
      name: team.name,
      description: team.description
    }));
  } catch (error) {
    console.error(`Failed to get teams for account ${accountId}:`, error);
    return [];
  }
}
