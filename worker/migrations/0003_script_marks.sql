-- The Lab — Migration 0003: Live Storyboard Script Marks
-- Run locally:  npx wrangler d1 migrations apply the-lab-db --local
-- Run remotely: npx wrangler d1 migrations apply the-lab-db --remote

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS script_marks (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  draft_id TEXT,
  block_index INTEGER NOT NULL CHECK (block_index >= 0),
  scene_label TEXT NOT NULL DEFAULT '',
  excerpt TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  marked_by TEXT NOT NULL DEFAULT 'D',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
