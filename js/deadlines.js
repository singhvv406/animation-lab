/**
 * Deadline Engine — Real-time countdowns and urgency classification.
 * Tiers:
 *   > 24h remaining  -> SAFE
 *   6–24h remaining  -> WARNING
 *   0–6h remaining   -> CRITICAL
 *   expired (< 0)    -> OVERDUE
 */

import { dateFromStartOffset, fmtShortDate } from './utils.js';
import { isSectorAccepted } from './scoring.js';

export function sectorStartDate(project, sector) {
  return dateFromStartOffset(project.start, sector.off);
}

export function sectorDueDate(project, sector) {
  return dateFromStartOffset(project.start, sector.off + sector.len);
}

export function formatDurationMs(absMs) {
  const totalMinutes = Math.max(0, Math.floor(absMs / 60000));
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  if (days >= 2) return `${days}d ${hours}h`;
  if (days === 1) return `1d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export function getDeadlineState(project, sector, nowDate = new Date()) {
  const start = sectorStartDate(project, sector);
  const due = sectorDueDate(project, sector);
  const dueDisplay = new Date(due.getTime() - 1);
  const totalSpanMs = Math.max(86400_000, due.getTime() - start.getTime());
  const remainingMs = due.getTime() - nowDate.getTime();
  const remainingHours = remainingMs / 36e5;
  const elapsedMs = Math.max(0, nowDate.getTime() - start.getTime());
  const timeProgressPct = Math.min(100, Math.max(0, Math.round((elapsedMs / totalSpanMs) * 100)));

  if (isSectorAccepted(sector)) {
    return {
      tier: 'DONE',
      label: 'ACCEPTED',
      countdownText: `Accepted ${sector.pts > 0 ? '+' : ''}${sector.pts} goals`,
      dueLabel: `Due ${fmtShortDate(dueDisplay)} midnight`,
      remainingMs,
      remainingHours,
      timeProgressPct: 100,
      dueDate: due,
    };
  }

  if (sector.sub) {
    return {
      tier: 'REVIEW',
      label: 'IN REVIEW',
      countdownText: `Submitted · awaiting stars`,
      dueLabel: `Due ${fmtShortDate(dueDisplay)} midnight`,
      remainingMs,
      remainingHours,
      timeProgressPct,
      dueDate: due,
    };
  }

  if (remainingMs < 0) {
    return {
      tier: 'OVERDUE',
      label: 'OVERDUE',
      countdownText: `Breached by ${formatDurationMs(Math.abs(remainingMs))}`,
      dueLabel: `Was due ${fmtShortDate(dueDisplay)} midnight`,
      remainingMs,
      remainingHours,
      timeProgressPct: 100,
      dueDate: due,
    };
  }

  if (remainingHours <= 6) {
    return {
      tier: 'CRITICAL',
      label: 'CRITICAL',
      countdownText: `${formatDurationMs(remainingMs)} remaining`,
      dueLabel: `Due ${fmtShortDate(dueDisplay)} midnight`,
      remainingMs,
      remainingHours,
      timeProgressPct,
      dueDate: due,
    };
  }

  if (remainingHours <= 24) {
    return {
      tier: 'WARNING',
      label: 'WARNING',
      countdownText: `${formatDurationMs(remainingMs)} remaining`,
      dueLabel: `Due ${fmtShortDate(dueDisplay)} midnight`,
      remainingMs,
      remainingHours,
      timeProgressPct,
      dueDate: due,
    };
  }

  return {
    tier: 'SAFE',
    label: 'SAFE',
    countdownText: `${formatDurationMs(remainingMs)} remaining`,
    dueLabel: `Due ${fmtShortDate(dueDisplay)} midnight`,
    remainingMs,
    remainingHours,
    timeProgressPct,
    dueDate: due,
  };
}

export function getNextProjectDeadline(project, nowDate = new Date()) {
  const openSectors = (project.sectors || [])
    .filter((s) => !isSectorAccepted(s))
    .map((s) => ({ sector: s, deadline: getDeadlineState(project, s, nowDate) }))
    .sort((a, b) => a.deadline.remainingMs - b.deadline.remainingMs);
  return openSectors[0] || null;
}

export function getDeadlineRadar(projects, nowDate = new Date()) {
  const items = [];
  for (const p of projects || []) {
    if (p.status === 'archived') continue;
    for (const s of p.sectors || []) {
      if (isSectorAccepted(s) || s.sub) continue;
      const deadline = getDeadlineState(p, s, nowDate);
      items.push({ project: p, sector: s, deadline });
    }
  }
  items.sort((a, b) => a.deadline.remainingMs - b.deadline.remainingMs);
  return items;
}
