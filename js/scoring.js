/**
 * Domain scoring, approval rules, GOAT leaderboard, and production streaks.
 * Note: Authoritative point awards are computed on the Cloudflare Worker / server.
 * These functions mirror the exact rules for instant previews, analytics, and offline mode.
 */

import { SECTOR_META, SECTOR_ORDER } from './config.js';
import { dateFromStartOffset } from './utils.js';

export function planDurations(days) {
  const weights = SECTOR_ORDER.map((k) => SECTOR_META[k].weight);
  const lengths = weights.map((w) => Math.max(1, Math.floor(days * w)));
  lengths[2] += days - lengths.reduce((sum, n) => sum + n, 0);
  return lengths;
}

export function calculateAwardPreview(submittedDate, dueDate) {
  const hoursDiff = (submittedDate.getTime() - dueDate.getTime()) / 36e5;
  if (hoursDiff <= -24) return 7;
  if (hoursDiff <= 0) return 5;
  if (hoursDiff <= 7) return 3;
  return -2;
}

export function projectPercent(project) {
  if (!project || !project.sectors?.length) return 0;
  const total = project.sectors.reduce((sum, s) => sum + (s.status || 0), 0);
  return Math.round((total / (project.sectors.length * 2)) * 100);
}

export function requiredApprovalRule(sectorKey, assignees) {
  const core = ['D', 'P', 'V'];
  const nonAssignees = core.filter((c) => !assignees.includes(c));
  if (sectorKey === 'storyboard' && assignees.includes('D') && assignees.includes('V') && !assignees.includes('P')) {
    return { requiredCount: 1, mustInclude: ['P'] };
  }
  return { requiredCount: Math.max(1, nonAssignees.length), mustInclude: [] };
}

export function eligibleApprovers(sector, members) {
  const activeMembers = (members || []).filter((m) => m.active);
  const nonAssignees = activeMembers
    .map((m) => m.code)
    .filter((code) => !sector.who.includes(code));

  const rule = requiredApprovalRule(sector.k, sector.who);
  // Put required core approvers first, then any additional 4th/5th members
  if (rule.mustInclude.length > 0) {
    const ordered = [...rule.mustInclude];
    for (const c of nonAssignees) {
      if (!ordered.includes(c)) ordered.push(c);
    }
    return { approvers: ordered, rule };
  }
  return { approvers: nonAssignees, rule };
}

export function isSectorAccepted(sector) {
  return Boolean(sector && sector.aw && Object.keys(sector.aw).length > 0);
}

export function getApprovalProgress(sector, members) {
  const { approvers, rule } = eligibleApprovers(sector, members);
  const starred = Object.keys(sector.ok || {}).filter((k) => sector.ok[k] && !sector.who.includes(k));
  return {
    approvers,
    starred,
    count: starred.length,
    required: rule.requiredCount,
    mustInclude: rule.mustInclude,
    satisfied: starred.length >= rule.requiredCount && rule.mustInclude.every((c) => starred.includes(c)),
  };
}

export function pendingReviewsForActor(projects, members, actorCode) {
  const myPending = [];
  const teamPending = [];
  for (const p of projects || []) {
    if (p.status === 'archived') continue;
    for (const s of p.sectors || []) {
      if (!s.sub || isSectorAccepted(s)) continue;
      const prog = getApprovalProgress(s, members);
      const item = { project: p, sector: s, progress: prog };
      const isEligible = actorCode && actorCode !== 'VIEWER' && !s.who.includes(actorCode);
      const alreadyStarred = Boolean(s.ok && s.ok[actorCode]);
      if (isEligible && !alreadyStarred) {
        myPending.push(item);
      } else {
        teamPending.push(item);
      }
    }
  }
  return { myPending, teamPending };
}

export function computeLeaderboard(projects, members, range = 'all', nowMs = Date.now()) {
  const cutoffMs =
    range === 'week'
      ? nowMs - 7 * 86400 * 1000
      : range === 'month'
        ? nowMs - 30 * 86400 * 1000
        : 0;

  const weekCutoff = nowMs - 7 * 86400 * 1000;
  const rows = new Map();

  for (const m of members || []) {
    rows.set(m.code, {
      code: m.code,
      displayName: m.displayName || m.code,
      roleLabel: m.roleLabel || 'collaborator',
      active: m.active,
      goals: 0,
      weekGoals: 0,
      earlyCount: 0,
      onTimeCount: 0,
      lateCount: 0,
      acceptedSectors: 0,
      tasksCompleted: 0,
      starsGiven: 0,
      deliveries: [],
    });
  }

  const ensureRow = (code) => {
    if (!rows.has(code)) {
      rows.set(code, {
        code,
        displayName: code,
        roleLabel: 'collaborator',
        active: true,
        goals: 0,
        weekGoals: 0,
        earlyCount: 0,
        onTimeCount: 0,
        lateCount: 0,
        acceptedSectors: 0,
        tasksCompleted: 0,
        starsGiven: 0,
        deliveries: [],
      });
    }
    return rows.get(code);
  };

  for (const p of projects || []) {
    for (const s of p.sectors || []) {
      // Count completed tasks per actor
      for (const t of s.todos || []) {
        if (t.d && t.completedBy) {
          const ts = t.completedAt ? Date.parse(t.completedAt) : nowMs;
          if (!cutoffMs || ts >= cutoffMs) {
            ensureRow(t.completedBy).tasksCompleted++;
          }
        }
      }

      // Count stars given
      for (const [approverCode, val] of Object.entries(s.ok || {})) {
        if (!val) continue;
        const ts = s.okTimes?.[approverCode] ? Date.parse(s.okTimes[approverCode]) : (s.acceptedAt ? Date.parse(s.acceptedAt) : nowMs);
        if (!cutoffMs || ts >= cutoffMs) {
          ensureRow(approverCode).starsGiven++;
        }
      }

      if (s.aw) {
        const awardTs = s.acceptedAt ? Date.parse(s.acceptedAt) : (s.sub ? Date.parse(s.sub) : nowMs);
        const due = dateFromStartOffset(p.start, s.off + s.len);
        const subTs = s.sub ? Date.parse(s.sub) : awardTs;
        const onTime = subTs <= due.getTime();
        const early = (subTs - due.getTime()) / 36e5 <= -24;

        for (const [memberCode, pts] of Object.entries(s.aw)) {
          const row = ensureRow(memberCode);
          if (awardTs >= weekCutoff) {
            row.weekGoals += Number(pts) || 0;
          }
          if (!cutoffMs || awardTs >= cutoffMs) {
            row.goals += Number(pts) || 0;
            row.acceptedSectors++;
            if (early) row.earlyCount++;
            else if (onTime) row.onTimeCount++;
            else row.lateCount++;
            row.deliveries.push({ ts: awardTs, onTime, early, pts });
          }
        }
      }
    }
  }

  // Compute current consecutive on-time/early delivery streak for each member
  const list = [...rows.values()].map((r) => {
    const sorted = [...r.deliveries].sort((a, b) => b.ts - a.ts);
    let streak = 0;
    for (const d of sorted) {
      if (d.onTime) streak++;
      else break;
    }
    return { ...r, streak };
  });

  list.sort((a, b) => b.goals - a.goals || b.earlyCount - a.earlyCount || a.code.localeCompare(b.code));
  const maxGoals = list.length ? Math.max(...list.map((r) => r.goals)) : 0;

  return list.map((r) => ({
    ...r,
    isGoat: maxGoals > 0 && r.goals === maxGoals,
  }));
}
