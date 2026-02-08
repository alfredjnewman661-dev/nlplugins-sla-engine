import knex, { Knex } from 'knex';
import path from 'path';

let db: Knex;

export function getDb(): Knex {
  if (!db) {
    throw new Error('Database not initialized');
  }
  return db;
}

export async function initDatabase(): Promise<Knex> {
  const dbType = process.env.DB_TYPE || 'sqlite';
  
  const config: Knex.Config = dbType === 'postgres' 
    ? {
        client: 'pg',
        connection: {
          host: process.env.DB_HOST || 'localhost',
          port: parseInt(process.env.DB_PORT || '5432'),
          user: process.env.DB_USER || 'postgres',
          password: process.env.DB_PASSWORD || 'postgres',
          database: process.env.DB_NAME || 'sla_engine'
        },
        pool: { min: 2, max: 10 }
      }
    : {
        client: 'better-sqlite3',
        connection: {
          filename: process.env.SQLITE_PATH || path.join(__dirname, '../../data/sla-engine.db')
        },
        useNullAsDefault: true
      };

  db = knex(config);

  // Run migrations
  await runMigrations(db);
  
  return db;
}

async function runMigrations(db: Knex): Promise<void> {
  // Create tables if they don't exist
  
  // SLA Rules table
  if (!(await db.schema.hasTable('sla_rules'))) {
    await db.schema.createTable('sla_rules', (table) => {
      table.uuid('id').primary();
      table.string('name').notNullable();
      table.string('description');
      table.integer('account_id').notNullable();
      table.specificType('inbox_ids', 'text'); // JSON array
      table.specificType('labels', 'text'); // JSON array
      table.specificType('priorities', 'text'); // JSON array
      table.integer('first_response_time').notNullable(); // in minutes
      table.integer('resolution_time').notNullable(); // in minutes
      table.boolean('use_business_hours').defaultTo(false);
      table.uuid('business_hours_id');
      table.integer('warning_threshold').defaultTo(75); // percentage
      table.boolean('enabled').defaultTo(true);
      table.integer('priority').defaultTo(0); // Rule priority (higher = matched first)
      table.timestamps(true, true);
    });
  }

  // Business Hours table
  if (!(await db.schema.hasTable('business_hours'))) {
    await db.schema.createTable('business_hours', (table) => {
      table.uuid('id').primary();
      table.string('name').notNullable();
      table.integer('account_id').notNullable();
      table.string('timezone').defaultTo('UTC');
      table.specificType('schedule', 'text').notNullable(); // JSON: { dayOfWeek: { start: "09:00", end: "17:00" } }
      table.specificType('holidays', 'text'); // JSON array of dates
      table.timestamps(true, true);
    });
  }

  // SLA Timers table (active timers)
  if (!(await db.schema.hasTable('sla_timers'))) {
    await db.schema.createTable('sla_timers', (table) => {
      table.uuid('id').primary();
      table.integer('conversation_id').notNullable().unique();
      table.integer('account_id').notNullable();
      table.uuid('sla_rule_id').notNullable();
      table.timestamp('conversation_created_at').notNullable();
      table.timestamp('first_response_due_at');
      table.timestamp('first_response_at');
      table.timestamp('resolution_due_at');
      table.timestamp('resolved_at');
      table.string('status').defaultTo('active'); // active, first_response_breached, resolution_breached, met
      table.boolean('first_response_breached').defaultTo(false);
      table.boolean('resolution_breached').defaultTo(false);
      table.specificType('escalation_history', 'text'); // JSON array
      table.timestamps(true, true);
      table.index(['conversation_id']);
      table.index(['account_id']);
      table.index(['status']);
    });
  }

  // Escalation Rules table
  if (!(await db.schema.hasTable('escalation_rules'))) {
    await db.schema.createTable('escalation_rules', (table) => {
      table.uuid('id').primary();
      table.uuid('sla_rule_id').notNullable();
      table.string('trigger_type').notNullable(); // first_response_warning, first_response_breach, resolution_warning, resolution_breach
      table.integer('trigger_threshold'); // percentage for warnings
      table.string('action_type').notNullable(); // reassign, slack, email, webhook
      table.specificType('action_config', 'text').notNullable(); // JSON config
      table.boolean('enabled').defaultTo(true);
      table.integer('order').defaultTo(0);
      table.timestamps(true, true);
    });
  }

  // Escalation Log table
  if (!(await db.schema.hasTable('escalation_logs'))) {
    await db.schema.createTable('escalation_logs', (table) => {
      table.uuid('id').primary();
      table.uuid('sla_timer_id').notNullable();
      table.integer('conversation_id').notNullable();
      table.uuid('escalation_rule_id').notNullable();
      table.string('trigger_type').notNullable();
      table.string('action_type').notNullable();
      table.specificType('action_result', 'text'); // JSON
      table.boolean('success').defaultTo(true);
      table.string('error_message');
      table.timestamp('executed_at').defaultTo(db.fn.now());
      table.index(['conversation_id']);
      table.index(['sla_timer_id']);
    });
  }

  // SLA Metrics table (for reporting)
  if (!(await db.schema.hasTable('sla_metrics'))) {
    await db.schema.createTable('sla_metrics', (table) => {
      table.uuid('id').primary();
      table.integer('account_id').notNullable();
      table.integer('inbox_id');
      table.date('date').notNullable();
      table.integer('total_conversations').defaultTo(0);
      table.integer('first_response_met').defaultTo(0);
      table.integer('first_response_breached').defaultTo(0);
      table.integer('resolution_met').defaultTo(0);
      table.integer('resolution_breached').defaultTo(0);
      table.integer('avg_first_response_time'); // in seconds
      table.integer('avg_resolution_time'); // in seconds
      table.timestamps(true, true);
      table.unique(['account_id', 'inbox_id', 'date']);
    });
  }

  // Chatwoot Config table
  if (!(await db.schema.hasTable('chatwoot_config'))) {
    await db.schema.createTable('chatwoot_config', (table) => {
      table.integer('account_id').primary();
      table.string('api_url').notNullable();
      table.string('api_token').notNullable();
      table.string('webhook_secret');
      table.timestamps(true, true);
    });
  }
}

export async function closeDatabase(): Promise<void> {
  if (db) {
    await db.destroy();
  }
}
