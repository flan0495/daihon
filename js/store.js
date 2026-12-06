// この端末の中（localStorage）に置くもの：設定と鍵、ファイルの写し、保存前の直し、確認した行。

const P = 'daihon.';
const CACHE_MAX = 400;

function get(key, fallback = null) {
  try {
    const v = localStorage.getItem(P + key);
    return v === null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}

function set(key, value) {
  try {
    localStorage.setItem(P + key, JSON.stringify(value));
    return true;
  } catch {
    // 容量がいっぱい：ファイルの写しを捨ててもう一度
    clearBlobCache();
    try {
      localStorage.setItem(P + key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }
}

function del(key) {
  localStorage.removeItem(P + key);
}

export const DEFAULTS = { token: '', repo: '', branch: '', folder: 'scripts', guide: 'voice/guide.md', edits: 'voice/edits' };

export function loadSettings() {
  return { ...DEFAULTS, ...get('settings', {}) };
}

export function saveSettings(s) {
  return set('settings', s);
}

export function forgetToken() {
  const s = loadSettings();
  s.token = '';
  saveSettings(s);
}

// ---------------------------------------------------------------- ファイルの写し（sha が同じなら中身も同じ）
export const blobCache = {
  get(sha) {
    try {
      return localStorage.getItem(P + 'blob.' + sha);
    } catch {
      return null;
    }
  },
  set(sha, text) {
    if (text.length > 400000) return;
    const index = get('blobs', []);
    const next = [...index.filter((s) => s !== sha), sha];
    while (next.length > CACHE_MAX) {
      const old = next.shift();
      localStorage.removeItem(P + 'blob.' + old);
    }
    try {
      localStorage.setItem(P + 'blob.' + sha, text);
      set('blobs', next);
    } catch {
      clearBlobCache();
    }
  },
};

export function clearBlobCache() {
  const index = get('blobs', []);
  for (const sha of index) localStorage.removeItem(P + 'blob.' + sha);
  del('blobs');
}

// ---------------------------------------------------------------- 保存前の直し（下書き）
function draftKey(repo, branch, id) {
  return `draft.${repo}@${branch}:${id}`;
}

export function loadDraft(repo, branch, id) {
  return get(draftKey(repo, branch, id));
}

export function saveDraft(repo, branch, id, draft) {
  return set(draftKey(repo, branch, id), draft);
}

export function clearDraft(repo, branch, id) {
  del(draftKey(repo, branch, id));
}

export function draftIds(repo, branch) {
  const prefix = P + `draft.${repo}@${branch}:`;
  const out = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(prefix)) out.push(k.slice(prefix.length));
  }
  return out;
}

// ---------------------------------------------------------------- 確認した行（AI が変えた行に印を付けるため）
export function loadSeen(repo, id) {
  return get(`seen.${repo}:${id}`);
}

export function saveSeen(repo, id, map) {
  return set(`seen.${repo}:${id}`, map);
}

export function loadKnownBranches(repo) {
  return get(`branches.${repo}`);
}

export function saveKnownBranches(repo, names) {
  return set(`branches.${repo}`, names);
}
