/**
 * The Lab — Zero-Dependency Local Dev Server (Port 3000)
 * Serves static PWA frontend + mirrors the exact Cloudflare Worker / D1 REST API locally.
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = parseInt(process.env.PORT || '3000', 10);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_FILE = path.resolve(__dirname, process.env.LAB_DATA_FILE || '.lab-data.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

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

function validateDateStr(str) {
  return typeof str === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(str);
}

function normalizeActor(raw) {
  const clean = String(raw || 'D').trim().toUpperCase().slice(0, 6);
  return clean || 'D';
}

function countWords(text) {
  const clean = String(text || '').trim();
  return clean ? clean.split(/\s+/).length : 0;
}

function createInitialStore() {
  const ts = nowIso();
  return {
    nextProjectNumber: 1,
    members: [
      { code: 'D', displayName: 'D', roleLabel: 'script · storyboard', isCore: true, active: true, createdAt: ts },
      { code: 'V', displayName: 'V', roleLabel: 'scenes · storyboard', isCore: true, active: true, createdAt: ts },
      { code: 'P', displayName: 'P', roleLabel: 'edit', isCore: true, active: true, createdAt: ts },
    ],
    projects: [],
    activity: [],
    scriptWip: {},
    scriptDrafts: [],
    scriptNotes: [],
    storyboardHighlights: {},
    mutationIndex: {},
  };
}

function loadStore() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      if (parsed && Array.isArray(parsed.projects) && Array.isArray(parsed.members)) {
        parsed.activity = Array.isArray(parsed.activity) ? parsed.activity : [];
        parsed.scriptWip = parsed.scriptWip && typeof parsed.scriptWip === 'object' ? parsed.scriptWip : {};
        parsed.scriptDrafts = Array.isArray(parsed.scriptDrafts) ? parsed.scriptDrafts : [];
        parsed.scriptNotes = Array.isArray(parsed.scriptNotes) ? parsed.scriptNotes : [];
        parsed.storyboardHighlights =
          parsed.storyboardHighlights && typeof parsed.storyboardHighlights === 'object' ? parsed.storyboardHighlights : {};
        parsed.mutationIndex = parsed.mutationIndex || {};
        parsed.nextProjectNumber = parsed.nextProjectNumber || (parsed.projects.reduce((m, p) => Math.max(m, p.no || 0), 0) + 1);
        return parsed;
      }
    }
  } catch (err) {
    console.warn('Could not load existing local store, starting fresh:', err.message);
  }
  const fresh = createInitialStore();
  saveStore(fresh);
  return fresh;
}

function saveStore(store) {
  const tmp = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmp, DATA_FILE);
}

const store = loadStore();

function logActivity({ projectId = null, sectorKey = null, actor, eventType, summary, pointsDelta = null }) {
  store.activity.unshift({
    id: makeId('act'),
    projectId,
    sectorKey,
    actor: normalizeActor(actor),
    eventType,
    summary,
    pointsDelta,
    createdAt: nowIso(),
  });
  if (store.activity.length > 250) {
    store.activity.length = 250;
  }
}

function findSector(sectorId) {
  for (const p of store.projects) {
    for (const s of p.sectors) {
      if (s.id === sectorId) return { project: p, sector: s };
    }
  }
  return null;
}

function findTask(taskId) {
  for (const p of store.projects) {
    for (const s of p.sectors) {
      const idx = s.todos.findIndex((t) => t.id === taskId);
      if (idx !== -1) return { project: p, sector: s, task: s.todos[idx], idx };
    }
  }
  return null;
}

function getProjectScriptMeta(projectId) {
  const drafts = store.scriptDrafts
    .filter((d) => d.projectId === projectId)
    .sort((a, b) => b.version - a.version);
  const latest = drafts[0] || null;
  const wip = store.scriptWip[projectId] || null;
  const hasWip = Boolean(wip && String(wip.content || '').trim().length > 0);
  const openNotesCount = store.scriptNotes.filter((n) => n.projectId === projectId && !n.resolved).length;
  if (!latest && !hasWip && openNotesCount === 0) return null;
  return {
    draftCount: drafts.length,
    latestVersion: latest ? latest.version : 0,
    uploadedBy: latest ? latest.uploadedBy : null,
    uploadedAt: latest ? latest.createdAt : null,
    changeNote: latest ? latest.changeNote : '',
    sourceFilename: latest ? latest.sourceFilename : null,
    wordCount: latest ? latest.wordCount : 0,
    openNotesCount,
    hasWip,
    wipWordCount: hasWip ? wip.wordCount : 0,
    wipUpdatedBy: hasWip ? wip.updatedBy : null,
    wipUpdatedAt: hasWip ? wip.updatedAt : null,
  };
}

function getProjectScriptsBundle(projectId) {
  const wip = store.scriptWip[projectId] || null;
  const drafts = store.scriptDrafts
    .filter((d) => d.projectId === projectId)
    .sort((a, b) => b.version - a.version);
  const notes = store.scriptNotes
    .filter((n) => n.projectId === projectId)
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const highlight = (store.storyboardHighlights && store.storyboardHighlights[projectId]) || null;
  return { wip, drafts, notes, highlight };
}

function serializeState() {
  const projects = [...store.projects]
    .sort((a, b) => b.no - a.no)
    .map((p) => ({
      ...p,
      sectors: (p.sectors || []).map((s) =>
        s.k === 'script' ? { ...s, scriptMeta: getProjectScriptMeta(p.id) } : s
      ),
    }));
  return {
    serverTime: nowIso(),
    mode: 'local',
    members: store.members,
    projects,
    activity: store.activity.slice(0, 200),
  };
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Lab-Actor, Accept',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) throw new Error('Payload too large');
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return {};
  }
}

async function handleApi(req, res, url) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Lab-Actor, Accept',
    });
    res.end();
    return;
  }

  const pathname = url.pathname.replace(/\/+$/, '') || '/';

  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, mode: 'local', serverTime: nowIso() });
  }

  if (pathname === '/api/state' && req.method === 'GET') {
    return sendJson(res, 200, serializeState());
  }

  const body = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) ? await readJsonBody(req) : {};
  const actor = normalizeActor(body.actor || req.headers['x-lab-actor'] || url.searchParams.get('actor') || 'D');

  if (actor === 'VIEWER' && req.method !== 'GET') {
    return sendJson(res, 403, { error: 'Viewer mode is read-only. Switch to a crew member to make changes.' });
  }

  // POST /api/members
  if (pathname === '/api/members' && req.method === 'POST') {
    const code = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    const displayName = String(body.displayName || code).trim().slice(0, 32);
    const roleLabel = String(body.roleLabel || 'collaborator').trim().slice(0, 48);
    if (!code || code === 'VIEWER') {
      return sendJson(res, 400, { error: 'Member code must be 1–4 letters or numbers.' });
    }
    if (store.members.some((m) => m.code === code)) {
      return sendJson(res, 409, { error: `Crew member "${code}" already exists.` });
    }
    store.members.push({ code, displayName, roleLabel, isCore: false, active: true, createdAt: nowIso() });
    logActivity({ actor, eventType: 'MEMBER_ADDED', summary: `${actor} added crew member ${code} (${roleLabel})` });
    saveStore(store);
    return sendJson(res, 201, { ok: true, state: serializeState() });
  }

  // PATCH /api/members/:code
  const memberMatch = pathname.match(/^\/api\/members\/([^/]+)$/);
  if (memberMatch && req.method === 'PATCH') {
    const code = decodeURIComponent(memberMatch[1]).toUpperCase();
    const m = store.members.find((x) => x.code === code);
    if (!m) return sendJson(res, 404, { error: 'Member not found.' });
    if (m.isCore && body.active === false) {
      return sendJson(res, 400, { error: 'Core team members (D, V, P) cannot be deactivated.' });
    }
    if (body.displayName !== undefined) m.displayName = String(body.displayName).trim().slice(0, 32) || m.displayName;
    if (body.roleLabel !== undefined) m.roleLabel = String(body.roleLabel).trim().slice(0, 48) || m.roleLabel;
    if (body.active !== undefined) m.active = Boolean(body.active);
    saveStore(store);
    return sendJson(res, 200, { ok: true, state: serializeState() });
  }

  // POST /api/projects
  if (pathname === '/api/projects' && req.method === 'POST') {
    const title = String(body.title || '').trim();
    const days = parseInt(body.days, 10);
    const start = String(body.start || '').trim();
    const clientMutationId = body.clientMutationId ? String(body.clientMutationId).slice(0, 80) : null;

    if (!title || title.length > 80) return sendJson(res, 400, { error: 'Title must be between 1 and 80 characters.' });
    if (!Number.isInteger(days) || days < 4 || days > 365) return sendJson(res, 400, { error: 'Duration must be between 4 and 365 days.' });
    if (!validateDateStr(start)) return sendJson(res, 400, { error: 'Start date must be YYYY-MM-DD.' });

    if (clientMutationId && store.mutationIndex[clientMutationId]) {
      return sendJson(res, 200, { ok: true, projectId: store.mutationIndex[clientMutationId], duplicate: true, state: serializeState() });
    }

    const projectNo = store.nextProjectNumber++;
    const projectId = safeClientId(body.id, 'prj');
    const ts = nowIso();
    const lengths = planDurations(days);
    let offset = 0;
    const sectors = SECTOR_DEFS.map((def, i) => {
      const customWho = Array.isArray(body.assignees?.[def.k]) && body.assignees[def.k].length > 0
        ? body.assignees[def.k].map((c) => normalizeActor(c))
        : [...def.who];
      const sec = {
        id: safeClientId(body.sectorIds?.[def.k], 'sec'),
        projectId,
        k: def.k,
        n: def.n,
        who: customWho,
        off: offset,
        len: lengths[i],
        status: 0,
        version: 0,
        sub: null,
        submittedBy: null,
        acceptedAt: null,
        pts: null,
        ok: {},
        okTimes: {},
        aw: null,
        history: [],
        todos: [],
      };
      offset += lengths[i];
      return sec;
    });

    store.projects.push({
      id: projectId,
      no: projectNo,
      title,
      start,
      days,
      status: 'active',
      createdBy: actor,
      createdAt: ts,
      updatedAt: ts,
      sectors,
    });
    if (clientMutationId) store.mutationIndex[clientMutationId] = projectId;

    logActivity({
      projectId,
      actor,
      eventType: 'PROJECT_CREATED',
      summary: `${actor} started Project ${projectNo}: "${title}" (${days} days)`,
    });
    saveStore(store);
    return sendJson(res, 201, { ok: true, projectId, state: serializeState() });
  }

  // PATCH / DELETE /api/projects/:id
  const projMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
  if (projMatch && req.method === 'PATCH') {
    const projectId = decodeURIComponent(projMatch[1]);
    const p = store.projects.find((x) => x.id === projectId);
    if (!p) return sendJson(res, 404, { error: 'Project not found.' });
    const prevStatus = p.status;
    if (body.title !== undefined) {
      const t = String(body.title).trim();
      if (!t || t.length > 80) return sendJson(res, 400, { error: 'Title must be between 1 and 80 characters.' });
      p.title = t;
    }
    if (body.status !== undefined) {
      if (!['active', 'archived'].includes(body.status)) return sendJson(res, 400, { error: 'Invalid project status.' });
      p.status = body.status;
    }
    p.updatedAt = nowIso();
    if (p.status !== prevStatus) {
      logActivity({
        projectId: p.id,
        actor,
        eventType: p.status === 'archived' ? 'PROJECT_ARCHIVED' : 'PROJECT_RESTORED',
        summary: `${actor} ${p.status === 'archived' ? 'archived' : 'restored'} Project ${p.no}: "${p.title}"`,
      });
    }
    saveStore(store);
    return sendJson(res, 200, { ok: true, state: serializeState() });
  }

  if (projMatch && req.method === 'DELETE') {
    const projectId = decodeURIComponent(projMatch[1]);
    const idx = store.projects.findIndex((x) => x.id === projectId);
    if (idx === -1) return sendJson(res, 404, { error: 'Project not found.' });
    const [removed] = store.projects.splice(idx, 1);
    delete store.scriptWip[projectId];
    if (store.storyboardHighlights) delete store.storyboardHighlights[projectId];
    store.scriptDrafts = store.scriptDrafts.filter((d) => d.projectId !== projectId);
    store.scriptNotes = store.scriptNotes.filter((n) => n.projectId !== projectId);
    logActivity({
      actor,
      eventType: 'PROJECT_DELETED',
      summary: `${actor} permanently deleted Project ${removed.no}: "${removed.title}"`,
    });
    saveStore(store);
    return sendJson(res, 200, { ok: true, state: serializeState() });
  }

  // PATCH /api/sectors/:id/status
  const secStatusMatch = pathname.match(/^\/api\/sectors\/([^/]+)\/status$/);
  if (secStatusMatch && req.method === 'PATCH') {
    const found = findSector(decodeURIComponent(secStatusMatch[1]));
    if (!found) return sendJson(res, 404, { error: 'Sector not found.' });
    const status = parseInt(body.status, 10);
    if (![0, 1, 2].includes(status)) return sendJson(res, 400, { error: 'Status must be 0, 1, or 2.' });
    found.sector.status = status;
    found.project.updatedAt = nowIso();
    saveStore(store);
    return sendJson(res, 200, { ok: true, state: serializeState() });
  }

  // PATCH /api/sectors/:id/assignees
  const secAssignMatch = pathname.match(/^\/api\/sectors\/([^/]+)\/assignees$/);
  if (secAssignMatch && req.method === 'PATCH') {
    const found = findSector(decodeURIComponent(secAssignMatch[1]));
    if (!found) return sendJson(res, 404, { error: 'Sector not found.' });
    const who = Array.isArray(body.who) ? [...new Set(body.who.map((c) => normalizeActor(c)).filter(Boolean))] : [];
    if (who.length === 0) return sendJson(res, 400, { error: 'Sector must have at least one assigned crew member.' });
    found.sector.who = who;
    found.project.updatedAt = nowIso();
    saveStore(store);
    return sendJson(res, 200, { ok: true, state: serializeState() });
  }

  // POST /api/sectors/:id/tasks
  const secTaskMatch = pathname.match(/^\/api\/sectors\/([^/]+)\/tasks$/);
  if (secTaskMatch && req.method === 'POST') {
    const found = findSector(decodeURIComponent(secTaskMatch[1]));
    if (!found) return sendJson(res, 404, { error: 'Sector not found.' });
    const dayIndex = parseInt(body.dayIndex, 10);
    const title = String(body.title || '').trim();
    const clientMutationId = body.clientMutationId ? String(body.clientMutationId).slice(0, 80) : null;
    if (!Number.isInteger(dayIndex) || dayIndex < 0 || dayIndex >= found.sector.len) {
      return sendJson(res, 400, { error: 'Invalid day index for sector.' });
    }
    if (!title || title.length > 100) return sendJson(res, 400, { error: 'Task title must be 1–100 characters.' });
    if (clientMutationId && store.mutationIndex[clientMutationId]) {
      return sendJson(res, 200, { ok: true, taskId: store.mutationIndex[clientMutationId], duplicate: true, state: serializeState() });
    }
    const taskId = safeClientId(body.id, 'tsk');
    found.sector.todos.push({
      id: taskId,
      dayIndex,
      t: title,
      d: false,
      completedBy: null,
      completedAt: null,
      createdBy: actor,
      createdAt: nowIso(),
    });
    if (clientMutationId) store.mutationIndex[clientMutationId] = taskId;
    saveStore(store);
    return sendJson(res, 201, { ok: true, taskId, state: serializeState() });
  }

  // PATCH / DELETE /api/tasks/:id
  const taskMatch = pathname.match(/^\/api\/tasks\/([^/]+)$/);
  if (taskMatch && req.method === 'PATCH') {
    const found = findTask(decodeURIComponent(taskMatch[1]));
    if (!found) return sendJson(res, 404, { error: 'Task not found.' });
    const wasDone = found.task.d;
    if (body.title !== undefined) found.task.t = String(body.title).trim().slice(0, 100) || found.task.t;
    if (body.completed !== undefined) {
      const done = Boolean(body.completed);
      found.task.d = done;
      if (done && !wasDone) {
        found.task.completedBy = actor;
        found.task.completedAt = nowIso();
        logActivity({
          projectId: found.project.id,
          sectorKey: found.sector.k,
          actor,
          eventType: 'TASK_COMPLETED',
          summary: `${actor} completed "${found.task.t}" in ${found.sector.n}`,
        });
      } else if (!done) {
        found.task.completedBy = null;
        found.task.completedAt = null;
      }
    }
    saveStore(store);
    return sendJson(res, 200, { ok: true, state: serializeState() });
  }

  if (taskMatch && req.method === 'DELETE') {
    const found = findTask(decodeURIComponent(taskMatch[1]));
    if (!found) return sendJson(res, 200, { ok: true, state: serializeState() });
    found.sector.todos.splice(found.idx, 1);
    saveStore(store);
    return sendJson(res, 200, { ok: true, state: serializeState() });
  }

  // POST /api/sectors/:id/submit
  const submitMatch = pathname.match(/^\/api\/sectors\/([^/]+)\/submit$/);
  if (submitMatch && req.method === 'POST') {
    const found = findSector(decodeURIComponent(submitMatch[1]));
    if (!found) return sendJson(res, 404, { error: 'Sector not found.' });
    const { project, sector } = found;
    if (sector.sub) return sendJson(res, 200, { ok: true, duplicate: true, state: serializeState() });

    const subTime = body.simulatedAt && !Number.isNaN(Date.parse(body.simulatedAt))
      ? new Date(body.simulatedAt)
      : new Date();
    const due = dueDateForSector(project.start, sector.off, sector.len);
    const pts = calculateAward(subTime, due);
    sector.version = (sector.version || 0) + 1;
    sector.status = 2;
    sector.sub = subTime.toISOString();
    sector.submittedBy = actor;
    sector.acceptedAt = null;
    sector.pts = pts;
    sector.ok = {};
    sector.okTimes = {};
    sector.aw = null;
    sector.history = sector.history || [];
    sector.history.push({ version: sector.version, action: 'submitted', actor, points: pts, timestamp: sector.sub });

    logActivity({
      projectId: project.id,
      sectorKey: sector.k,
      actor,
      eventType: 'SECTOR_SUBMITTED',
      summary: `${actor} submitted ${sector.n} v${sector.version} (${pts > 0 ? '+' : ''}${pts} pending review)`,
    });
    saveStore(store);
    return sendJson(res, 200, { ok: true, points: pts, version: sector.version, state: serializeState() });
  }

  // POST /api/sectors/:id/approvals
  const approvalMatch = pathname.match(/^\/api\/sectors\/([^/]+)\/approvals$/);
  if (approvalMatch && req.method === 'POST') {
    const found = findSector(decodeURIComponent(approvalMatch[1]));
    if (!found) return sendJson(res, 404, { error: 'Sector not found.' });
    const { project, sector } = found;
    if (!sector.sub || !sector.version) {
      return sendJson(res, 400, { error: 'Sector must be submitted before it can be starred.' });
    }
    const approver = normalizeActor(body.approver || actor);
    if (sector.who.includes(approver)) {
      return sendJson(res, 403, { error: `${approver} is assigned to ${sector.n} and cannot star their own work.` });
    }
    sector.ok = sector.ok || {};
    sector.okTimes = sector.okTimes || {};
    sector.history = sector.history || [];
    const ts = nowIso();
    const alreadyStarred = Boolean(sector.ok[approver]);

    if (alreadyStarred) {
      delete sector.ok[approver];
      delete sector.okTimes[approver];
      sector.history.push({ version: sector.version, action: 'star_removed', actor: approver, timestamp: ts });
    } else {
      sector.ok[approver] = true;
      sector.okTimes[approver] = ts;
      sector.history.push({ version: sector.version, action: 'starred', actor: approver, timestamp: ts });
    }

    const approverCodes = Object.keys(sector.ok).filter((k) => sector.ok[k]);
    const rule = requiredApprovalRule(sector.k, sector.who);
    const meetsCount = approverCodes.length >= rule.requiredCount;
    const meetsMust = rule.mustInclude.every((reqCode) => approverCodes.includes(reqCode));
    const wasAccepted = Boolean(sector.aw);

    if (meetsCount && meetsMust) {
      const aw = {};
      for (const memberCode of sector.who) aw[memberCode] = sector.pts;
      sector.aw = aw;
      sector.acceptedAt = sector.acceptedAt || ts;
      if (!wasAccepted) {
        sector.history.push({ version: sector.version, action: 'accepted', actor: approver, points: sector.pts, timestamp: ts });
        logActivity({
          projectId: project.id,
          sectorKey: sector.k,
          actor: approver,
          eventType: 'GOAL_AWARDED',
          summary: `${approver} gave final ★ on ${sector.n} v${sector.version} — ${sector.who.join(' + ')} awarded ${sector.pts > 0 ? '+' : ''}${sector.pts} goals`,
          pointsDelta: sector.pts,
        });
      }
    } else {
      sector.aw = null;
      sector.acceptedAt = null;
      if (!alreadyStarred) {
        logActivity({
          projectId: project.id,
          sectorKey: sector.k,
          actor: approver,
          eventType: 'SECTOR_STARRED',
          summary: `${approver} starred ${sector.n} v${sector.version} (${approverCodes.length}/${rule.requiredCount})`,
        });
      }
    }
    saveStore(store);
    return sendJson(res, 200, { ok: true, accepted: Boolean(sector.aw), state: serializeState() });
  }

  // POST /api/sectors/:id/reject
  const rejectMatch = pathname.match(/^\/api\/sectors\/([^/]+)\/reject$/);
  if (rejectMatch && req.method === 'POST') {
    const found = findSector(decodeURIComponent(rejectMatch[1]));
    if (!found) return sendJson(res, 404, { error: 'Sector not found.' });
    const { project, sector } = found;
    const ts = nowIso();
    const note = String(body.note || '').trim().slice(0, 140);
    sector.history = sector.history || [];
    sector.history.push({ version: sector.version || 1, action: 'changes_requested', actor, note, timestamp: ts });
    sector.status = 1;
    sector.sub = null;
    sector.submittedBy = null;
    sector.acceptedAt = null;
    sector.pts = null;
    sector.ok = {};
    sector.okTimes = {};
    sector.aw = null;
    logActivity({
      projectId: project.id,
      sectorKey: sector.k,
      actor,
      eventType: 'SECTOR_REJECTED',
      summary: `${actor} requested changes on ${sector.n} v${sector.version || 1}${note ? `: "${note}"` : ''}`,
    });
    saveStore(store);
    return sendJson(res, 200, { ok: true, state: serializeState() });
  }

  // POST /api/sectors/:id/withdraw
  const withdrawMatch = pathname.match(/^\/api\/sectors\/([^/]+)\/withdraw$/);
  if (withdrawMatch && req.method === 'POST') {
    const found = findSector(decodeURIComponent(withdrawMatch[1]));
    if (!found) return sendJson(res, 404, { error: 'Sector not found.' });
    const { project, sector } = found;
    const ts = nowIso();
    sector.history = sector.history || [];
    sector.history.push({ version: sector.version || 1, action: 'withdrawn', actor, timestamp: ts });
    sector.sub = null;
    sector.submittedBy = null;
    sector.acceptedAt = null;
    sector.pts = null;
    sector.ok = {};
    sector.okTimes = {};
    sector.aw = null;
    logActivity({
      projectId: project.id,
      sectorKey: sector.k,
      actor,
      eventType: 'SECTOR_WITHDRAWN',
      summary: `${actor} withdrew ${sector.n} v${sector.version || 1} submission`,
    });
    saveStore(store);
    return sendJson(res, 200, { ok: true, state: serializeState() });
  }

  // POST /api/migrate
  if (pathname === '/api/migrate' && req.method === 'POST') {
    const legacy = body.legacyState;
    if (!legacy || !Array.isArray(legacy.projects)) {
      return sendJson(res, 400, { error: 'Invalid legacy state payload.' });
    }
    const existingKeys = new Set(store.projects.map((p) => `${p.title}::${p.start}`));
    let imported = 0;
    for (const lp of legacy.projects) {
      const title = String(lp.title || '').trim().slice(0, 80);
      const start = validateDateStr(lp.start) ? lp.start : nowIso().slice(0, 10);
      const days = Math.min(365, Math.max(4, parseInt(lp.days, 10) || 30));
      if (!title || existingKeys.has(`${title}::${start}`)) continue;

      const projectId = makeId('prj');
      const projectNo = store.nextProjectNumber++;
      const ts = nowIso();
      const sectors = (lp.sectors || []).map((ls) => {
        const ver = ls.sub ? 1 : 0;
        const todos = [];
        if (ls.todos && typeof ls.todos === 'object') {
          for (const [dayKey, list] of Object.entries(ls.todos)) {
            const dIdx = parseInt(dayKey, 10);
            if (!Number.isInteger(dIdx) || !Array.isArray(list)) continue;
            for (const item of list) {
              const tTitle = String(item.t || '').trim().slice(0, 100);
              if (!tTitle) continue;
              todos.push({
                id: makeId('tsk'),
                dayIndex: dIdx,
                t: tTitle,
                d: Boolean(item.d),
                completedBy: item.d ? actor : null,
                completedAt: item.d ? ts : null,
                createdBy: actor,
                createdAt: ts,
              });
            }
          }
        }
        const history = [];
        if (ls.sub) history.push({ version: 1, action: 'submitted', actor: (ls.who && ls.who[0]) || actor, points: ls.pts ?? null, timestamp: ls.sub });
        if (ls.aw) history.push({ version: 1, action: 'accepted', actor, points: ls.pts ?? null, timestamp: ls.sub || ts });
        return {
          id: makeId('sec'),
          projectId,
          k: ls.k,
          n: ls.n || ls.k,
          who: Array.isArray(ls.who) ? ls.who : ['D'],
          off: ls.off || 0,
          len: ls.len || 1,
          status: [0, 1, 2].includes(ls.status) ? ls.status : 0,
          version: ver,
          sub: ls.sub || null,
          submittedBy: ls.sub ? ((ls.who && ls.who[0]) || actor) : null,
          acceptedAt: ls.aw ? (ls.sub || ts) : null,
          pts: ls.pts ?? null,
          ok: ls.ok ? { ...ls.ok } : {},
          okTimes: {},
          aw: ls.aw ? { ...ls.aw } : null,
          history,
          todos,
        };
      });

      store.projects.push({
        id: projectId,
        no: projectNo,
        title,
        start,
        days,
        status: 'active',
        createdBy: actor,
        createdAt: ts,
        updatedAt: ts,
        sectors,
      });
      imported++;
    }
    if (imported > 0) {
      logActivity({
        actor,
        eventType: 'LEGACY_IMPORT',
        summary: `${actor} migrated ${imported} legacy project${imported === 1 ? '' : 's'} into shared store`,
      });
      saveStore(store);
    }
    return sendJson(res, 200, { ok: true, imported, state: serializeState() });
  }

  // GET /api/projects/:id/scripts
  const projScriptsMatch = pathname.match(/^\/api\/projects\/([^/]+)\/scripts$/);
  if (projScriptsMatch && req.method === 'GET') {
    const projectId = decodeURIComponent(projScriptsMatch[1]);
    const p = store.projects.find((x) => x.id === projectId);
    if (!p) return sendJson(res, 404, { error: 'Project not found.' });
    return sendJson(res, 200, { ok: true, projectId, ...getProjectScriptsBundle(projectId), serverTime: nowIso() });
  }

  // POST /api/projects/:id/scripts — Publish immutable draft
  if (projScriptsMatch && req.method === 'POST') {
    const projectId = decodeURIComponent(projScriptsMatch[1]);
    const p = store.projects.find((x) => x.id === projectId);
    if (!p) return sendJson(res, 404, { error: 'Project not found.' });
    const scriptSector = (p.sectors || []).find((s) => s.k === 'script');
    if (!scriptSector) return sendJson(res, 404, { error: 'Script sector not found.' });

    const content = String(body.content || '').replace(/\r\n/g, '\n');
    const changeNote = String(body.changeNote || '').trim().slice(0, 160);
    const sourceFilename = body.sourceFilename ? String(body.sourceFilename).trim().slice(0, 120) : null;
    const clientMutationId = body.clientMutationId ? String(body.clientMutationId).slice(0, 80) : null;

    if (!content.trim()) return sendJson(res, 400, { error: 'Script text cannot be empty.' });
    if (content.length > 150000) return sendJson(res, 400, { error: 'Script exceeds 150,000 character limit.' });

    if (clientMutationId && store.mutationIndex[clientMutationId]) {
      return sendJson(res, 200, {
        ok: true,
        draftId: store.mutationIndex[clientMutationId],
        duplicate: true,
        ...getProjectScriptsBundle(projectId),
        state: serializeState(),
      });
    }

    const existingDrafts = store.scriptDrafts.filter((d) => d.projectId === projectId);
    const nextVer = existingDrafts.reduce((m, d) => Math.max(m, d.version || 0), 0) + 1;
    const draftId = safeClientId(body.id, 'scr');
    const words = countWords(content);
    const ts = nowIso();

    store.scriptDrafts.push({
      id: draftId,
      projectId,
      sectorId: scriptSector.id,
      version: nextVer,
      content,
      sourceFilename,
      changeNote,
      wordCount: words,
      uploadedBy: actor,
      createdAt: ts,
    });
    delete store.scriptWip[projectId];
    if (clientMutationId) store.mutationIndex[clientMutationId] = draftId;

    logActivity({
      projectId,
      sectorKey: 'script',
      actor,
      eventType: 'SCRIPT_UPLOADED',
      summary: `${actor} published Script Draft ${nextVer} for Project ${p.no} (${words} words)${changeNote ? ` — "${changeNote}"` : ''}`,
    });
    saveStore(store);
    return sendJson(res, 201, {
      ok: true,
      draftId,
      version: nextVer,
      ...getProjectScriptsBundle(projectId),
      state: serializeState(),
    });
  }

  // PUT / DELETE /api/projects/:id/script-wip
  const wipMatch = pathname.match(/^\/api\/projects\/([^/]+)\/script-wip$/);
  if (wipMatch && (req.method === 'PUT' || req.method === 'POST')) {
    const projectId = decodeURIComponent(wipMatch[1]);
    const p = store.projects.find((x) => x.id === projectId);
    const scriptSector = p ? (p.sectors || []).find((s) => s.k === 'script') : null;
    if (!p || !scriptSector) return sendJson(res, 404, { error: 'Project or Script sector not found.' });

    const content = String(body.content ?? '').replace(/\r\n/g, '\n');
    const changeNote = String(body.changeNote || '').trim().slice(0, 160);
    const sourceFilename = body.sourceFilename ? String(body.sourceFilename).trim().slice(0, 120) : null;
    const baseVersion = Math.max(0, parseInt(body.baseVersion, 10) || 0);
    if (content.length > 150000) return sendJson(res, 400, { error: 'Working draft exceeds 150,000 character limit.' });

    const ts = nowIso();
    const wip = {
      projectId,
      sectorId: scriptSector.id,
      content,
      changeNote,
      sourceFilename,
      wordCount: countWords(content),
      baseVersion,
      updatedBy: actor,
      updatedAt: ts,
    };
    store.scriptWip[projectId] = wip;
    saveStore(store);
    return sendJson(res, 200, { ok: true, wip, serverTime: ts });
  }

  if (wipMatch && req.method === 'DELETE') {
    const projectId = decodeURIComponent(wipMatch[1]);
    delete store.scriptWip[projectId];
    saveStore(store);
    return sendJson(res, 200, { ok: true, wip: null, state: serializeState() });
  }

  // PUT / POST / DELETE /api/projects/:id/storyboard-highlight
  const hlMatch = pathname.match(/^\/api\/projects\/([^/]+)\/storyboard-highlight$/);
  if (hlMatch && (req.method === 'PUT' || req.method === 'POST')) {
    const projectId = decodeURIComponent(hlMatch[1]);
    const p = store.projects.find((x) => x.id === projectId);
    if (!p) return sendJson(res, 404, { error: 'Project not found.' });
    store.storyboardHighlights = store.storyboardHighlights || {};
    const clamp01 = (v, fallback) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fallback;
    };
    const startPct = clamp01(body.startPct, 0);
    const ts = nowIso();
    store.storyboardHighlights[projectId] = {
      projectId,
      draftId: body.draftId ? String(body.draftId).trim().slice(0, 80) : null,
      scrollRatio: clamp01(body.scrollRatio, 0),
      startPct,
      endPct: Math.max(startPct, clamp01(body.endPct, 0.25)),
      excerpt: String(body.excerpt || '').trim().slice(0, 140),
      active: Boolean(body.active),
      updatedBy: actor,
      updatedAt: ts,
    };
    saveStore(store);
    return sendJson(res, 200, { ok: true, ...getProjectScriptsBundle(projectId), serverTime: ts });
  }

  if (hlMatch && req.method === 'DELETE') {
    const projectId = decodeURIComponent(hlMatch[1]);
    if (store.storyboardHighlights) delete store.storyboardHighlights[projectId];
    saveStore(store);
    return sendJson(res, 200, { ok: true, ...getProjectScriptsBundle(projectId), serverTime: nowIso() });
  }

  // POST /api/scripts/:draftId/notes
  const draftNotesMatch = pathname.match(/^\/api\/scripts\/([^/]+)\/notes$/);
  if (draftNotesMatch && req.method === 'POST') {
    const draftId = decodeURIComponent(draftNotesMatch[1]);
    const draft = store.scriptDrafts.find((d) => d.id === draftId);
    if (!draft) return sendJson(res, 404, { error: 'Script draft not found.' });

    const noteBody = String(body.body || '').trim();
    const sceneRef = String(body.sceneRef || '').trim().slice(0, 40);
    const clientMutationId = body.clientMutationId ? String(body.clientMutationId).slice(0, 80) : null;
    if (!noteBody || noteBody.length > 500) {
      return sendJson(res, 400, { error: 'Review note must be between 1 and 500 characters.' });
    }
    if (clientMutationId && store.mutationIndex[clientMutationId]) {
      return sendJson(res, 200, {
        ok: true,
        noteId: store.mutationIndex[clientMutationId],
        duplicate: true,
        ...getProjectScriptsBundle(draft.projectId),
        state: serializeState(),
      });
    }

    const noteId = safeClientId(body.id, 'snt');
    store.scriptNotes.push({
      id: noteId,
      draftId,
      projectId: draft.projectId,
      author: actor,
      sceneRef,
      body: noteBody,
      resolved: false,
      resolvedBy: null,
      createdAt: nowIso(),
    });
    if (clientMutationId) store.mutationIndex[clientMutationId] = noteId;

    logActivity({
      projectId: draft.projectId,
      sectorKey: 'script',
      actor,
      eventType: 'SCRIPT_NOTE_ADDED',
      summary: `${actor} left a review note on Script Draft ${draft.version}${sceneRef ? ` (${sceneRef})` : ''}`,
    });
    saveStore(store);
    return sendJson(res, 201, {
      ok: true,
      noteId,
      ...getProjectScriptsBundle(draft.projectId),
      state: serializeState(),
    });
  }

  // PATCH / DELETE /api/script-notes/:noteId
  const noteMatch = pathname.match(/^\/api\/script-notes\/([^/]+)$/);
  if (noteMatch && req.method === 'PATCH') {
    const noteId = decodeURIComponent(noteMatch[1]);
    const note = store.scriptNotes.find((n) => n.id === noteId);
    if (!note) return sendJson(res, 404, { error: 'Review note not found.' });
    const resolved = body.resolved !== undefined ? Boolean(body.resolved) : !note.resolved;
    note.resolved = resolved;
    note.resolvedBy = resolved ? actor : null;
    saveStore(store);
    return sendJson(res, 200, { ok: true, ...getProjectScriptsBundle(note.projectId), state: serializeState() });
  }

  if (noteMatch && req.method === 'DELETE') {
    const noteId = decodeURIComponent(noteMatch[1]);
    const idx = store.scriptNotes.findIndex((n) => n.id === noteId);
    if (idx === -1) return sendJson(res, 200, { ok: true, state: serializeState() });
    const [removed] = store.scriptNotes.splice(idx, 1);
    saveStore(store);
    return sendJson(res, 200, { ok: true, ...getProjectScriptsBundle(removed.projectId), state: serializeState() });
  }

  return sendJson(res, 404, { error: 'Route not found.' });
}

function serveStatic(req, res, url) {
  let reqPath = decodeURIComponent(url.pathname);
  if (reqPath === '/') reqPath = '/index.html';

  // Block hidden files, server internals, and directory traversal
  const normalized = path.posix.normalize(reqPath);
  if (
    normalized.includes('..') ||
    normalized.startsWith('/.lab-data') ||
    normalized.startsWith('/.env') ||
    normalized.startsWith('/server.js') ||
    normalized.startsWith('/worker/') ||
    normalized.startsWith('/scripts/')
  ) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  const filePath = path.join(__dirname, normalized);
  if (!filePath.startsWith(__dirname) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    // Fallback to index.html for clean client navigation
    const fallback = path.join(__dirname, 'index.html');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(fallback).pipe(res);
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheHeader = ext === '.html' || ext === '.js' || ext === '.css' ? 'no-cache' : 'public, max-age=3600';
  res.writeHead(200, {
    'Content-Type': mime,
    'Cache-Control': cacheHeader,
    'X-Content-Type-Options': 'nosniff',
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
    } else {
      serveStatic(req, res, url);
    }
  } catch (err) {
    console.error('Server error:', err);
    sendJson(res, 500, { error: 'Internal server error.' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`The Lab dev server listening at http://${HOST}:${PORT}`);
});
