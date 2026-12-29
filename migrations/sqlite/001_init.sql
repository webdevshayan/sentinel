-- Sentinel schema (SQLite / Turso). Same shape as the Postgres variant.
CREATE TABLE IF NOT EXISTS sg_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  pw_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sg_agents (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  job TEXT NOT NULL DEFAULT '',
  section TEXT NOT NULL DEFAULT 'main',
  is_primary INTEGER NOT NULL DEFAULT 0,
  ord INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sg_messages (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  cards TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sg_memories (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'fact',
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sg_ai_providers (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  model TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sg_provider_keys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  key_enc TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'healthy',
  limited_until INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  last_used_at INTEGER NOT NULL DEFAULT 0,
  last_ok_at INTEGER NOT NULL DEFAULT 0,
  successes INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sg_browser_providers (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'browserbase',
  base_url TEXT NOT NULL DEFAULT 'https://api.browserbase.com/v1',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sg_browser_keys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  key_enc TEXT NOT NULL,
  project_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'healthy',
  limited_until INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  last_used_at INTEGER NOT NULL DEFAULT 0,
  successes INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sg_nodes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'vps',
  url TEXT NOT NULL,
  secret_enc TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unknown',
  last_seen_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sg_settings (
  user_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS sg_vault (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  agent_id TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'login',
  data_enc TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sg_routines (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  name TEXT NOT NULL,
  trigger_kind TEXT NOT NULL DEFAULT 'schedule',
  trigger_json TEXT NOT NULL DEFAULT '{}',
  prompt TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  webhook_token TEXT NOT NULL DEFAULT '',
  next_fire_at INTEGER NOT NULL DEFAULT 0,
  last_run_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sg_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  routine_id TEXT NOT NULL DEFAULT '',
  agent_id TEXT NOT NULL DEFAULT '',
  trigger TEXT NOT NULL DEFAULT 'manual',
  status TEXT NOT NULL DEFAULT 'running',
  steps TEXT NOT NULL DEFAULT '[]',
  result TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  started_at INTEGER NOT NULL,
  finished_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sg_approvals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  agent_id TEXT NOT NULL DEFAULT '',
  run_id TEXT NOT NULL DEFAULT '',
  op TEXT NOT NULL,
  summary TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  risk TEXT NOT NULL DEFAULT 'medium',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL DEFAULT 0,
  decided_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sg_approval_rules (
  user_id TEXT NOT NULL,
  op TEXT NOT NULL,
  decision TEXT NOT NULL,
  PRIMARY KEY (user_id, op)
);

CREATE TABLE IF NOT EXISTS sg_pages (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  agent_id TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sg_page_comments (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  anchor TEXT NOT NULL DEFAULT '',
  comment TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0,
  agent_reply TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sg_connectors (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  token_enc TEXT NOT NULL DEFAULT '',
  perms TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sg_templates (
  id TEXT PRIMARY KEY,
  creator_user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  recipe TEXT NOT NULL,
  public INTEGER NOT NULL DEFAULT 1,
  installs INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sg_audit (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT 'agent',
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  meta TEXT NOT NULL DEFAULT '{}',
  at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS sg_webhook_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  consumed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sg_usage (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  provider_id TEXT NOT NULL DEFAULT '',
  key_id TEXT NOT NULL DEFAULT '',
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  ms INTEGER NOT NULL DEFAULT 0,
  at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS sg_tick_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS sg_agents_user ON sg_agents(user_id);
CREATE INDEX IF NOT EXISTS sg_msgs_agent ON sg_messages(agent_id, created_at);
CREATE INDEX IF NOT EXISTS sg_mem_agent ON sg_memories(agent_id);
CREATE INDEX IF NOT EXISTS sg_prov_user ON sg_ai_providers(user_id);
CREATE INDEX IF NOT EXISTS sg_pk_prov ON sg_provider_keys(provider_id);
CREATE INDEX IF NOT EXISTS sg_bk_prov ON sg_browser_keys(provider_id);
CREATE INDEX IF NOT EXISTS sg_nodes_user ON sg_nodes(user_id);
CREATE INDEX IF NOT EXISTS sg_vault_user ON sg_vault(user_id);
CREATE INDEX IF NOT EXISTS sg_routines_fire ON sg_routines(enabled, next_fire_at);
CREATE INDEX IF NOT EXISTS sg_runs_user ON sg_runs(user_id, started_at);
CREATE INDEX IF NOT EXISTS sg_appr_user ON sg_approvals(user_id, status);
CREATE INDEX IF NOT EXISTS sg_audit_user ON sg_audit(user_id, at);
CREATE INDEX IF NOT EXISTS sg_whe_token ON sg_webhook_events(token);
