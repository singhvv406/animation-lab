/**
 * The Lab — Central Frontend Configuration
 *
 * For GitHub Pages deployment:
 * Set DEFAULT_API_BASE_URL to your deployed Cloudflare Worker URL, e.g.:
 *   export const DEFAULT_API_BASE_URL = 'https://the-lab-api.singhvv406.workers.dev';
 *
 * Leave empty ('') when running locally on port 3000 or when the frontend and API share an origin.
 */

export const DEFAULT_API_BASE_URL = 'https://the-lab-api.singhvv406.workers.dev';

export const STORAGE_KEYS = {
  CACHE: 'thelab_cache_v2',
  QUEUE: 'thelab_queue_v2',
  ACTOR: 'thelab_actor_v2',
  API_URL_OVERRIDE: 'thelab_api_url_v2',
  DEV_MODE: 'thelab_dev_mode_v2',
  OPEN_DAYS: 'thelab_open_days_v2',
  SCRIPT_CACHE: 'thelab_scripts_cache_v1',
  SCRIPT_WIP: 'thelab_script_wip_v1',
  SCRIPT_VIEWED: 'thelab_script_viewed_v1',
  LEGACY: 'animlab_v1',
};

export const POLL_INTERVAL_MS = 45_000; // 45s shared refresh cadence (within 30-60s target)

export const SECTOR_META = {
  script: {
    key: 'script',
    name: 'Script',
    labTitle: 'Script Lab',
    glyph: '⌁',
    defaultWho: ['D'],
    weight: 0.2,
    accentVar: '--c0',
  },
  storyboard: {
    key: 'storyboard',
    name: 'Storyboard',
    labTitle: 'Storyboard Bay',
    glyph: '◫',
    defaultWho: ['D', 'V'],
    weight: 0.2,
    accentVar: '--c1',
  },
  scenes: {
    key: 'scenes',
    name: 'Scenes',
    labTitle: 'Scene Fabrication',
    glyph: '◈',
    defaultWho: ['V'],
    weight: 0.4,
    accentVar: '--g',
  },
  edit: {
    key: 'edit',
    name: 'Edit',
    labTitle: 'Post-Production',
    glyph: '▣',
    defaultWho: ['P'],
    weight: 0.2,
    accentVar: '--c1',
  },
};

export const SECTOR_ORDER = ['script', 'storyboard', 'scenes', 'edit'];

export const STATUS_LABELS = ['In progress', 'Mostly done', 'Final'];

function isLocalDevHost() {
  try {
    const h = window.location.hostname;
    return h === 'localhost' || h === '127.0.0.1' || h.endsWith('.run.app');
  } catch {
    return false;
  }
}

export function getApiBaseUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const paramApi = params.get('api');
    if (paramApi && /^https?:\/\//i.test(paramApi.trim())) {
      const clean = paramApi.trim().replace(/\/+$/, '');
      localStorage.setItem(STORAGE_KEYS.API_URL_OVERRIDE, clean);
      params.delete('api');
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
      return clean;
    }
    const override = localStorage.getItem(STORAGE_KEYS.API_URL_OVERRIDE);
    if (override && override.trim()) {
      return override.trim().replace(/\/+$/, '');
    }
  } catch {
    // ignore storage errors
  }
  if (isLocalDevHost()) {
    return '';
  }
  return DEFAULT_API_BASE_URL.replace(/\/+$/, '');
}

export function setApiBaseUrlOverride(url) {
  try {
    const clean = String(url || '').trim().replace(/\/+$/, '');
    if (!clean) {
      localStorage.removeItem(STORAGE_KEYS.API_URL_OVERRIDE);
    } else {
      localStorage.setItem(STORAGE_KEYS.API_URL_OVERRIDE, clean);
    }
  } catch {
    // ignore
  }
}
