// GitHub の REST API（https://api.github.com）だけを使う。鍵はこの端末の中だけにある。

const API = 'https://api.github.com';

export class GitHubError extends Error {
  constructor(status, message, detail) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

export class RefMoved extends Error {}

function explain(status, path, body) {
  if (status === 401) return '鍵（トークン）が使えません。期限切れか、まちがって貼った可能性があります。設定で入れ直してください。';
  if (status === 403 && /rate limit/i.test(body)) return 'GitHub への問い合わせが多すぎました。少し待ってから、もう一度。';
  if (status === 403) return 'この鍵では、ここを読み書きできません。鍵を作るときに、このリポジトリと「Contents：Read and write」を選んだか確かめてください。';
  if (status === 404) return path.includes('/git/ref') ? '枝（ブランチ）が見つかりません。' : 'リポジトリかファイルが見つかりません。設定の「リポジトリ」と、鍵で選んだリポジトリを確かめてください。';
  if (status === 409) return 'リポジトリが空か、いま使えない状態です。';
  return `GitHub の答えがエラーでした（${status}）。`;
}

function b64ToText(b64) {
  const bin = atob(b64.replace(/\n/g, ''));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8').decode(bytes);
}

export class GitHub {
  constructor({ token, owner, repo, cache }) {
    this.token = token;
    this.owner = owner;
    this.repo = repo;
    this.cache = cache; // {get(sha), set(sha, text)}
  }

  get base() {
    return `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}`;
  }

  async req(method, path, body) {
    let res;
    try {
      res = await fetch(API + path, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store',
      });
    } catch (e) {
      throw new GitHubError(0, 'GitHub につながりません。電波を確かめてください（直した分はこの端末に残っています）。', String(e));
    }
    const text = await res.text();
    if (!res.ok) throw new GitHubError(res.status, explain(res.status, path, text), text);
    return text ? JSON.parse(text) : null;
  }

  repoInfo() {
    return this.req('GET', this.base);
  }

  async branches() {
    const out = [];
    for (let page = 1; page <= 5; page++) {
      const list = await this.req('GET', `${this.base}/branches?per_page=100&page=${page}`);
      out.push(...list);
      if (list.length < 100) break;
    }
    return out;
  }

  refPath(branch) {
    return `${this.base}/git/ref/heads/${branch.split('/').map(encodeURIComponent).join('/')}`;
  }

  async headSha(branch) {
    return (await this.req('GET', this.refPath(branch))).object.sha;
  }

  /** 枝の先の commit と、その中のファイルの一覧（path → blob の sha）。 */
  async snapshot(branch) {
    const head = await this.headSha(branch);
    const tree = await this.req('GET', `${this.base}/git/trees/${head}?recursive=1`);
    const files = new Map();
    for (const e of tree.tree) if (e.type === 'blob') files.set(e.path, e.sha);
    return { head, files, truncated: !!tree.truncated };
  }

  contentsPath(path, ref) {
    return `${this.base}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`;
  }

  /** 1つのファイルの blob の sha（なければ null）。一覧が途中までのときに使う。 */
  async fileSha(path, ref) {
    try {
      const d = await this.req('GET', this.contentsPath(path, ref));
      return d && !Array.isArray(d) && d.type === 'file' ? d.sha : null;
    } catch (e) {
      if (e instanceof GitHubError && e.status === 404) return null;
      throw e;
    }
  }

  /** 1つのフォルダの中身 [{path, sha, type}]（なければ []）。 */
  async dir(path, ref) {
    try {
      const d = await this.req('GET', this.contentsPath(path, ref));
      return Array.isArray(d) ? d.map((e) => ({ path: e.path, sha: e.sha, type: e.type })) : [];
    } catch (e) {
      if (e instanceof GitHubError && e.status === 404) return [];
      throw e;
    }
  }

  async blob(sha) {
    const hit = this.cache && this.cache.get(sha);
    if (hit !== null && hit !== undefined) return hit;
    const d = await this.req('GET', `${this.base}/git/blobs/${sha}`);
    const text = b64ToText(d.content);
    if (this.cache) this.cache.set(sha, text);
    return text;
  }

  /** files: [{path, content}]（content が null ならそのファイルを消す）。新しい commit の sha を返す。 */
  async commit({ branch, parent, files, message }) {
    const parentCommit = await this.req('GET', `${this.base}/git/commits/${parent}`);
    const tree = await this.req('POST', `${this.base}/git/trees`, {
      base_tree: parentCommit.tree.sha,
      tree: files.map((f) => (f.content === null
        ? { path: f.path, mode: '100644', type: 'blob', sha: null }
        : { path: f.path, mode: '100644', type: 'blob', content: f.content })),
    });
    const commit = await this.req('POST', `${this.base}/git/commits`, { message, tree: tree.sha, parents: [parent] });
    try {
      await this.req('PATCH', this.refPath(branch).replace('/git/ref/', '/git/refs/'), { sha: commit.sha, force: false });
    } catch (e) {
      if (e instanceof GitHubError && e.status === 422) throw new RefMoved('枝が先に進んでいました');
      throw e;
    }
    return commit.sha;
  }
}

/** Git が中身から付ける番号（blob の sha）。保存した中身を写しに入れておき、次に読むときに取りに行かずに済ませる。 */
export async function gitBlobSha(text) {
  const body = new TextEncoder().encode(text);
  const head = new TextEncoder().encode(`blob ${body.length}\0`);
  const all = new Uint8Array(head.length + body.length);
  all.set(head);
  all.set(body, head.length);
  const d = await crypto.subtle.digest('SHA-1', all);
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
