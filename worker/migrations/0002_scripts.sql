-- The Lab — Migration 0002: Script Studio (Auto-Saved WIP), Immutable Draft History & Review Notes
-- Run locally:  npx wrangler d1 migrations apply the-lab-db --local
-- Run remotely: npx wrangler d1 migrations apply the-lab-db --remote

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS script_wip (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  sector_id TEXT NOT NULL REFERENCES sectors(id) ON DELETE CASCADE,
  content TEXT NOT NULL DEFAULT '' CHECK (length(content) <= 150000),
  change_note TEXT NOT NULL DEFAULT '' CHECK (length(change_note) <= 160),
  source_filename TEXT,
  word_count INTEGER NOT NULL DEFAULT 0,
  base_version INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT NOT NULL DEFAULT 'D',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS script_drafts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  sector_id TEXT NOT NULL REFERENCES sectors(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  content TEXT NOT NULL CHECK (length(trim(content)) >= 1 AND length(content) <= 150000),
  source_filename TEXT,
  change_note TEXT NOT NULL DEFAULT '' CHECK (length(change_note) <= 160),
  word_count INTEGER NOT NULL DEFAULT 0,
  uploaded_by TEXT NOT NULL DEFAULT 'D',
  client_mutation_id TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(project_id, version_number)
);

CREATE TABLE IF NOT EXISTS script_notes (
  id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL REFERENCES script_drafts(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  author_code TEXT NOT NULL,
  scene_ref TEXT NOT NULL DEFAULT '' CHECK (length(scene_ref) <= 40),
  body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 500),
  resolved INTEGER NOT NULL DEFAULT 0 CHECK (resolved IN (0, 1)),
  resolved_by TEXT,
  client_mutation_id TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_script_drafts_project ON script_drafts(project_id, version_number DESC);
CREATE INDEX IF NOT EXISTS idx_script_notes_project ON script_notes(project_id, draft_id, created_at ASC);
