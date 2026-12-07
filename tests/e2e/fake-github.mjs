// テスト用の、メモリの中だけの GitHub（アプリが使う REST API の部分だけ）。
import { createHash } from 'node:crypto';

const sha1 = (s) => createHash('sha1').update(s).digest('hex');
export const blobSha = (text) => {
  const body = Buffer.from(text, 'utf8');
  return sha1(Buffer.concat([Buffer.from(`blob ${body.length}\0`), body]));
};

export class FakeGitHub {
  constructor({ owner = 'me', repo = 'videos', branch = 'main', files = {}, isPrivate = true } = {}) {
    this.isPrivate = isPrivate;
    this.owner = owner;
    this.repo = repo;
    this.defaultBranch = branch;
    this.blobs = new Map();
    this.trees = new Map(); // sha → Map(path → blobSha)
    this.commits = new Map(); // sha → {tree, parents, message}
    this.refs = new Map();
    this.log = [];
    this.failNextPatch = 0; // 保存の途中で、ほかの保存が先に入ったことにする回数
    this.beforePatch = null; // 保存の途中で、ほかの保存を割り込ませる
    this.hide = null; // (path) => true のファイルを、まとめての一覧から外す（ファイルが多すぎて一覧が途中までのとき）
    const tree = this.putTree(this.toMap(files));
    this.refs.set(branch, this.putCommit({ tree, parents: [], message: 'はじめ' }));
  }

  toMap(files) {
    const m = new Map();
    for (const [p, text] of Object.entries(files)) m.set(p, this.putBlob(text));
    return m;
  }

  putBlob(text) {
    const s = blobSha(text);
    this.blobs.set(s, text);
    return s;
  }

  putTree(map) {
    const s = sha1('tree' + JSON.stringify([...map].sort()));
    this.trees.set(s, new Map(map));
    return s;
  }

  putCommit(c) {
    const s = sha1('commit' + JSON.stringify(c) + Math.random());
    this.commits.set(s, c);
    return s;
  }

  /** いまの枝のファイル（path → 中身）。 */
  files(branch = this.defaultBranch) {
    const c = this.commits.get(this.refs.get(branch));
    const out = {};
    for (const [p, s] of this.trees.get(c.tree)) out[p] = this.blobs.get(s);
    return out;
  }

  read(path, branch = this.defaultBranch) {
    const f = this.files(branch);
    return path in f ? f[path] : null;
  }

  /** AI や別の端末が push したことにする。 */
  push(changes, message = '別の所からの変更', branch = this.defaultBranch) {
    const parent = this.refs.get(branch);
    const map = new Map(this.trees.get(this.commits.get(parent).tree));
    for (const [p, text] of Object.entries(changes)) {
      if (text === null) map.delete(p);
      else map.set(p, this.putBlob(text));
    }
    this.refs.set(branch, this.putCommit({ tree: this.putTree(map), parents: [parent], message }));
  }

  addBranch(name, from = this.defaultBranch) {
    this.refs.set(name, this.refs.get(from));
  }

  messages(branch = this.defaultBranch) {
    const out = [];
    let s = this.refs.get(branch);
    while (s) {
      const c = this.commits.get(s);
      out.push(c.message);
      s = c.parents[0];
    }
    return out;
  }

  /** Playwright の route から呼ぶ。{status, body} を返す。 */
  handle(method, url, body, headers) {
    const u = new URL(url);
    const path = decodeURIComponent(u.pathname);
    this.log.push(`${method} ${path}${u.search}`);
    if (headers.authorization !== 'Bearer test-token') return { status: 401, body: { message: 'Bad credentials' } };
    const base = `/repos/${this.owner}/${this.repo}`;
    if (!path.toLowerCase().startsWith(base.toLowerCase())) return { status: 404, body: { message: 'Not Found' } }; // 本物と同じく、大文字・小文字は区別しない
    const rest = path.slice(base.length);
    let m;
    if (method === 'GET' && rest === '') return { status: 200, body: { full_name: `${this.owner}/${this.repo}`, default_branch: this.defaultBranch, private: this.isPrivate } };
    if (method === 'GET' && rest === '/branches') {
      const page = +(u.searchParams.get('page') || 1);
      return { status: 200, body: page === 1 ? [...this.refs.keys()].map((name) => ({ name })) : [] };
    }
    if (method === 'GET' && (m = rest.match(/^\/git\/ref\/heads\/(.+)$/))) {
      const s = this.refs.get(m[1]);
      return s ? { status: 200, body: { ref: `refs/heads/${m[1]}`, object: { sha: s, type: 'commit' } } } : { status: 404, body: { message: 'Not Found' } };
    }
    if (method === 'GET' && (m = rest.match(/^\/git\/trees\/([0-9a-f]+)$/))) {
      const c = this.commits.get(m[1]);
      const t = this.trees.get(c ? c.tree : m[1]);
      if (!t) return { status: 404, body: { message: 'Not Found' } };
      const shown = [...t].filter(([p]) => !(this.hide && this.hide(p)));
      const entries = shown.map(([p, s]) => ({ path: p, mode: '100644', type: 'blob', sha: s }));
      const dirs = new Set(shown.flatMap(([p]) => p.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))));
      for (const d of dirs) entries.push({ path: d, mode: '040000', type: 'tree', sha: sha1(d) });
      return { status: 200, body: { sha: m[1], tree: entries, truncated: shown.length < t.size } };
    }
    if (method === 'GET' && (m = rest.match(/^\/contents\/(.+)$/))) {
      // 1つのファイル、または1つのフォルダの中身（ref は commit の sha か枝の名前）
      const ref = u.searchParams.get('ref') || this.defaultBranch;
      const c = this.commits.get(ref) || this.commits.get(this.refs.get(ref));
      if (!c) return { status: 404, body: { message: 'No commit found for the ref' } };
      const t = this.trees.get(c.tree);
      const p = m[1].replace(/\/+$/, '');
      if (t.has(p)) return { status: 200, body: { type: 'file', path: p, sha: t.get(p) } };
      const kids = new Map();
      for (const [q, s] of t) {
        if (!q.startsWith(p + '/')) continue;
        const name = q.slice(p.length + 1).split('/')[0];
        const full = `${p}/${name}`;
        kids.set(full, full === q ? { type: 'file', path: q, sha: s } : { type: 'dir', path: full, sha: sha1(full) });
      }
      return kids.size ? { status: 200, body: [...kids.values()] } : { status: 404, body: { message: 'Not Found' } };
    }
    if (method === 'GET' && (m = rest.match(/^\/git\/blobs\/([0-9a-f]+)$/))) {
      const text = this.blobs.get(m[1]);
      if (text === undefined) return { status: 404, body: { message: 'Not Found' } };
      const b64 = Buffer.from(text, 'utf8').toString('base64').replace(/(.{60})/g, '$1\n');
      return { status: 200, body: { sha: m[1], encoding: 'base64', content: b64 } };
    }
    if (method === 'GET' && (m = rest.match(/^\/git\/commits\/([0-9a-f]+)$/))) {
      const c = this.commits.get(m[1]);
      return c ? { status: 200, body: { sha: m[1], tree: { sha: c.tree }, parents: c.parents.map((sha) => ({ sha })) } } : { status: 404, body: { message: 'Not Found' } };
    }
    if (method === 'POST' && rest === '/git/trees') {
      const map = new Map(this.trees.get(body.base_tree));
      for (const e of body.tree) {
        if (e.sha === null) map.delete(e.path);
        else if (e.content !== undefined) map.set(e.path, this.putBlob(e.content));
        else map.set(e.path, e.sha);
      }
      return { status: 201, body: { sha: this.putTree(map) } };
    }
    if (method === 'POST' && rest === '/git/commits') {
      return { status: 201, body: { sha: this.putCommit({ tree: body.tree, parents: body.parents, message: body.message }) } };
    }
    if (method === 'PATCH' && (m = rest.match(/^\/git\/refs\/heads\/(.+)$/))) {
      if (this.beforePatch) {
        const f = this.beforePatch;
        this.beforePatch = null;
        f(this);
      }
      if (this.failNextPatch > 0) {
        this.failNextPatch--;
        this.push({ 'other.txt': String(Math.random()) }, '割り込み');
      }
      const cur = this.refs.get(m[1]);
      const c = this.commits.get(body.sha);
      if (!c || c.parents[0] !== cur) return { status: 422, body: { message: 'Update is not a fast forward' } };
      this.refs.set(m[1], body.sha);
      return { status: 200, body: { object: { sha: body.sha } } };
    }
    return { status: 404, body: { message: `fake: ${method} ${rest}` } };
  }
}
