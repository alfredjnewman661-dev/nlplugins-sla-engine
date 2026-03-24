> **💰 [$39 — Buy Now](https://nlplugins.lemonsqueezy.com/checkout/buy/ed14cb14-a45d-4e99-b61f-ecc57bd34092)** | **[Learn More](https://nlplugins.com/plugins/sla-timer-escalation.html)** | **[All NL Plugins](https://nlplugins.com)**
> 
> One-time purchase · Source code included · 14-day money-back guarantee · [Terms](https://nlplugins.com/terms.html)

---

# Chatwoot SLA Timer & Escalation Engine

A comprehensive SLA (Service Level Agreement) management system for Chatwoot that provides real-time timer tracking, automated escalations, and detailed reporting.

## Features

### 🎯 SLA Rule Configuration
- Define SLA rules by inbox, priority, or label
- Set first response time targets (e.g., respond within 1 hour)
- Set resolution time targets (e.g., resolve within 24 hours)
- Business hours support (exclude weekends, holidays)
- Multiple rules with priority ordering

### ⏱️ Timer Display
- Dashboard app showing countdown timer in conversation view
- Color coding: 🟢 green (ok) → 🟡 yellow (warning at 75%) → 🔴 red (breached)
- Real-time updates without page refresh
- Time remaining or time overdue display

### 🚨 Escalation Actions
- Auto-reassign to manager/team
- Slack notification with rich formatting
- Email alerts
- Webhook to external systems
- Add conversation labels
- Add private notes

### 📊 Reporting
- Real-time metrics dashboard
- Daily/weekly SLA breach digest
- Key metrics: % on-time, average response time
- CSV export for further analysis

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        Chatwoot                                  │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐          │
│  │   Webhook    │  │  Dashboard   │  │     API      │          │
│  │   Events     │  │    App       │  │   Calls      │          │
│  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘          │
└─────────┼─────────────────┼─────────────────┼───────────────────┘
          │                 │                 │
          ▼                 ▼                 ▼
┌─────────────────────────────────────────────────────────────────┐
│                     SLA Engine                                   │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐          │
│  │   API Server │  │   Worker     │  │   Dashboard  │          │
│  │   (Express)  │  │   (BullMQ)   │  │   (Vite)     │          │
│  └──────┬───────┘  └──────┬───────┘  └──────────────┘          │
│         │                 │                                      │
│         ▼                 ▼                                      │
│  ┌──────────────┐  ┌──────────────┐                             │
│  │    Redis     │  │   SQLite/    │                             │
│  │   (Cache)    │  │   PostgreSQL │                             │
│  └──────────────┘  └──────────────┘                             │
└─────────────────────────────────────────────────────────────────┘
```

## Quick Start

### Prerequisites
- Node.js 18+
- Redis
- Docker & Docker Compose (optional)

### Option 1: Docker Compose (Recommended)

```bash
# Clone and navigate to the project
cd sla-engine

# Copy environment file
cp .env.example .env

# Edit .env with your settings
nano .env

# Start all services
docker-compose up -d

# View logs
docker-compose logs -f
```

Services will be available at:
- API: http://localhost:3001
- Dashboard App: http://localhost:3002
- Admin UI: http://localhost:3003

### Option 2: Local Development

```bash
# Install dependencies
npm install

# Start Redis (if not running)
redis-server

# Copy environment file
cp .env.example .env

# Start all services in development mode
npm run dev
```

## Configuration

### 1. Configure Chatwoot Connection

Open the Admin UI (http://localhost:3003) and go to **Settings**:

1. Enter your Chatwoot API URL (e.g., `https://app.chatwoot.com`)
2. Enter your API Access Token (from Chatwoot Settings → Account Settings)
3. Optionally set a Webhook Secret for signature validation
4. Click **Save Configuration**

### 2. Set Up Chatwoot Webhook

In Chatwoot, go to **Settings → Integrations → Webhooks** and add:

- **URL**: `http://your-server:3001/webhooks/chatwoot`
- **Events**: Select all conversation and message events

### 3. Add Dashboard App to Chatwoot

In Chatwoot, go to **Settings → Integrations → Dashboard Apps** and add:

- **Name**: SLA Timer
- **URL**: `http://your-server:3002/?conversation_id={{conversation.id}}`

### 4. Create SLA Rules

In the Admin UI:

1. Go to **SLA Rules** tab
2. Click **Add Rule**
3. Configure:
   - **Name**: e.g., "Standard Support SLA"
   - **First Response Time**: e.g., 60 minutes
   - **Resolution Time**: e.g., 1440 minutes (24 hours)
   - **Warning Threshold**: e.g., 75%
   - **Conditions**: Filter by inbox, labels, or priority
4. Click **Save Rule**

### 5. Configure Escalations (Optional)

After creating an SLA rule, add escalation actions:

```bash
# Example: Add Slack notification on breach
curl -X POST http://localhost:3001/api/v1/sla-rules/{rule-id}/escalations \
  -H "Content-Type: application/json" \
  -d '{
    "triggerType": "first_response_breach",
    "actionType": "slack",
    "actionConfig": {
      "webhookUrl": "https://hooks.slack.com/services/...",
      "channel": "#support-alerts",
      "mentionUsers": ["U12345"]
    },
    "enabled": true,
    "order": 1
  }'
```

### 6. Configure Business Hours (Optional)

In the Admin UI, go to **Business Hours** and create a schedule:

```json
{
  "name": "Standard Business Hours",
  "timezone": "America/New_York",
  "schedule": {
    "1": { "start": "09:00", "end": "17:00" },
    "2": { "start": "09:00", "end": "17:00" },
    "3": { "start": "09:00", "end": "17:00" },
    "4": { "start": "09:00", "end": "17:00" },
    "5": { "start": "09:00", "end": "17:00" }
  },
  "holidays": ["2024-12-25", "2024-01-01"]
}
```

Then link it to your SLA rule.

## API Reference

### SLA Rules

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/sla-rules?accountId=1` | List all SLA rules |
| GET | `/api/v1/sla-rules/:id` | Get a specific rule |
| POST | `/api/v1/sla-rules` | Create a new rule |
| PUT | `/api/v1/sla-rules/:id` | Update a rule |
| DELETE | `/api/v1/sla-rules/:id` | Delete a rule |

### Conversations

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/conversations/:id/sla` | Get SLA status for a conversation |
| GET | `/api/v1/conversations/:id/sla/timer` | Get detailed timer data |
| GET | `/api/v1/conversations/active?accountId=1` | List all active SLA timers |
| GET | `/api/v1/conversations/breached?accountId=1` | List breached conversations |

### Metrics

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/metrics/summary?accountId=1&period=week` | Get metrics summary |
| GET | `/api/v1/metrics/daily?accountId=1&days=7` | Get daily metrics |
| GET | `/api/v1/metrics/export?accountId=1&format=csv` | Export metrics as CSV |

### Business Hours

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/business-hours?accountId=1` | List business hours schedules |
| POST | `/api/v1/business-hours` | Create a schedule |
| PUT | `/api/v1/business-hours/:id` | Update a schedule |
| DELETE | `/api/v1/business-hours/:id` | Delete a schedule |

### Webhooks

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/webhooks/chatwoot` | Receive Chatwoot webhook events |

## Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `PORT` | API server port | `3001` |
| `NODE_ENV` | Environment | `development` |
| `API_KEY` | API key for authentication | - |
| `REDIS_URL` | Redis connection URL | `redis://localhost:6379` |
| `DB_TYPE` | Database type (`sqlite` or `postgres`) | `sqlite` |
| `SQLITE_PATH` | Path to SQLite database | `./data/sla-engine.db` |
| `DB_HOST` | PostgreSQL host | `localhost` |
| `DB_PORT` | PostgreSQL port | `5432` |
| `DB_USER` | PostgreSQL user | `postgres` |
| `DB_PASSWORD` | PostgreSQL password | - |
| `DB_NAME` | PostgreSQL database | `sla_engine` |
| `CORS_ORIGIN` | CORS allowed origins | `*` |

## Escalation Types

### Trigger Types
- `first_response_warning` - When approaching first response deadline (at warning threshold)
- `first_response_breach` - When first response time is exceeded
- `resolution_warning` - When approaching resolution deadline
- `resolution_breach` - When resolution time is exceeded

### Action Types

#### Reassign
Reassign the conversation to a specific agent or team:
```json
{
  "actionType": "reassign",
  "actionConfig": {
    "assigneeId": 123,
    "teamId": 456
  }
}
```

#### Slack
Send a notification to Slack:
```json
{
  "actionType": "slack",
  "actionConfig": {
    "webhookUrl": "https://hooks.slack.com/services/...",
    "channel": "#support-alerts",
    "mentionUsers": ["U12345", "U67890"]
  }
}
```

#### Webhook
Call an external webhook:
```json
{
  "actionType": "webhook",
  "actionConfig": {
    "url": "https://api.example.com/escalation",
    "method": "POST",
    "headers": {
      "Authorization": "Bearer token"
    },
    "includeConversation": true
  }
}
```

#### Note
Add a private note to the conversation:
```json
{
  "actionType": "note",
  "actionConfig": {
    "message": "⚠️ SLA {{status}} - Please prioritize this conversation!"
  }
}
```

## Production Deployment

### Using Docker Compose with nginx

```bash
# Start with production profile
docker-compose --profile production up -d
```

### Using PostgreSQL instead of SQLite

```bash
# Start with PostgreSQL
docker-compose --profile postgres up -d
```

Update `.env`:
```env
DB_TYPE=postgres
DB_HOST=postgres
DB_PORT=5432
DB_USER=postgres
DB_PASSWORD=your-secure-password
DB_NAME=sla_engine
```

### SSL/TLS

For production, add SSL certificates to the nginx configuration or use a reverse proxy like Traefik or Caddy.

## Troubleshooting

### Timer not showing for conversations
1. Verify webhook is configured in Chatwoot
2. Check webhook events are being received: `docker-compose logs api | grep webhook`
3. Ensure SLA rule conditions match the conversation

### Escalations not triggering
1. Check worker is running: `docker-compose logs worker`
2. Verify Redis connection
3. Check escalation rules are enabled

### Dashboard app shows "No SLA timer"
1. Verify conversation_id is being passed in the URL
2. Check browser console for API errors
3. Ensure CORS is configured correctly

## Development

### Project Structure

```
sla-engine/
├── api/                    # Express API server
│   └── src/
│       ├── routes/         # API endpoints
│       ├── services/       # Business logic
│       ├── models/         # Database models
│       └── middleware/     # Express middleware
├── worker/                 # Background job processor
│   └── src/
│       └── processors/     # Job handlers
├── dashboard/              # Timer display app (Vite)
│   └── public/
├── admin/                  # Admin UI (Vite)
│   └── public/
├── docker-compose.yml
├── Dockerfile.*           # Docker build files
└── README.md
```

### Running Tests

```bash
npm test
```

### Building for Production

```bash
npm run build
```

## License

MIT

## Support

For issues and feature requests, please open a GitHub issue.
