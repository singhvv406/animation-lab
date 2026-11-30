# The Lab — Deployment & Multi-User Testing Guide

This guide walks through deploying **The Lab** with **GitHub Pages** (frontend) + **Cloudflare Workers & Cloudflare D1** (shared SQLite backend) for a 3–5 person animation team—completely free-tier friendly and zero external framework dependencies.

---

## 1. Prerequisites

- A free [Cloudflare](https://dash.cloudflare.com/) account
- Node.js 20+ installed locally (for running `wrangler` CLI and local dev)
- A GitHub repository with GitHub Pages enabled

---

## 2. Deploy Cloudflare D1 + Worker Backend

Run these commands from the `worker/` directory:

```bash
cd worker

# 1. Authenticate with Cloudflare
npx wrangler login

# 2. Create the D1 SQLite database
npx wrangler d1 create the-lab-db
```

Copy the `database_id` printed by Wrangler into `worker/wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "the-lab-db"
database_id = "<paste-your-database-id-here>"
migrations_dir = "migrations"
```

Next, apply the SQL schema migration to D1 (this creates `members`, `projects`, `sectors`, `tasks`, `approvals`, and `activity`, and seeds `D`, `V`, and `P`):

```bash
# Apply to remote production D1 database
npx wrangler d1 migrations apply the-lab-db --remote

# Deploy the Cloudflare Worker API
npx wrangler deploy
```

Wrangler will output your live Worker URL, for example:
`https://the-lab-api.<your-subdomain>.workers.dev`

Verify it is online by opening:
`https://the-lab-api.<your-subdomain>.workers.dev/api/health`

*(Optional Security Tightening)*: In `worker/wrangler.toml`, set `ALLOWED_ORIGIN` to your GitHub Pages origin (e.g. `https://<username>.github.io`) and re-run `npx wrangler deploy`.

---

## 3. Connect & Deploy Frontend on GitHub Pages

1. Open `js/config.js` and set `DEFAULT_API_BASE_URL` to your deployed Worker URL:
   ```js
   export const DEFAULT_API_BASE_URL = 'https://the-lab-api.<your-subdomain>.workers.dev';
   ```
   *(You can also test a Worker URL at runtime from **Crew & Setup → Shared backend & sync** without editing code.)*

2. Commit and push to your GitHub repository (`main` branch). Do **not** commit `.env`, `.wrangler/`, or `.lab-data.json` (already listed in `.gitignore`).

3. In GitHub: **Settings → Pages → Source: Deploy from a branch (`main` / `/ (root)`)**.

4. Open your GitHub Pages URL (`https://<username>.github.io/<repo>/`). All assets, ES modules, service worker, and PWA manifest use relative `./` paths so project subpaths work out of the box.

---

## 4. Migrating Existing Local Data (`animlab_v1`)

If a teammate already created projects in the older single-device version:
1. Open the upgraded app in the same browser.
2. Go to **Crew & Setup**.
3. Click **Import legacy projects** inside the *Legacy device data detected* panel.
4. All projects, tasks, submissions, and goal awards migrate into D1 without duplicating existing entries.

---

## 5. Three-User Simultaneous Testing Checklist

Test locally (`npm run dev` at `http://localhost:3000`) or against your live GitHub Pages + Worker URL using **three browser windows** (e.g., regular window, incognito window, and a second browser/device):

- **Window 1**: Select identity **D**
- **Window 2**: Select identity **V**
- **Window 3**: Select identity **P**

Verify each workflow:
1. **Project Creation & Cross-Device Sync**: In Window 1 (`D`), start a 30-day project. Within 45s (or on clicking the sync badge), confirm Windows 2 and 3 display the new project with 6d Script, 6d Storyboard, 12d Scenes, and 6d Edit.
2. **Task Updates & Refresh Persistence**: Add and check off tasks in Window 1 (`D`) and Window 2 (`V`) across different days. Refresh all browsers and confirm every task and completion timestamp persists.
3. **Self-Approval Protection**: In Window 1 (`D`), submit **Script**. Verify `D`'s star buttons are disabled (cannot star own work).
4. **Peer Star Approvals & Authoritative Scoring**:
   - In Window 2 (`V`), open **Reviews** and click `★ Approve as V` (1/2 stars recorded).
   - In Window 3 (`P`), open **Reviews** and click `★ Approve as P` (2/2 stars recorded).
   - Confirm `D` receives authoritative goals (`+7` early / `+5` on time / `+3` ≤7h late / `-2` >7h late), wears the **GOAT** crown in **GOAT Board**, and the event appears in **Activity**.
5. **Storyboard 1-Star Rule**: Submit **Storyboard** (`D + V`). Confirm `D` and `V` cannot star it, and a single star from `P` awards goals to both `D` and `V`.
6. **Offline Recovery**: Toggle DevTools Network → **Offline** in Window 1. Check off two tasks and add a new task. Confirm the top bar shows `OFFLINE · 3 queued` and UI updates immediately. Restore **Online** and confirm the queue flushes automatically with zero duplicate tasks.
7. **Archival & Deletion**: Archive a test project and confirm its goals remain on the GOAT leaderboard under **Projects → Archived**. Permanently delete a throwaway test project via the confirmation modal and verify removal across all three windows.
8. **4th/5th Member Support**: In **Crew & Setup**, add member `A`, switch identity to `A`, and confirm `A` appears in the crew selector and leaderboard.
