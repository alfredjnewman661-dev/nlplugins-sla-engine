import Redis from 'ioredis';

let redis: Redis;
let subscriber: Redis;

export function getRedis(): Redis {
  if (!redis) {
    throw new Error('Redis not initialized');
  }
  return redis;
}

export function getSubscriber(): Redis {
  if (!subscriber) {
    throw new Error('Redis subscriber not initialized');
  }
  return subscriber;
}

export async function initRedis(): Promise<void> {
  const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
  
  redis = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    retryStrategy: (times) => {
      if (times > 3) {
        console.error('Redis connection failed after 3 retries');
        return null;
      }
      return Math.min(times * 200, 2000);
    }
  });

  subscriber = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false
  });

  redis.on('error', (err) => console.error('Redis error:', err));
  redis.on('connect', () => console.log('Redis connected'));

  // Test connection
  await redis.ping();
}

// Timer state management in Redis
const TIMER_PREFIX = 'sla:timer:';
const TIMER_LIST_PREFIX = 'sla:timers:account:';

export interface TimerState {
  conversationId: number;
  accountId: number;
  slaRuleId: string;
  firstResponseDueAt: string | null;
  resolutionDueAt: string | null;
  firstResponseAt: string | null;
  resolvedAt: string | null;
  status: 'active' | 'first_response_breached' | 'resolution_breached' | 'met';
  createdAt: string;
}

export async function setTimerState(conversationId: number, state: TimerState): Promise<void> {
  const key = `${TIMER_PREFIX}${conversationId}`;
  await redis.set(key, JSON.stringify(state), 'EX', 86400 * 30); // 30 days TTL
  await redis.sadd(`${TIMER_LIST_PREFIX}${state.accountId}`, conversationId.toString());
}

export async function getTimerState(conversationId: number): Promise<TimerState | null> {
  const key = `${TIMER_PREFIX}${conversationId}`;
  const data = await redis.get(key);
  return data ? JSON.parse(data) : null;
}

export async function deleteTimerState(conversationId: number, accountId: number): Promise<void> {
  const key = `${TIMER_PREFIX}${conversationId}`;
  await redis.del(key);
  await redis.srem(`${TIMER_LIST_PREFIX}${accountId}`, conversationId.toString());
}

export async function getActiveTimerIds(accountId: number): Promise<number[]> {
  const ids = await redis.smembers(`${TIMER_LIST_PREFIX}${accountId}`);
  return ids.map(id => parseInt(id));
}

export async function closeRedis(): Promise<void> {
  if (redis) await redis.quit();
  if (subscriber) await subscriber.quit();
}
