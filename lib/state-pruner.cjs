// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

const JOBS_TERMINAL_PER_ROLE = 100;
const JOBS_OLD_KEEP_PER_ROLE = 30;
const JOBS_OLD_MAX_AGE_MS = 30 * 86400000;
const WEATHER_MAX_AGE_MS = 7 * 86400000;
const WEATHER_MAX_KEYS = 50;
const PROFILE_BACKUPS_LIMIT = 10;
const SCHEDULE_TERMINAL_LIMIT = 100;
const USER_POST_WINDOW_MS = 48 * 3600000;

const recordTime = item => {
  if (!item || typeof item !== 'object') return 0;
  for (const field of ['updatedAt', 'lastFinishedAt', 'completedAt', 'fetchedAt', 'at', 'createdAt']) {
    const raw = item[field];
    if (raw === undefined || raw === null || raw === '') continue;
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return 0;
};

const isActiveStatus = status => status === 'running' || status === 'pending';

function collectLiveMoments(state) {
  const commentIds = new Set();
  const postById = new Map();
  for (const post of state?.moments || []) {
    if (!post || typeof post.id !== 'string') continue;
    postById.set(post.id, post);
    for (const c of post.comments || []) {
      if (c && typeof c.id === 'string') commentIds.add(c.id);
    }
  }
  return {commentIds, postById};
}

function jobsToDrop(engine, pendingPromiseIds, now) {
  const drop = new Set();
  if (!Array.isArray(engine?.jobs)) return drop;
  const terminalByRole = new Map();
  const oldCutoff = now - JOBS_OLD_MAX_AGE_MS;
  for (const job of engine.jobs) {
    if (!job || isActiveStatus(job.status)) continue;
    const linkedPending = Array.isArray(job.promiseIds) && job.promiseIds.some(id => pendingPromiseIds.has(job.roleId + '\0' + id));
    if (linkedPending) continue;
    const roleKey = typeof job.roleId === 'string' ? job.roleId : '';
    let list = terminalByRole.get(roleKey);
    if (!list) terminalByRole.set(roleKey, list = []);
    list.push(job);
  }
  for (const list of terminalByRole.values()) {
    list.sort((a, b) => recordTime(b) - recordTime(a));
    for (let i = 0; i < list.length; i++) {
      const job = list[i];
      const at = recordTime(job);
      if (i >= JOBS_TERMINAL_PER_ROLE || (i >= JOBS_OLD_KEEP_PER_ROLE && at > 0 && at < oldCutoff)) {
        drop.add(job);
      }
    }
  }
  return drop;
}

function pendingPromiseSet(schedule, activeRoles) {
  const pending = new Set();
  for (const [roleId, list] of Object.entries(schedule?.promises || {})) {
    if (!activeRoles.has(roleId) || !Array.isArray(list)) continue;
    for (const item of list) {
      if (item?.status === 'pending' && typeof item.id === 'string') {
        pending.add(roleId + '\0' + item.id);
      }
    }
  }
  return pending;
}

function pruneArrayMapByRole(container, activeRoles, {keep, limit, counts, key}) {
  if (!container || typeof container !== 'object' || Array.isArray(container)) return 0;
  let removed = 0;
  for (const roleId of Object.keys(container)) {
    if (!activeRoles.has(roleId)) {
      const len = Array.isArray(container[roleId]) ? container[roleId].length : 0;
      delete container[roleId];
      removed += Math.max(1, len);
      continue;
    }
    const list = container[roleId];
    if (!Array.isArray(list)) continue;
    const protectedItems = [];
    const terminalItems = [];
    for (const item of list) {
      if (keep(item)) protectedItems.push(item);
      else terminalItems.push(item);
    }
    if (terminalItems.length > limit) {
      terminalItems.sort((a, b) => recordTime(b) - recordTime(a));
      const kept = new Set([...protectedItems, ...terminalItems.slice(0, limit)]);
      const next = list.filter(item => kept.has(item));
      removed += list.length - next.length;
      container[roleId] = next;
    }
  }
  if (removed) counts[key] = removed;
  return removed;
}

// Conservative metadata pruning:
// - Never delete persistent friend album photos (actions.roleMedia) for active roles.
// - Never delete active-role lifeMoments.records (used for opportunity dedup & mediaId->photoId links).
// - Only delete lifeMoments.comments for deleted roles or comments removed from state.moments.
// - Only delete lifeMoments.userPosts for deleted roles, deleted posts, or posts older than 48h.
function pruneAppMetadata(state, now = Date.now()) {
  const counts = {};
  if (!state || typeof state !== 'object') return {changed: false, counts};
  const engine = state.engine;
  if (!engine || typeof engine !== 'object') return {changed: false, counts};
  const data = engine.data;
  if (!data || typeof data !== 'object') return {changed: false, counts};
  const activeRoles = new Set((state.roles || []).filter(r => r && !r.deleted && typeof r.id === 'string').map(r => r.id));
  const {commentIds, postById} = collectLiveMoments(state);
  let totalRemoved = 0;

  // 1. lifeMoments: only prune deleted roles, orphaned comments, and expired/deleted userPosts
  const life = data.lifeMoments;
  if (life && typeof life === 'object') {
    if (life.records && typeof life.records === 'object' && !Array.isArray(life.records)) {
      let recRemoved = 0;
      for (const roleId of Object.keys(life.records)) {
        if (!activeRoles.has(roleId)) {
          const size = life.records[roleId] && typeof life.records[roleId] === 'object' ? Object.keys(life.records[roleId]).length : 0;
          delete life.records[roleId];
          recRemoved += Math.max(1, size);
        }
      }
      if (recRemoved) { counts.lifeRecords = recRemoved; totalRemoved += recRemoved; }
    }
    if (life.comments && typeof life.comments === 'object' && !Array.isArray(life.comments)) {
      let comRemoved = 0;
      for (const roleId of Object.keys(life.comments)) {
        if (!activeRoles.has(roleId)) {
          const size = life.comments[roleId] && typeof life.comments[roleId] === 'object' ? Object.keys(life.comments[roleId]).length : 0;
          delete life.comments[roleId];
          comRemoved += Math.max(1, size);
          continue;
        }
        const bucket = life.comments[roleId];
        if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) continue;
        for (const [cid, row] of Object.entries(bucket)) {
          if (isActiveStatus(row?.status)) continue;
          if (!commentIds.has(cid)) { delete bucket[cid]; comRemoved++; }
        }
      }
      if (comRemoved) { counts.lifeComments = comRemoved; totalRemoved += comRemoved; }
    }
    if (life.userPosts && typeof life.userPosts === 'object' && !Array.isArray(life.userPosts)) {
      let postRemoved = 0;
      for (const roleId of Object.keys(life.userPosts)) {
        if (!activeRoles.has(roleId)) {
          const size = life.userPosts[roleId] && typeof life.userPosts[roleId] === 'object' ? Object.keys(life.userPosts[roleId]).length : 0;
          delete life.userPosts[roleId];
          postRemoved += Math.max(1, size);
          continue;
        }
        const bucket = life.userPosts[roleId];
        if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) continue;
        for (const [pid, row] of Object.entries(bucket)) {
          if (isActiveStatus(row?.status)) continue;
          const post = postById.get(pid);
          if (!post || now - (Number(post.createdAt) || 0) > USER_POST_WINDOW_MS) {
            delete bucket[pid];
            postRemoved++;
          }
        }
      }
      if (postRemoved) { counts.lifeUserPosts = postRemoved; totalRemoved += postRemoved; }
    }
  }

  // 2. actions.roleMedia: drop only entries belonging to deleted roles (keep all active-role album photos)
  const actions = data.actions;
  if (actions && Array.isArray(actions.roleMedia)) {
    const nextMedia = actions.roleMedia.filter(item => item && activeRoles.has(item.roleId));
    const removed = actions.roleMedia.length - nextMedia.length;
    if (removed > 0) {
      actions.roleMedia = nextMedia;
      counts.roleMedia = removed;
      totalRemoved += removed;
    }
  }

  // 3. schedule (weatherCache, profileMeta.backups, promises, userEvents)
  const schedule = data.schedule;
  const pendingPromiseIds = pendingPromiseSet(schedule, activeRoles);
  if (schedule && typeof schedule === 'object') {
    if (schedule.weatherCache && typeof schedule.weatherCache === 'object' && !Array.isArray(schedule.weatherCache)) {
      const entries = Object.entries(schedule.weatherCache);
      const cutoff = now - WEATHER_MAX_AGE_MS;
      const fresh = [];
      let weatherRemoved = 0;
      for (const [k, v] of entries) {
        const at = recordTime(v);
        if (at > 0 && at < cutoff) {
          delete schedule.weatherCache[k];
          weatherRemoved++;
        } else {
          fresh.push([k, v, at]);
        }
      }
      if (fresh.length > WEATHER_MAX_KEYS) {
        fresh.sort((a, b) => b[2] - a[2]);
        for (const [k] of fresh.slice(WEATHER_MAX_KEYS)) {
          delete schedule.weatherCache[k];
          weatherRemoved++;
        }
      }
      if (weatherRemoved > 0) {
        counts.weatherCache = weatherRemoved;
        totalRemoved += weatherRemoved;
      }
    }
    if (schedule.profileMeta && typeof schedule.profileMeta === 'object') {
      let backupRemoved = 0;
      for (const meta of Object.values(schedule.profileMeta)) {
        if (Array.isArray(meta?.backups) && meta.backups.length > PROFILE_BACKUPS_LIMIT) {
          backupRemoved += meta.backups.length - PROFILE_BACKUPS_LIMIT;
          meta.backups = meta.backups.slice(-PROFILE_BACKUPS_LIMIT);
        }
      }
      if (backupRemoved > 0) {
        counts.profileBackups = backupRemoved;
        totalRemoved += backupRemoved;
      }
    }
    totalRemoved += pruneArrayMapByRole(schedule.promises, activeRoles, {
      keep: item => item?.status === 'pending',
      limit: SCHEDULE_TERMINAL_LIMIT,
      counts,
      key: 'promises'
    });
    totalRemoved += pruneArrayMapByRole(schedule.userEvents, activeRoles, {
      keep: item => item?.status === 'pending',
      limit: SCHEDULE_TERMINAL_LIMIT,
      counts,
      key: 'userEvents'
    });
  }

  // 4. Terminal engine.jobs
  if (Array.isArray(engine.jobs)) {
    const drop = jobsToDrop(engine, pendingPromiseIds, now);
    if (drop.size > 0) {
      engine.jobs = engine.jobs.filter(job => !drop.has(job));
      counts.jobs = drop.size;
      totalRemoved += drop.size;
    }
  }

  return {changed: totalRemoved > 0, counts};
}

function needsMetadataPrune(state, now = Date.now()) {
  if (!state || typeof state !== 'object') return false;
  const engine = state.engine;
  const data = engine?.data;
  if (!data || typeof data !== 'object') return false;
  const activeRoles = new Set((state.roles || []).filter(r => r && !r.deleted && typeof r.id === 'string').map(r => r.id));
  const {commentIds, postById} = collectLiveMoments(state);

  const life = data.lifeMoments;
  if (life) {
    if (life.records && typeof life.records === 'object' && Object.keys(life.records).some(id => !activeRoles.has(id))) return true;
    if (life.comments && typeof life.comments === 'object') {
      for (const [roleId, bucket] of Object.entries(life.comments)) {
        if (!activeRoles.has(roleId)) return true;
        if (bucket && typeof bucket === 'object' && Object.entries(bucket).some(([cid, row]) => !isActiveStatus(row?.status) && !commentIds.has(cid))) return true;
      }
    }
    if (life.userPosts && typeof life.userPosts === 'object') {
      for (const [roleId, bucket] of Object.entries(life.userPosts)) {
        if (!activeRoles.has(roleId)) return true;
        if (bucket && typeof bucket === 'object') {
          for (const [pid, row] of Object.entries(bucket)) {
            if (isActiveStatus(row?.status)) continue;
            const post = postById.get(pid);
            if (!post || now - (Number(post.createdAt) || 0) > USER_POST_WINDOW_MS) return true;
          }
        }
      }
    }
  }
  if (Array.isArray(data.actions?.roleMedia) && data.actions.roleMedia.some(item => !item || !activeRoles.has(item.roleId))) return true;
  const schedule = data.schedule;
  const pendingPromiseIds = pendingPromiseSet(schedule, activeRoles);
  if (schedule) {
    const wc = schedule.weatherCache;
    if (wc && typeof wc === 'object') {
      const entries = Object.entries(wc);
      const cutoff = now - WEATHER_MAX_AGE_MS;
      if (entries.length > WEATHER_MAX_KEYS || entries.some(([, v]) => { const at = recordTime(v); return at > 0 && at < cutoff; })) return true;
    }
    for (const meta of Object.values(schedule.profileMeta || {})) {
      if (Array.isArray(meta?.backups) && meta.backups.length > PROFILE_BACKUPS_LIMIT) return true;
    }
    for (const field of ['promises', 'userEvents']) {
      for (const [roleId, list] of Object.entries(schedule[field] || {})) {
        if (!activeRoles.has(roleId)) return true;
        if (Array.isArray(list)) {
          let terminal = 0;
          for (const item of list) if (item?.status !== 'pending') terminal++;
          if (terminal > SCHEDULE_TERMINAL_LIMIT) return true;
        }
      }
    }
  }
  if (jobsToDrop(engine, pendingPromiseIds, now).size > 0) return true;
  return false;
}

module.exports = {
  pruneAppMetadata,
  needsMetadataPrune,
  LIMITS: {
    JOBS_TERMINAL_PER_ROLE,
    JOBS_OLD_KEEP_PER_ROLE,
    JOBS_OLD_MAX_AGE_MS,
    WEATHER_MAX_AGE_MS,
    WEATHER_MAX_KEYS,
    PROFILE_BACKUPS_LIMIT,
    SCHEDULE_TERMINAL_LIMIT,
    USER_POST_WINDOW_MS
  }
};
