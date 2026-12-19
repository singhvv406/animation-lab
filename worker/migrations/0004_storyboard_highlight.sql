-- The Lab — Migration 0004: Live Storyboard Highlight Position
-- Run locally:  npx wrangler d1 migrations apply the-lab-db --local
-- Run remotely: npx wrangler d1 migrations apply the-lab-db --remote

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS storyboard_highlights (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  draft_id TEXT,
  scroll_ratio REAL NOT NULL DEFAULT 0,
  start_pct REAL NOT NULL DEFAULT 0,
  end_pct REAL NOT NULL DEFAULT 0.25,
  excerpt TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1)),
  updated_by TEXT NOT NULL DEFAULT 'D',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
