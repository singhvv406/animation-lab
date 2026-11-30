/**
 * The Lab — Cloudflare Worker + D1 REST API
 * Authoritative shared backend for 3-5 animation team members.
 */

const SECTOR_DEFS = [
  { k: 'script', n: 'Script', who: ['D'], w: 0.2 },
  { k: 'storyboard', n: 'Storyboard', who: ['D', 'V'], w: 0.2 },
  { k: 'scenes', n: 'Scenes', who: ['V'], w: 0.4 },
  { k: 'edit', n: 'Edit', who: ['P'], w: 0.2 },
];

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
}

function safeClientId(raw, prefix) {
  if (typeof raw === 'string' && /^[a-z]{3}_[a-zA-Z0-9_-]{6,32}$/.test(raw)) {
    return raw;
  }
  return makeId(prefix);
}

function planDurations(days) {
  const lengths = SECTOR_DEFS.map((s) => Math.max(1, Math.floor(days * s.w)));
  lengths[2] += days - lengths.reduce((sum, n) => sum + n, 0);
  return lengths;
}

function dueDateForSector(startDate, dayOffset, durationDays) {
  const [y, m, d] = startDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + dayOffset + durationDays, 0, 0, 0, 0));
}

function calculateAward(submittedDate, dueDate) {
  const hoursDiff = (submittedDate.getTime() - dueDate.getTime()) / 36e5;
  if (hoursDiff <= -24) return 7;
  if (hoursDiff <= 0) return 5;
  if (hoursDiff <= 7) return 3;
  return -2;
}

function requiredApprovalRule(sectorKey, assignees) {
  const core = ['D', 'P', 'V'];
  const nonAssignees = core.filter((c) => !assignees.includes(c));
  if (sectorKey === 'storyboard' && assignees.includes('D') && assignees.includes('V') && !assignees.includes('P')) {
    return { requiredCount: 1, mustInclude: ['P'] };
  }
  return { requiredCount: Math.max(1, nonAssignees.length), mustInclude: [] };
}

function safeJson(str, fallback) {
  try {
    return str ? JSON.parse(str) : fallback;
  } catch {
    return fallback;
  }
}

function corsHeaders(env, request) {
  const allowed = env.ALLOWED_ORIGIN || '*';
  const reqOrigin = request.headers.get('Origin') || '*';
  const allowedList = allowed.split(',').map((s) => s.trim()).filter(Boolean);
  const origin = allowed === '*' ? '*' : (allowedList.includes(reqOrigin) ? reqOrigin : allowedList[0] || '*');
  const requestedHeaders = request.headers.get('Access-Control-Request-Headers');
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': requestedHeaders || 'Content-Type, X-Lab-Actor, Accept',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
    'Cache-Control': 'no-store',
  };
}

function json(data, status, env, request) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(env, request),
    },
  });
}

function validateDateStr(str) {
  return typeof str === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(str);
}

function normalizeActor(raw) {
  const clean = String(raw || 'D').trim().toUpperCase().slice(0, 6);
  return clean || 'D';
}

async function logActivity(db, { projectId = null, sectorKey = null, actor, eventType, summary, pointsDelta = null }) {
  await db
    .prepare(
      'INSERT INTO activity (id, project_id, sector_key, actor_code, event_type, summary, points_delta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(makeId('act'), projectId, sectorKey, normalizeActor(actor), eventType, summary, pointsDelta, nowIso())
    .run();
}

async function getFullState(db) {
  const [membersRes, projectsRes, sectorsRes, tasksRes, approvalsRes, activityRes] = await Promise.all([
    db.prepare('SELECT code, display_name, role_label, is_core, active, created_at FROM members ORDER BY is_core DESC, created_at ASC').all(),
    db.prepare('SELECT id, project_number, title, start_date, duration_days, status, created_by, created_at, updated_at FROM projects ORDER BY project_number DESC').all(),
    db.prepare('SELECT id, project_id, sector_key, name, assignees_json, day_offset, duration_days, status, version, submitted_at, submitted_by, accepted_at, points, awarded_json, history_json, updated_at FROM sectors ORDER BY day_offset ASC').all(),
    db.prepare('SELECT id, sector_id, day_index, title, completed, completed_by, completed_at, created_by, created_at, updated_at FROM tasks ORDER BY day_index ASC, created_at ASC').all(),
    db.prepare('SELECT id, sector_id, version, approver_code, created_at FROM approvals ORDER BY created_at ASC').all(),
    db.prepare('SELECT id, project_id, sector_key, actor_code, event_type, summary, points_delta, created_at FROM activity ORDER BY created_at DESC LIMIT 200').all(),
  ]);

  const tasksBySector = new Map();
  for (const row of tasksRes.results || []) {
    if (!tasksBySector.has(row.sector_id)) tasksBySector.set(row.sector_id, []);
    tasksBySector.get(row.sector_id).push({
      id: row.id,
      dayIndex: row.day_index,
      t: row.title,
      d: Boolean(row.completed),
      completedBy: row.completed_by,
      completedAt: row.completed_at,
      createdBy: row.created_by,
      createdAt: row.created_at,
    });
  }

  const approvalsBySectorVer = new Map();
  for (const row of approvalsRes.results || []) {
    const key = `${row.sector_id}:${row.version}`;
    if (!approvalsBySectorVer.has(key)) approvalsBySectorVer.set(key, {});
    approvalsBySectorVer.get(key)[row.approver_code] = row.created_at;
  }

  const sectorsByProject = new Map();
  for (const row of sectorsRes.results || []) {
    if (!sectorsByProject.has(row.project_id)) sectorsByProject.set(row.project_id, []);
    const okMap = approvalsBySectorVer.get(`${row.id}:${row.version}`) || {};
    const okBool = {};
    for (const k of Object.keys(okMap)) okBool[k] = true;
    sectorsByProject.get(row.project_id).push({
      id: row.id,
      projectId: row.project_id,
      k: row.sector_key,
      n: row.name,
      who: safeJson(row.assignees_json, ['D']),
      off: row.day_offset,
      len: row.duration_days,
      status: row.status,
      version: row.version,
      sub: row.submitted_at,
      submittedBy: row.submitted_by,
      acceptedAt: row.accepted_at,
      pts: row.points,
      ok: okBool,
      okTimes: okMap,
      aw: safeJson(row.awarded_json, null),
      history: safeJson(row.history_json, []),
      todos: tasksBySector.get(row.id) || [],
    });
  }

  const members = (membersRes.results || []).map((m) => ({
    code: m.code,
    displayName: m.display_name,
    roleLabel: m.role_label,
    isCore: Boolean(m.is_core),
    active: Boolean(m.active),
    createdAt: m.created_at,
  }));

  const projects = (projectsRes.results || []).map((p) => ({
    id: p.id,
    no: p.project_number,
    title: p.title,
    start: p.start_date,
    days: p.duration_days,
    status: p.status,
    createdBy: p.created_by,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    sectors: sectorsByProject.get(p.id) || [],
  }));

  const activity = (activityRes.results || []).map((a) => ({
    id: a.id,
    projectId: a.project_id,
    sectorKey: a.sector_key,
    actor: a.actor_code,
    eventType: a.event_type,
    summary: a.summary,
    pointsDelta: a.points_delta,
    createdAt: a.created_at,
  }));

  return {
    serverTime: nowIso(),
    mode: 'd1',
    members,
    projects,
    activity,
  };
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(env, request) });
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const db = env.DB;

    try {
      if (pathname === '/api/health' && request.method === 'GET') {
        return json({ ok: true, mode: 'd1', serverTime: nowIso() }, 200, env, request);
      }

      if (pathname === '/api/state' && request.method === 'GET') {
        const state = await getFullState(db);
        return json(state, 200, env, request);
      }

      const body = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method)
        ? await request.json().catch(() => ({}))
        : {};
      const actor = normalizeActor(body.actor || request.headers.get('X-Lab-Actor') || url.searchParams.get('actor') || 'D');

      if (actor === 'VIEWER' && request.method !== 'GET') {
        return json({ error: 'Viewer mode is read-only. Switch to a crew member to make changes.' }, 403, env, request);
      }

      // POST /api/members — Add a 4th/5th team member
      if (pathname === '/api/members' && request.method === 'POST') {
        const code = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
        const displayName = String(body.displayName || code).trim().slice(0, 32);
        const roleLabel = String(body.roleLabel || 'collaborator').trim().slice(0, 48);
        if (!code || code === 'VIEWER') {
          return json({ error: 'Member code must be 1–4 letters or numbers.' }, 400, env, request);
        }
        const existing = await db.prepare('SELECT code FROM members WHERE code = ?').bind(code).first();
        if (existing) {
          return json({ error: `Crew member "${code}" already exists.` }, 409, env, request);
        }
        await db
          .prepare('INSERT INTO members (code, display_name, role_label, is_core, active, created_at) VALUES (?, ?, ?, 0, 1, ?)')
          .bind(code, displayName, roleLabel, nowIso())
          .run();
        await logActivity(db, {
          actor,
          eventType: 'MEMBER_ADDED',
          summary: `${actor} added crew member ${code} (${roleLabel})`,
        });
        return json({ ok: true, state: await getFullState(db) }, 201, env, request);
      }

      // PATCH /api/members/:code
      const memberMatch = pathname.match(/^\/api\/members\/([^/]+)$/);
      if (memberMatch && request.method === 'PATCH') {
        const code = decodeURIComponent(memberMatch[1]).toUpperCase();
        const existing = await db.prepare('SELECT * FROM members WHERE code = ?').bind(code).first();
        if (!existing) return json({ error: 'Member not found.' }, 404, env, request);
        const displayName = body.displayName !== undefined ? String(body.displayName).trim().slice(0, 32) || existing.display_name : existing.display_name;
        const roleLabel = body.roleLabel !== undefined ? String(body.roleLabel).trim().slice(0, 48) || existing.role_label : existing.role_label;
        const active = body.active !== undefined ? (body.active ? 1 : 0) : existing.active;
        if (existing.is_core && active === 0) {
          return json({ error: 'Core team members (D, V, P) cannot be deactivated.' }, 400, env, request);
        }
        await db
          .prepare('UPDATE members SET display_name = ?, role_label = ?, active = ? WHERE code = ?')
          .bind(displayName, roleLabel, active, code)
          .run();
        return json({ ok: true, state: await getFullState(db) }, 200, env, request);
      }

      // POST /api/projects
      if (pathname === '/api/projects' && request.method === 'POST') {
        const title = String(body.title || '').trim();
        const days = parseInt(body.days, 10);
        const start = String(body.start || '').trim();
        const clientMutationId = body.clientMutationId ? String(body.clientMutationId).slice(0, 80) : null;

        if (!title || title.length > 80) {
          return json({ error: 'Title must be between 1 and 80 characters.' }, 400, env, request);
        }
        if (!Number.isInteger(days) || days < 4 || days > 365) {
          return json({ error: 'Duration must be between 4 and 365 days.' }, 400, env, request);
        }
        if (!validateDateStr(start)) {
          return json({ error: 'Start date must be YYYY-MM-DD.' }, 400, env, request);
        }

        if (clientMutationId) {
          const dup = await db.prepare('SELECT id FROM projects WHERE client_mutation_id = ?').bind(clientMutationId).first();
          if (dup) {
            return json({ ok: true, projectId: dup.id, duplicate: true, state: await getFullState(db) }, 200, env, request);
          }
        }

        const maxRow = await db.prepare('SELECT COALESCE(MAX(project_number), 0) AS max_no FROM projects').first();
        const projectNo = (maxRow?.max_no || 0) + 1;
        const projectId = safeClientId(body.id, 'prj');
        const ts = nowIso();

        await db
          .prepare(
            'INSERT INTO projects (id, project_number, title, start_date, duration_days, status, created_by, client_mutation_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
          )
          .bind(projectId, projectNo, title, start, days, 'active', actor, clientMutationId, ts, ts)
          .run();

        const lengths = planDurations(days);
        let offset = 0;
        for (let i = 0; i < SECTOR_DEFS.length; i++) {
          const def = SECTOR_DEFS[i];
          const customWho = Array.isArray(body.assignees?.[def.k]) && body.assignees[def.k].length > 0
            ? body.assignees[def.k].map((c) => normalizeActor(c))
            : def.who;
          const sectorId = safeClientId(body.sectorIds?.[def.k], 'sec');
          await db
            .prepare(
              'INSERT INTO sectors (id, project_id, sector_key, name, assignees_json, day_offset, duration_days, status, version, history_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)'
            )
            .bind(sectorId, projectId, def.k, def.n, JSON.stringify(customWho), offset, lengths[i], '[]', ts)
            .run();
          offset += lengths[i];
        }

        await logActivity(db, {
          projectId,
          actor,
          eventType: 'PROJECT_CREATED',
          summary: `${actor} started Project ${projectNo}: "${title}" (${days} days)`,
        });

        return json({ ok: true, projectId, state: await getFullState(db) }, 201, env, request);
      }

      // PATCH / DELETE /api/projects/:id
      const projMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
      if (projMatch && request.method === 'PATCH') {
        const projectId = decodeURIComponent(projMatch[1]);
        const project = await db.prepare('SELECT * FROM projects WHERE id = ?').bind(projectId).first();
        if (!project) return json({ error: 'Project not found.' }, 404, env, request);

        const nextTitle = body.title !== undefined ? String(body.title).trim() : project.title;
        const nextStatus = body.status !== undefined ? String(body.status) : project.status;
        if (!nextTitle || nextTitle.length > 80) {
          return json({ error: 'Title must be between 1 and 80 characters.' }, 400, env, request);
        }
        if (!['active', 'archived'].includes(nextStatus)) {
          return json({ error: 'Invalid project status.' }, 400, env, request);
        }

        await db
          .prepare('UPDATE projects SET title = ?, status = ?, updated_at = ? WHERE id = ?')
          .bind(nextTitle, nextStatus, nowIso(), projectId)
          .run();

        if (nextStatus !== project.status) {
          await logActivity(db, {
            projectId,
            actor,
            eventType: nextStatus === 'archived' ? 'PROJECT_ARCHIVED' : 'PROJECT_RESTORED',
            summary: `${actor} ${nextStatus === 'archived' ? 'archived' : 'restored'} Project ${project.project_number}: "${nextTitle}"`,
          });
        }
        return json({ ok: true, state: await getFullState(db) }, 200, env, request);
      }

      if (projMatch && request.method === 'DELETE') {
        const projectId = decodeURIComponent(projMatch[1]);
        const project = await db.prepare('SELECT * FROM projects WHERE id = ?').bind(projectId).first();
        if (!project) return json({ error: 'Project not found.' }, 404, env, request);
        // Explicit cascade delete so D1 never leaves orphan rows regardless of PRAGMA foreign_keys state
        await db.batch([
          db.prepare('DELETE FROM approvals WHERE sector_id IN (SELECT id FROM sectors WHERE project_id = ?)').bind(projectId),
          db.prepare('DELETE FROM tasks WHERE sector_id IN (SELECT id FROM sectors WHERE project_id = ?)').bind(projectId),
          db.prepare('DELETE FROM sectors WHERE project_id = ?').bind(projectId),
          db.prepare('DELETE FROM projects WHERE id = ?').bind(projectId),
        ]);
        await logActivity(db, {
          actor,
          eventType: 'PROJECT_DELETED',
          summary: `${actor} permanently deleted Project ${project.project_number}: "${project.title}"`,
        });
        return json({ ok: true, state: await getFullState(db) }, 200, env, request);
      }

      // PATCH /api/sectors/:id/status
      const secStatusMatch = pathname.match(/^\/api\/sectors\/([^/]+)\/status$/);
      if (secStatusMatch && request.method === 'PATCH') {
        const sectorId = decodeURIComponent(secStatusMatch[1]);
        const status = parseInt(body.status, 10);
        if (![0, 1, 2].includes(status)) return json({ error: 'Status must be 0, 1, or 2.' }, 400, env, request);
        const sector = await db.prepare('SELECT * FROM sectors WHERE id = ?').bind(sectorId).first();
        if (!sector) return json({ error: 'Sector not found.' }, 404, env, request);
        await db.prepare('UPDATE sectors SET status = ?, updated_at = ? WHERE id = ?').bind(status, nowIso(), sectorId).run();
        return json({ ok: true, state: await getFullState(db) }, 200, env, request);
      }

      // PATCH /api/sectors/:id/assignees
      const secAssignMatch = pathname.match(/^\/api\/sectors\/([^/]+)\/assignees$/);
      if (secAssignMatch && request.method === 'PATCH') {
        const sectorId = decodeURIComponent(secAssignMatch[1]);
        const who = Array.isArray(body.who) ? [...new Set(body.who.map((c) => normalizeActor(c)).filter(Boolean))] : [];
        if (who.length === 0) return json({ error: 'Sector must have at least one assigned crew member.' }, 400, env, request);
        const sector = await db.prepare('SELECT * FROM sectors WHERE id = ?').bind(sectorId).first();
        if (!sector) return json({ error: 'Sector not found.' }, 404, env, request);
        await db.prepare('UPDATE sectors SET assignees_json = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(who), nowIso(), sectorId).run();
        return json({ ok: true, state: await getFullState(db) }, 200, env, request);
      }

      // POST /api/sectors/:id/tasks
      const secTaskMatch = pathname.match(/^\/api\/sectors\/([^/]+)\/tasks$/);
      if (secTaskMatch && request.method === 'POST') {
        const sectorId = decodeURIComponent(secTaskMatch[1]);
        const dayIndex = parseInt(body.dayIndex, 10);
        const title = String(body.title || '').trim();
        const clientMutationId = body.clientMutationId ? String(body.clientMutationId).slice(0, 80) : null;
        const sector = await db.prepare('SELECT * FROM sectors WHERE id = ?').bind(sectorId).first();
        if (!sector) return json({ error: 'Sector not found.' }, 404, env, request);
        if (!Number.isInteger(dayIndex) || dayIndex < 0 || dayIndex >= sector.duration_days) {
          return json({ error: 'Invalid day index for sector.' }, 400, env, request);
        }
        if (!title || title.length > 100) {
          return json({ error: 'Task title must be 1–100 characters.' }, 400, env, request);
        }
        if (clientMutationId) {
          const dup = await db.prepare('SELECT id FROM tasks WHERE client_mutation_id = ?').bind(clientMutationId).first();
          if (dup) return json({ ok: true, taskId: dup.id, duplicate: true, state: await getFullState(db) }, 200, env, request);
        }
        const taskId = safeClientId(body.id, 'tsk');
        const ts = nowIso();
        await db
          .prepare(
            'INSERT INTO tasks (id, sector_id, day_index, title, completed, created_by, client_mutation_id, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)'
          )
          .bind(taskId, sectorId, dayIndex, title, actor, clientMutationId, ts, ts)
          .run();
        return json({ ok: true, taskId, state: await getFullState(db) }, 201, env, request);
      }

      // PATCH / DELETE /api/tasks/:id
      const taskMatch = pathname.match(/^\/api\/tasks\/([^/]+)$/);
      if (taskMatch && request.method === 'PATCH') {
        const taskId = decodeURIComponent(taskMatch[1]);
        const task = await db.prepare('SELECT * FROM tasks WHERE id = ?').bind(taskId).first();
        if (!task) return json({ error: 'Task not found.' }, 404, env, request);
        const sector = await db.prepare('SELECT * FROM sectors WHERE id = ?').bind(task.sector_id).first();
        const ts = nowIso();
        const completed = body.completed !== undefined ? (body.completed ? 1 : 0) : task.completed;
        const title = body.title !== undefined ? String(body.title).trim().slice(0, 100) || task.title : task.title;
        const completedBy = completed ? (task.completed ? task.completed_by : actor) : null;
        const completedAt = completed ? (task.completed ? task.completed_at : ts) : null;

        await db
          .prepare('UPDATE tasks SET title = ?, completed = ?, completed_by = ?, completed_at = ?, updated_at = ? WHERE id = ?')
          .bind(title, completed, completedBy, completedAt, ts, taskId)
          .run();

        if (completed && !task.completed && sector) {
          await logActivity(db, {
            projectId: sector.project_id,
            sectorKey: sector.sector_key,
            actor,
            eventType: 'TASK_COMPLETED',
            summary: `${actor} completed "${title}" in ${sector.name}`,
          });
        }
        return json({ ok: true, state: await getFullState(db) }, 200, env, request);
      }

      if (taskMatch && request.method === 'DELETE') {
        const taskId = decodeURIComponent(taskMatch[1]);
        await db.prepare('DELETE FROM tasks WHERE id = ?').bind(taskId).run();
        return json({ ok: true, state: await getFullState(db) }, 200, env, request);
      }

      // POST /api/sectors/:id/submit — Server-authoritative submission & point calculation
      const submitMatch = pathname.match(/^\/api\/sectors\/([^/]+)\/submit$/);
      if (submitMatch && request.method === 'POST') {
        const sectorId = decodeURIComponent(submitMatch[1]);
        const sector = await db.prepare('SELECT * FROM sectors WHERE id = ?').bind(sectorId).first();
        if (!sector) return json({ error: 'Sector not found.' }, 404, env, request);
        if (sector.submitted_at) {
          return json({ ok: true, duplicate: true, state: await getFullState(db) }, 200, env, request);
        }
        const project = await db.prepare('SELECT * FROM projects WHERE id = ?').bind(sector.project_id).first();
        if (!project) return json({ error: 'Project not found.' }, 404, env, request);

        const subTime = body.simulatedAt && !Number.isNaN(Date.parse(body.simulatedAt))
          ? new Date(body.simulatedAt)
          : new Date();
        const due = dueDateForSector(project.start_date, sector.day_offset, sector.duration_days);
        const pts = calculateAward(subTime, due);
        const nextVersion = (sector.version || 0) + 1;
        const ts = subTime.toISOString();
        const history = safeJson(sector.history_json, []);
        history.push({ version: nextVersion, action: 'submitted', actor, points: pts, timestamp: ts });

        await db
          .prepare(
            'UPDATE sectors SET status = 2, version = ?, submitted_at = ?, submitted_by = ?, accepted_at = NULL, points = ?, awarded_json = NULL, history_json = ?, updated_at = ? WHERE id = ?'
          )
          .bind(nextVersion, ts, actor, pts, JSON.stringify(history), nowIso(), sectorId)
          .run();

        await logActivity(db, {
          projectId: project.id,
          sectorKey: sector.sector_key,
          actor,
          eventType: 'SECTOR_SUBMITTED',
          summary: `${actor} submitted ${sector.name} v${nextVersion} (${pts > 0 ? '+' : ''}${pts} pending review)`,
          pointsDelta: null,
        });

        return json({ ok: true, points: pts, version: nextVersion, state: await getFullState(db) }, 200, env, request);
      }

      // POST /api/sectors/:id/approvals — Server-authoritative peer star & goal award
      const approvalMatch = pathname.match(/^\/api\/sectors\/([^/]+)\/approvals$/);
      if (approvalMatch && request.method === 'POST') {
        const sectorId = decodeURIComponent(approvalMatch[1]);
        const sector = await db.prepare('SELECT * FROM sectors WHERE id = ?').bind(sectorId).first();
        if (!sector) return json({ error: 'Sector not found.' }, 404, env, request);
        if (!sector.submitted_at || !sector.version) {
          return json({ error: 'Sector must be submitted before it can be starred.' }, 400, env, request);
        }

        const approver = normalizeActor(body.approver || actor);
        const assignees = safeJson(sector.assignees_json, []);
        if (assignees.includes(approver)) {
          return json({ error: `${approver} is assigned to ${sector.name} and cannot star their own work.` }, 403, env, request);
        }

        const existing = await db
          .prepare('SELECT id FROM approvals WHERE sector_id = ? AND version = ? AND approver_code = ?')
          .bind(sectorId, sector.version, approver)
          .first();

        const ts = nowIso();
        const history = safeJson(sector.history_json, []);

        if (existing) {
          await db.prepare('DELETE FROM approvals WHERE id = ?').bind(existing.id).run();
          history.push({ version: sector.version, action: 'star_removed', actor: approver, timestamp: ts });
        } else {
          await db
            .prepare('INSERT OR IGNORE INTO approvals (id, sector_id, version, approver_code, created_at) VALUES (?, ?, ?, ?, ?)')
            .bind(makeId('apr'), sectorId, sector.version, approver, ts)
            .run();
          history.push({ version: sector.version, action: 'starred', actor: approver, timestamp: ts });
        }

        const allApprovals = await db
          .prepare('SELECT approver_code FROM approvals WHERE sector_id = ? AND version = ?')
          .bind(sectorId, sector.version)
          .all();
        const approverCodes = (allApprovals.results || []).map((r) => r.approver_code);
        const rule = requiredApprovalRule(sector.sector_key, assignees);
        const meetsCount = approverCodes.length >= rule.requiredCount;
        const meetsMust = rule.mustInclude.every((reqCode) => approverCodes.includes(reqCode));

        const wasAccepted = Boolean(sector.awarded_json);
        let awardedJson = null;
        let acceptedAt = null;

        if (meetsCount && meetsMust) {
          const aw = {};
          for (const memberCode of assignees) {
            aw[memberCode] = sector.points;
          }
          awardedJson = JSON.stringify(aw);
          acceptedAt = sector.accepted_at || ts;
          if (!wasAccepted) {
            history.push({ version: sector.version, action: 'accepted', actor: approver, points: sector.points, timestamp: ts });
            await logActivity(db, {
              projectId: sector.project_id,
              sectorKey: sector.sector_key,
              actor: approver,
              eventType: 'GOAL_AWARDED',
              summary: `${approver} gave final ★ on ${sector.name} v${sector.version} — ${assignees.join(' + ')} awarded ${sector.points > 0 ? '+' : ''}${sector.points} goals`,
              pointsDelta: sector.points,
            });
          }
        } else if (!existing) {
          await logActivity(db, {
            projectId: sector.project_id,
            sectorKey: sector.sector_key,
            actor: approver,
            eventType: 'SECTOR_STARRED',
            summary: `${approver} starred ${sector.name} v${sector.version} (${approverCodes.length}/${rule.requiredCount})`,
          });
        }

        await db
          .prepare('UPDATE sectors SET awarded_json = ?, accepted_at = ?, history_json = ?, updated_at = ? WHERE id = ?')
          .bind(awardedJson, acceptedAt, JSON.stringify(history), ts, sectorId)
          .run();

        return json({ ok: true, accepted: Boolean(awardedJson), state: await getFullState(db) }, 200, env, request);
      }

      // POST /api/sectors/:id/reject — Request changes
      const rejectMatch = pathname.match(/^\/api\/sectors\/([^/]+)\/reject$/);
      if (rejectMatch && request.method === 'POST') {
        const sectorId = decodeURIComponent(rejectMatch[1]);
        const sector = await db.prepare('SELECT * FROM sectors WHERE id = ?').bind(sectorId).first();
        if (!sector) return json({ error: 'Sector not found.' }, 404, env, request);
        const ts = nowIso();
        const note = String(body.note || '').trim().slice(0, 140);
        const history = safeJson(sector.history_json, []);
        history.push({ version: sector.version || 1, action: 'changes_requested', actor, note, timestamp: ts });

        await db.prepare('DELETE FROM approvals WHERE sector_id = ? AND version = ?').bind(sectorId, sector.version || 0).run();
        await db
          .prepare(
            'UPDATE sectors SET status = 1, submitted_at = NULL, submitted_by = NULL, accepted_at = NULL, points = NULL, awarded_json = NULL, history_json = ?, updated_at = ? WHERE id = ?'
          )
          .bind(JSON.stringify(history), ts, sectorId)
          .run();

        await logActivity(db, {
          projectId: sector.project_id,
          sectorKey: sector.sector_key,
          actor,
          eventType: 'SECTOR_REJECTED',
          summary: `${actor} requested changes on ${sector.name} v${sector.version || 1}${note ? `: "${note}"` : ''}`,
        });

        return json({ ok: true, state: await getFullState(db) }, 200, env, request);
      }

      // POST /api/sectors/:id/withdraw — Withdraw submission or undo acceptance
      const withdrawMatch = pathname.match(/^\/api\/sectors\/([^/]+)\/withdraw$/);
      if (withdrawMatch && request.method === 'POST') {
        const sectorId = decodeURIComponent(withdrawMatch[1]);
        const sector = await db.prepare('SELECT * FROM sectors WHERE id = ?').bind(sectorId).first();
        if (!sector) return json({ error: 'Sector not found.' }, 404, env, request);
        const ts = nowIso();
        const history = safeJson(sector.history_json, []);
        history.push({ version: sector.version || 1, action: 'withdrawn', actor, timestamp: ts });

        await db.prepare('DELETE FROM approvals WHERE sector_id = ? AND version = ?').bind(sectorId, sector.version || 0).run();
        await db
          .prepare(
            'UPDATE sectors SET submitted_at = NULL, submitted_by = NULL, accepted_at = NULL, points = NULL, awarded_json = NULL, history_json = ?, updated_at = ? WHERE id = ?'
          )
          .bind(JSON.stringify(history), ts, sectorId)
          .run();

        await logActivity(db, {
          projectId: sector.project_id,
          sectorKey: sector.sector_key,
          actor,
          eventType: 'SECTOR_WITHDRAWN',
          summary: `${actor} withdrew ${sector.name} v${sector.version || 1} submission`,
        });

        return json({ ok: true, state: await getFullState(db) }, 200, env, request);
      }

      // POST /api/migrate — Import legacy animlab_v1 localStorage data into D1
      if (pathname === '/api/migrate' && request.method === 'POST') {
        const legacy = body.legacyState;
        if (!legacy || !Array.isArray(legacy.projects)) {
          return json({ error: 'Invalid legacy state payload.' }, 400, env, request);
        }
        const existingTitles = new Set(
          ((await db.prepare('SELECT title, start_date FROM projects').all()).results || []).map(
            (r) => `${r.title}::${r.start_date}`
          )
        );
        const maxRow = await db.prepare('SELECT COALESCE(MAX(project_number), 0) AS max_no FROM projects').first();
        let nextNo = (maxRow?.max_no || 0) + 1;
        let imported = 0;

        for (const lp of legacy.projects) {
          const title = String(lp.title || '').trim().slice(0, 80);
          const start = validateDateStr(lp.start) ? lp.start : nowIso().slice(0, 10);
          const days = Math.min(365, Math.max(4, parseInt(lp.days, 10) || 30));
          if (!title || existingTitles.has(`${title}::${start}`)) continue;

          const projectId = makeId('prj');
          const ts = nowIso();
          await db
            .prepare(
              'INSERT INTO projects (id, project_number, title, start_date, duration_days, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
            )
            .bind(projectId, nextNo++, title, start, days, 'active', actor, ts, ts)
            .run();

          for (const ls of lp.sectors || []) {
            const sectorId = makeId('sec');
            const ver = ls.sub ? 1 : 0;
            const history = [];
            if (ls.sub) history.push({ version: 1, action: 'submitted', actor: (ls.who && ls.who[0]) || actor, points: ls.pts ?? null, timestamp: ls.sub });
            if (ls.aw) history.push({ version: 1, action: 'accepted', actor, points: ls.pts ?? null, timestamp: ls.sub || ts });

            await db
              .prepare(
                'INSERT INTO sectors (id, project_id, sector_key, name, assignees_json, day_offset, duration_days, status, version, submitted_at, submitted_by, accepted_at, points, awarded_json, history_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
              )
              .bind(
                sectorId,
                projectId,
                ls.k,
                ls.n || ls.k,
                JSON.stringify(Array.isArray(ls.who) ? ls.who : ['D']),
                ls.off || 0,
                ls.len || 1,
                [0, 1, 2].includes(ls.status) ? ls.status : 0,
                ver,
                ls.sub || null,
                ls.sub ? ((ls.who && ls.who[0]) || actor) : null,
                ls.aw ? (ls.sub || ts) : null,
                ls.pts ?? null,
                ls.aw ? JSON.stringify(ls.aw) : null,
                JSON.stringify(history),
                ts
              )
              .run();

            if (ls.ok && ver > 0) {
              for (const [approverCode, val] of Object.entries(ls.ok)) {
                if (val) {
                  await db
                    .prepare('INSERT OR IGNORE INTO approvals (id, sector_id, version, approver_code, created_at) VALUES (?, ?, ?, ?, ?)')
                    .bind(makeId('apr'), sectorId, ver, normalizeActor(approverCode), ts)
                    .run();
                }
              }
            }

            if (ls.todos && typeof ls.todos === 'object') {
              for (const [dayKey, list] of Object.entries(ls.todos)) {
                const dIdx = parseInt(dayKey, 10);
                if (!Number.isInteger(dIdx) || !Array.isArray(list)) continue;
                for (const item of list) {
                  const tTitle = String(item.t || '').trim().slice(0, 100);
                  if (!tTitle) continue;
                  await db
                    .prepare(
                      'INSERT INTO tasks (id, sector_id, day_index, title, completed, completed_by, completed_at, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
                    )
                    .bind(makeId('tsk'), sectorId, dIdx, tTitle, item.d ? 1 : 0, item.d ? actor : null, item.d ? ts : null, actor, ts, ts)
                    .run();
                }
              }
            }
          }
          imported++;
        }

        if (imported > 0) {
          await logActivity(db, {
            actor,
            eventType: 'LEGACY_IMPORT',
            summary: `${actor} migrated ${imported} legacy project${imported === 1 ? '' : 's'} into D1`,
          });
        }
        return json({ ok: true, imported, state: await getFullState(db) }, 200, env, request);
      }

      return json({ error: 'Route not found.' }, 404, env, request);
    } catch (err) {
      console.error('Worker API error:', err);
      const msg = String(err?.message || '');
      if (msg.includes('no such table')) {
        return json(
          { error: 'Database schema not applied. Run: npx wrangler d1 migrations apply the-lab-db --remote' },
          500,
          env,
          request
        );
      }
      return json({ error: 'Internal server error.' }, 500, env, request);
    }
  },
};
