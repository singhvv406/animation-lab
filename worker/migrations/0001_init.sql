-- The Lab — Cloudflare D1 (SQLite) Initial Schema Migration
-- Run locally:  npx wrangler d1 migrations apply the-lab-db --local
-- Run remotely: npx wrangler d1 migrations apply the-lab-db --remote

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS members (
  code TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  role_label TEXT NOT NULL DEFAULT 'collaborator',
  is_core INTEGER NOT NULL DEFAULT 0 CHECK (is_core IN (0, 1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  project_number INTEGER NOT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 80),
  start_date TEXT NOT NULL,
  duration_days INTEGER NOT NULL CHECK (duration_days BETWEEN 4 AND 365),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_by TEXT NOT NULL DEFAULT 'D',
  client_mutation_id TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS sectors (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  sector_key TEXT NOT NULL CHECK (sector_key IN ('script', 'storyboard', 'scenes', 'edit')),
  name TEXT NOT NULL,
  assignees_json TEXT NOT NULL,
  day_offset INTEGER NOT NULL CHECK (day_offset >= 0),
  duration_days INTEGER NOT NULL CHECK (duration_days >= 1),
  status INTEGER NOT NULL DEFAULT 0 CHECK (status IN (0, 1, 2)),
  version INTEGER NOT NULL DEFAULT 0 CHECK (version >= 0),
  submitted_at TEXT,
  submitted_by TEXT,
  accepted_at TEXT,
  points INTEGER,
  awarded_json TEXT,
  history_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(project_id, sector_key)
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  sector_id TEXT NOT NULL REFERENCES sectors(id) ON DELETE CASCADE,
  day_index INTEGER NOT NULL CHECK (day_index >= 0),
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 100),
  completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
  completed_by TEXT,
  completed_at TEXT,
  created_by TEXT NOT NULL DEFAULT 'D',
  client_mutation_id TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  sector_id TEXT NOT NULL REFERENCES sectors(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version >= 1),
  approver_code TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(sector_id, version, approver_code)
);

CREATE TABLE IF NOT EXISTS activity (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  sector_key TEXT,
  actor_code TEXT NOT NULL,
  event_type TEXT NOT NULL,
  summary TEXT NOT NULL,
  points_delta INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status, project_number DESC);
CREATE INDEX IF NOT EXISTS idx_sectors_project ON sectors(project_id);
CREATE INDEX IF NOT EXISTS idx_tasks_sector_day ON tasks(sector_id, day_index);
CREATE INDEX IF NOT EXISTS idx_approvals_sector_ver ON approvals(sector_id, version);
CREATE INDEX IF NOT EXISTS idx_activity_created ON activity(created_at DESC);

-- Seed core team members (D, V, P)
INSERT OR IGNORE INTO members (code, display_name, role_label, is_core, active) VALUES
  ('D', 'D', 'script · storyboard', 1, 1),
  ('V', 'V', 'scenes · storyboard', 1, 1),
  ('P', 'P', 'edit', 1, 1);
