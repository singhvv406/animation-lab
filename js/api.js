/**
 * REST API Client — talks to local Node.js dev mirror (same-origin) or deployed Cloudflare Worker URL.
 */

import { getApiBaseUrl } from './config.js';

export class ApiError extends Error {
  constructor(message, status = 0, isNetwork = false) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.isNetwork = isNetwork;
  }
}

async function request(method, path, { body, actor, timeoutMs = 12000 } = {}) {
  const base = getApiBaseUrl();
  const url = `${base}${path}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers = { Accept: 'application/json' };
  if (actor) headers['X-Lab-Actor'] = actor;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = {};
    }
    if (!res.ok) {
      throw new ApiError(data.error || `Request failed (${res.status})`, res.status, false);
    }
    return data;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(
      err?.name === 'AbortError' ? 'Request timed out' : 'Network unreachable',
      0,
      true
    );
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  health: () => request('GET', '/api/health'),
  getState: () => request('GET', '/api/state'),
  addMember: (payload, actor) => request('POST', '/api/members', { body: { ...payload, actor }, actor }),
  updateMember: (code, payload, actor) =>
    request('PATCH', `/api/members/${encodeURIComponent(code)}`, { body: { ...payload, actor }, actor }),
  createProject: (payload, actor) => request('POST', '/api/projects', { body: { ...payload, actor }, actor }),
  updateProject: (id, payload, actor) =>
    request('PATCH', `/api/projects/${encodeURIComponent(id)}`, { body: { ...payload, actor }, actor }),
  deleteProject: (id, actor) =>
    request('DELETE', `/api/projects/${encodeURIComponent(id)}?actor=${encodeURIComponent(actor || 'D')}`, { actor }),
  setSectorStatus: (sectorId, status, actor) =>
    request('PATCH', `/api/sectors/${encodeURIComponent(sectorId)}/status`, { body: { status, actor }, actor }),
  setSectorAssignees: (sectorId, who, actor) =>
    request('PATCH', `/api/sectors/${encodeURIComponent(sectorId)}/assignees`, { body: { who, actor }, actor }),
  addTask: (sectorId, payload, actor) =>
    request('POST', `/api/sectors/${encodeURIComponent(sectorId)}/tasks`, { body: { ...payload, actor }, actor }),
  updateTask: (taskId, payload, actor) =>
    request('PATCH', `/api/tasks/${encodeURIComponent(taskId)}`, { body: { ...payload, actor }, actor }),
  deleteTask: (taskId, actor) =>
    request('DELETE', `/api/tasks/${encodeURIComponent(taskId)}?actor=${encodeURIComponent(actor || 'D')}`, { actor }),
  submitSector: (sectorId, payload, actor) =>
    request('POST', `/api/sectors/${encodeURIComponent(sectorId)}/submit`, { body: { ...payload, actor }, actor }),
  toggleApproval: (sectorId, approver, actor) =>
    request('POST', `/api/sectors/${encodeURIComponent(sectorId)}/approvals`, { body: { approver, actor }, actor }),
  rejectSector: (sectorId, note, actor) =>
    request('POST', `/api/sectors/${encodeURIComponent(sectorId)}/reject`, { body: { note, actor }, actor }),
  withdrawSector: (sectorId, actor) =>
    request('POST', `/api/sectors/${encodeURIComponent(sectorId)}/withdraw`, { body: { actor }, actor }),
  migrateLegacy: (legacyState, actor) =>
    request('POST', '/api/migrate', { body: { legacyState, actor }, actor }),
};
