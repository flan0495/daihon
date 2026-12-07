// 台本帳：画面。データはすべて GitHub のリポジトリにあり、この端末には設定と保存前の直しだけを置く。

import {
  AI_EDITS_DIRECTLY, KIND_LABEL, STAGES, assignIds, cloneBlock, fragment, missingIds, newId,
  parse, parseFragment, sameBlock, serialize, shownCaption,
} from './format.js';
import {
  applyNoteOp, applyOp, conflictNotes, editLog, monthKey, nowIso, parseNotes, pushOp, replay, replayNotes, serializeNotes,
} from './ops.js';
import {
  LONG_LINE, addNg, blockSeconds, charsPerSec, formatDuration, formatTime, highlight, lineAtTime, ngMatchers, parseNg,
  parseTime, repeatedEndings,
} from './check.js';
import { diffChars } from './diff.js';
import { GitHub, GitHubError, RefMoved, gitBlobSha } from './github.js';
import * as store from './store.js';

const APP = document.getElementById('app');
const TAGS = ['言い回し', '構成', '演出', '字幕', '事実', 'その他'];
const S = { settings: store.loadSettings(), ghs: new Map(), snaps: new Map(), confs: new Map(), infos: new Map(), branchesBy: new Map(), ctx: null, script: null };

// リポジトリの中の設定（台本のフォルダなど）。なければ、前からの形（scripts/・voice/）
const CONF_FILE = 'daihon.json';
// 「台本帳の道具を入れる」で、このアプリの kit/ からリポジトリに写すもの：[kit の中の場所, リポジトリの中の場所]
const KIT = [
  ['templates/daihon.json', CONF_FILE],
  ['daihon.py', 'daihon/daihon.py'],
  ['RULES.md', 'daihon/RULES.md'],
  ['SETUP.md', 'daihon/SETUP.md'],
  ['templates/guide.md', 'daihon/guide.md'],
  ['templates/edits-README.md', 'daihon/edits/README.md'],
];
const KIT_SETUP_URL = 'https://raw.githubusercontent.com/flan0495/daihon/main/kit/SETUP.md';
const ASK_AI = '最新を取り込んでから（git pull）、daihon/SETUP.md の手順で、このリポジトリを台本帳に対応させて。';

// ---------------------------------------------------------------- 小さな道具
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

/** replaceChildren と同じ。ただし null・false は飛ばす（そのままだと「null」と出る）。 */
function fill(el, ...kids) {
  el.replaceChildren(...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false));
}

function btn(label, onclick, cls = '', attrs = {}) {
  return h('button', { type: 'button', class: 'btn ' + cls, onclick, ...attrs }, label);
}

// PC・Android の Chrome・Edge で「アプリとして入れる」。ブラウザが入れられると知らせたときだけボタンを出す
let installPrompt = null;
function showInstall(on) {
  document.querySelectorAll('.install-btn').forEach((b) => { b.hidden = !on; });
}
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  showInstall(true);
});
addEventListener('appinstalled', () => {
  installPrompt = null;
  showInstall(false);
  toast('入れました。スタートメニュー・Dock・ホーム画面の「台本帳」から開けます。');
});
function installBtn() {
  const b = btn('アプリとして入れる', async () => {
    const p = installPrompt;
    if (!p) return;
    installPrompt = null; // 1回しか使えない
    showInstall(false);
    try { await p.prompt(); } catch { /* 出せなかった */ }
  }, 'ghost install-btn');
  b.hidden = !installPrompt;
  return b;
}

let toastTimer = null;
function toast(msg, ms = 3200) {
  let t = document.getElementById('toast');
  if (!t) {
    t = h('div', { id: 'toast', role: 'status' });
    document.body.append(t);
  }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

function errorText(e) {
  if (e instanceof GitHubError) return e.message;
  return 'うまくいきませんでした：' + (e && e.message ? e.message : String(e));
}

// リポジトリごとの設定（c）：{repo:'持ち主/名前', branch, folder, guide, edits}
function repoKey(c = S.ctx) {
  return c.repo;
}

function branch(c = S.ctx) {
  return c.branch;
}

/** リポジトリの daihon.json を読む（台本を開く前・一覧を出す前に呼ぶ）。 */
async function loadConf(c, snap) {
  let file = null;
  const text = await readFile(snap, CONF_FILE, c);
  if (text) {
    try {
      const j = JSON.parse(text);
      if (j && typeof j === 'object') file = j;
    } catch { /* 読めない daihon.json は使わない */ }
  }
  const pick = (k) => {
    const v = [file && file[k], c[k], store.REPO_DEFAULTS[k]].find((x) => typeof x === 'string' && x.replace(/^\/+|\/+$/g, '').trim());
    return v.trim().replace(/^\/+|\/+$/g, '');
  };
  const cf = { folder: pick('folder'), guide: pick('guide'), edits: pick('edits'), file: !!text };
  S.confs.set(c.repo, cf);
  return cf;
}

function conf(c = S.ctx) {
  return S.confs.get(c.repo) || { folder: 'scripts', guide: 'voice/guide.md', edits: 'voice/edits', file: false };
}

function folder(c = S.ctx) {
  return conf(c).folder;
}

function repoName(c) {
  return c.repo.split('/')[1] || c.repo;
}

function gh(c = S.ctx) {
  let g = S.ghs.get(c.repo);
  if (!g) {
    const [owner, repo] = c.repo.split('/');
    g = new GitHub({ token: S.settings.token, owner, repo, cache: store.blobCache });
    S.ghs.set(c.repo, g);
  }
  return g;
}

/**
 * ファイルの blob の sha（なければ null）。
 * ファイルがとても多いリポジトリでは、GitHub は一覧を途中までしか返さない（truncated）。
 * そのときは一覧にないファイルを「ない」と決めつけず、1つずつ確かめる（あるファイルを新しい中身で上書きしないため）。
 */
async function lookup(snap, path, c = S.ctx) {
  if (snap.files.has(path)) return snap.files.get(path);
  if (!snap.truncated) return null;
  if (!snap.missing) snap.missing = new Set();
  if (snap.missing.has(path)) return null;
  const sha = await gh(c).fileSha(path, snap.head);
  if (sha) snap.files.set(path, sha);
  else snap.missing.add(path);
  return sha;
}

async function hasFile(snap, path, c = S.ctx) {
  return !!(await lookup(snap, path, c));
}

async function readFile(snap, path, c = S.ctx) {
  const sha = await lookup(snap, path, c);
  return sha ? gh(c).blob(sha) : null;
}

function findRepo(name) {
  return S.settings.repos.find((r) => r.repo.toLowerCase() === String(name).toLowerCase()) || null;
}

function scriptHash(c, id) {
  return `#/s/${c.repo.split('/').map(encodeURIComponent).join('/')}/${encodeURIComponent(id)}`;
}

async function mapLimit(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k], k);
    }
  }));
  return out;
}

function dateText(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function byName(by) {
  if (!by || by === 'me') return 'あなた';
  return { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', app: 'アプリ' }[by] || by;
}

function captionEl(text) {
  const box = h('div', { class: 'cap' });
  text.split('\n').forEach((line, i) => {
    if (i) box.append(h('br'));
    for (const part of line.split(/(【[^】]*】)/)) {
      if (!part) continue;
      if (part.startsWith('【') && part.endsWith('】')) box.append(h('span', { class: 'hl' }, part.slice(1, -1)));
      else box.append(part);
    }
  });
  return box;
}

function ngTextEl(text, matchers, cls = 'say') {
  const el = h('div', { class: cls });
  for (const seg of highlight(text, matchers)) {
    el.append(seg.ng ? h('mark', { class: 'ng', title: 'NG：' + seg.ng }, seg.text) : seg.text);
  }
  return el;
}

// ---------------------------------------------------------------- 画面の切り替え
function route() {
  const hash = location.hash || '#/';
  if (!S.settings.token || !S.settings.repos.length || hash === '#/settings') return showSettings();
  let m = hash.match(/^#\/s\/([^/]+)\/([^/]+)\/(.+)$/);
  if (m) {
    const c = findRepo(`${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`);
    if (c) return openScript(c, decodeURIComponent(m[3]));
    return showList(`「${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}」は設定にないリポジトリです。設定で足してください。`);
  }
  m = hash.match(/^#\/s\/([^/]+)$/); // 前の形（リポジトリが1つだったころ）のリンク
  if (m) return openScript(S.settings.repos[0], decodeURIComponent(m[1]));
  return showList();
}

window.addEventListener('hashchange', () => {
  if (S.script && S.script.editing) commitEditor();
  route();
});

// ---------------------------------------------------------------- 設定
function cleanRepo(v) {
  // https://github.com/持ち主/名前（/tree/… 付きでも）・github.com/…・git@github.com:….git のどれでもよい
  return v.trim().replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '').replace(/^git@github\.com:/i, '')
    .replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/\.git$/, '').split('/').slice(0, 2).join('/');
}

function showSettings() {
  S.script = null;
  const work = { token: S.settings.token, repos: S.settings.repos.map((r) => ({ ...r })) };
  const status = h('p', { class: 'status' });
  const token = h('input', { id: 'f-token', type: 'password', value: work.token, placeholder: 'github_pat_…', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const addInput = h('input', { id: 'f-repo', placeholder: '持ち主/リポジトリ名（GitHub の URL でもよい）', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    onkeydown: (e) => { if (e.key === 'Enter') addRepo(); } });
  const list = h('div', { class: 'repo-list' });

  function drawList() {
    fill(list, work.repos.length ? work.repos.map((r, i) => {
      return h('div', { class: 'repo-row' },
        h('div', { class: 'row between' },
          h('div', {}, h('b', {}, r.repo), r.branch ? h('span', { class: 'muted small' }, `　枝：${r.branch}`) : null),
          btn('外す', () => { work.repos.splice(i, 1); drawList(); }, 'ghost danger mini')));
    }) : h('p', { class: 'hint' }, 'まだありません。下の欄に、台本を置くリポジトリを足してください（動画のリポジトリをいくつでも）。'));
  }

  async function addRepo() {
    const name = cleanRepo(addInput.value);
    if (!/^[\w.-]+\/[\w.-]+$/.test(name)) return (status.textContent = 'リポジトリは「持ち主/名前」の形で入れてください（例：yourname/videos）。');
    if (work.repos.some((r) => r.repo.toLowerCase() === name.toLowerCase())) return (status.textContent = 'そのリポジトリはもう入っています。');
    const tk = token.value.trim();
    if (!tk) return (status.textContent = '先に、鍵（トークン）を入れてください。');
    status.textContent = 'つないでいます…';
    try {
      const [owner, repo] = name.split('/');
      const info = await new GitHub({ token: tk, owner, repo }).repoInfo();
      work.repos.push({ ...store.REPO_DEFAULTS, repo: info.full_name || name, branch: info.default_branch });
      addInput.value = '';
      status.textContent = `「${info.full_name || name}」を足しました。最後に「保存」を押してください。`
        + (info.private === false ? '　※ このリポジトリは公開されています。ここに置く台本は誰でも読めます。' : '');
      drawList();
    } catch (e) {
      status.textContent = `「${name}」：${errorText(e)}`;
    }
  }

  async function saveAll() {
    if (addInput.value.trim()) await addRepo();
    const tk = token.value.trim();
    if (!tk) return (status.textContent = '鍵（トークン）を入れてください。');
    if (!work.repos.length) return (status.textContent = 'リポジトリを1つ以上足してください。');
    status.textContent = '確かめています…';
    const bad = [];
    await mapLimit(work.repos, 4, async (r) => {
      try {
        const [owner, repo] = r.repo.split('/');
        const info = await new GitHub({ token: tk, owner, repo }).repoInfo();
        if (!r.branch) r.branch = info.default_branch;
      } catch (e) {
        bad.push(`「${r.repo}」：${errorText(e)}`);
      }
    });
    if (bad.length) return (status.textContent = bad.join(' ') + '（外すか、鍵でこのリポジトリを選んでください）');
    S.settings = { token: tk, repos: work.repos.map((r) => ({ ...store.REPO_DEFAULTS, ...r, folder: r.folder || 'scripts' })) };
    store.saveSettings(S.settings);
    S.ghs.clear();
    S.snaps.clear();
    S.confs.clear();
    status.textContent = '保存しました。';
    location.hash = '#/';
    route();
  }

  drawList();
  fill(APP,
    h('header', { class: 'topbar' },
      S.settings.token && S.settings.repos.length ? btn('← もどる', () => { location.hash = '#/'; }, 'ghost') : null,
      h('h1', {}, '台本帳の設定')),
    h('main', { class: 'page narrow' },
      // iPhone・iPad の Safari で開いている（ホーム画面のアイコンからではない）。ここで入れた鍵は、ホーム画面のアプリには引き継がれない
      navigator.standalone === false ? h('div', { class: 'banner warn ios-hint' },
        h('div', {}, 'iPhone・iPad では、先にホーム画面に置いて、そのアイコンから開いてください'),
        h('div', { class: 'hint' }, 'Safari で入れた鍵は、ホーム画面のアプリには引き継がれないことがあります。共有ボタン（□に↑）→「ホーム画面に追加」→ ホーム画面の「台本帳」から開いて、そこで鍵とリポジトリを入れます。')) : null,
      h('section', { class: 'card' },
        h('label', { for: 'f-token' }, '鍵（GitHub のアクセストークン）'), token,
        h('p', { class: 'hint' }, '鍵はこの端末の中だけに保存し、GitHub 以外には送りません。端末ごとに一度入れます。1つの鍵で、下のリポジトリすべてを使います。'),
        h('h2', { class: 'sub' }, '台本を置くリポジトリ'),
        list,
        h('div', { class: 'row add-row' }, addInput, btn('足す', addRepo)),
        h('div', { class: 'row' }, btn('保存', saveAll, 'primary')),
        status),
      h('section', { class: 'card' },
        h('h2', {}, 'アプリのように開く'),
        h('p', { class: 'hint' }, '一度入れると、ブラウザを開いて URL を打たなくても、アイコンから台本帳だけの画面で開きます。'),
        h('ul', {},
          h('li', {}, 'iPhone・iPad：Safari の共有ボタン（□に↑）→「ホーム画面に追加」'),
          h('li', {}, 'Windows・Mac の Chrome・Edge：一覧の「アプリとして入れる」。出ていなければ、アドレス欄の右のインストールの印か、右上の「⋮」（Edge は「…」）のメニューから「インストール」。スタートメニュー・Dock・タスクバーに「台本帳」が出ます'),
          h('li', {}, 'Mac の Safari：メニューの「ファイル」→「Dock に追加」')),
        h('p', { class: 'hint' }, 'PC の Chrome・Edge で入れたときは、鍵とリポジトリはそのまま使えます。iPhone・iPad と Mac の Safari では、入れたアプリでもう一度入れることがあります。'),
        installBtn()),
      h('section', { class: 'card' },
        h('h2', {}, '鍵の作り方'),
        h('ol', {},
          h('li', {}, 'この端末のブラウザで GitHub にログインし、右上の自分のアイコン →「Settings」→ いちばん下の「Developer settings」'),
          h('li', {}, '「Personal access tokens」→「Fine-grained tokens」→「Generate new token」'),
          h('li', {}, 'Token name は端末の名前（例：iPhone）。Expiration は1年くらい（Custom）'),
          h('li', {}, 'Repository access は「Only select repositories」で、台本を置く動画のリポジトリを全部選ぶ'),
          h('li', {}, 'Permissions で「Contents」を「Read and write」にする（「Add permissions」ボタンがあれば、それで「Contents」を選ぶ）。ほかは触らない'),
          h('li', {}, '「Generate token」を押し、出てきた鍵をコピーして、上の欄に貼る')),
        h('p', { class: 'hint' }, 'あとで動画のリポジトリが増えたら、GitHub の同じ画面でこの鍵を開き「Edit」でリポジトリを足してから、上の欄でも足します（「Edit」が見当たらなければ、同じ手順で鍵を作り直して貼り直す）。'),
        h('p', { class: 'hint' }, '端末をなくしたら、同じ画面でその鍵を「Delete」すれば使えなくなります。')),
      S.settings.token ? h('section', { class: 'card' },
        btn('この端末から鍵を消す', () => {
          if (!confirm('この端末から鍵を消しますか？（保存していない直しは残ります）')) return;
          store.forgetToken();
          S.settings = store.loadSettings();
          S.ghs.clear();
          showSettings();
        }, 'danger')) : null));
}

// ---------------------------------------------------------------- 台本の一覧（すべてのリポジトリ）
async function showList(notice) {
  S.script = null;
  S.ctx = null;
  const sections = S.settings.repos.map((c) => h('section', { class: 'repo-sec', dataset: { repo: c.repo } },
    h('p', { class: 'status' }, `${repoName(c)}：読み込んでいます…`)));
  fill(APP,
    h('header', { class: 'topbar' },
      h('h1', {}, '台本帳'),
      h('div', { class: 'spacer' }),
      installBtn(),
      btn('最新を読む', () => { S.snaps.clear(); showList(); }, 'ghost'),
      btn('設定', () => { location.hash = '#/settings'; }, 'ghost')),
    h('main', { class: 'page' },
      notice ? h('div', { class: 'banner warn' }, notice) : null,
      sections));
  await Promise.all(S.settings.repos.map((c, i) => fillRepo(c, sections[i])));
}

async function fillRepo(c, sec) {
  const head = h('div', { class: 'repo-head' },
    h('h2', {}, repoName(c)),
    h('span', { class: 'muted small' }, c.repo),
    btn(`枝：${branch(c)}`, () => pickBranch(c), 'chip'),
    h('div', { class: 'spacer' }),
    btn('＋ 新しい台本', () => newScriptDialog(c), 'chip'));
  try {
    if (!S.infos.has(c.repo)) S.infos.set(c.repo, await gh(c).repoInfo().catch(() => null));
    if (isPublic(c)) head.querySelector('h2').after(h('span', { class: 'badge warn', title: 'このリポジトリは誰でも読めます' }, '公開'));
    let snap = S.snaps.get(c.repo);
    if (!snap) {
      snap = await gh(c).snapshot(branch(c));
      S.snaps.set(c.repo, snap);
    }
    await loadConf(c, snap);
    const dir = folder(c) + '/';
    if (snap.truncated && !snap.listed) {
      // 一覧が途中まで：台本のフォルダだけ、あらためて一覧をもらう
      for (const e of await gh(c).dir(folder(c), snap.head)) if (e.type === 'file') snap.files.set(e.path, e.sha);
      snap.listed = true;
    }
    const mdPaths = [...snap.files.keys()].filter((p) => p.startsWith(dir) && p.endsWith('.md')
      && !p.slice(dir.length).includes('/') && !/readme\.md$/i.test(p));
    const items = await mapLimit(mdPaths, 6, async (p) => {
      const id = p.slice(dir.length, -3);
      const doc = parse(await readFile(snap, p, c));
      let comments = 0;
      let proposals = 0;
      const nt = await readFile(snap, `${dir}${id}.notes.json`, c);
      if (nt) {
        try {
          for (const n of parseNotes(nt).items) {
            if (n.type === 'proposal' && n.status === 'pending') proposals++;
            else if (n.type === 'comment') comments++;
          }
        } catch { /* 読めないメモは数えない */ }
      }
      return { id, front: doc.front, comments, proposals, lines: doc.blocks.filter((b) => b.kind === 'line').length };
    });
    const drafts = new Set(store.draftIds(repoKey(c), branch(c)));
    const order = (st) => { const i = STAGES.indexOf(st); return i < 0 ? 1.5 : i === 3 ? 9 : i; };
    items.sort((a, b) => (drafts.has(b.id) - drafts.has(a.id)) || (order(a.front.stage) - order(b.front.stage)) || b.id.localeCompare(a.id));
    const cards = items.map((it) => h('a', { class: 'script-card', href: scriptHash(c, it.id) },
      h('div', { class: 'sc-title' }, it.front.title || it.id),
      h('div', { class: 'sc-meta' },
        h('span', { class: `stage stage-${STAGES.indexOf(it.front.stage)}` }, it.front.stage || '段階なし'),
        h('span', { class: 'muted' }, it.id),
        h('span', { class: 'muted' }, `${it.lines}行`),
        it.proposals ? h('span', { class: 'badge prop' }, `提案 ${it.proposals}`) : null,
        it.comments ? h('span', { class: 'badge com' }, `メモ ${it.comments}`) : null,
        drafts.has(it.id) ? h('span', { class: 'badge warn' }, '保存していない直しあり') : null)));
    fill(sec, head,
      items.length ? h('div', { class: 'script-list' }, cards)
        : emptyRepo(c, sec, snap, dir),
      null);
    checkNewBranches(c, sec);
  } catch (e) {
    fill(sec, head, h('p', { class: 'error' }, errorText(e)), btn('もう一度', () => { S.snaps.delete(c.repo); fillRepo(c, sec); }));
  }
}

/** GitHub で「公開」のリポジトリ（台本を置くと誰でも読める）。 */
function isPublic(c) {
  const info = S.infos.get(c.repo);
  return !!info && info.private === false;
}

/** 台本がまだないリポジトリ：道具を入れるボタンと、AI への頼み方。 */
function emptyRepo(c, sec, snap, dir) {
  const ready = conf(c).file || snap.files.has('daihon/SETUP.md');
  if (!ready) {
    return h('div', { class: 'empty' },
      h('p', {}, 'このリポジトリには、まだ台本帳の形式の台本がありません。'),
      h('p', { class: 'hint' }, 'このリポジトリを台本帳に対応させるには、まず道具（台本の形式の説明と、AI が使う小さな道具）を入れます。そのあと、このリポジトリで作業している AI に、今ある台本をこの形に移してもらいます。'),
      h('div', { class: 'row' }, btn('台本帳の道具を入れる', () => installKitDialog(c, sec), 'primary')),
      h('details', { class: 'small' }, h('summary', { class: 'muted' }, 'アプリで入れずに、AI に頼む'),
        h('p', { class: 'hint' }, 'AI がネットにつながる環境なら、次の文を AI に貼っても入ります。'),
        askBox(`このリポジトリを台本帳に対応させて。手順は ${KIT_SETUP_URL}`)));
  }
  return h('div', { class: 'empty' },
    h('p', {}, `道具は入っています。「${dir}」に台本はまだありません。`),
    h('p', { class: 'hint' }, 'このリポジトリで作業している AI（Claude Code・Codex など）に、次の文を貼ってください。今ある台本を、この形に移します。新しく書くなら「＋ 新しい台本」。'),
    askBox(ASK_AI));
}

function askBox(text) {
  return h('div', { class: 'ask' },
    h('div', { class: 'ask-text' }, text),
    btn('コピー', () => copyText(text), 'chip'));
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('コピーしました。AI に貼ってください。');
  } catch {
    toast('コピーできませんでした。文を長押しして選んでください。');
  }
}

async function kitFile(name) {
  let res = null;
  try {
    res = await fetch(new URL(`kit/${name}`, location.href), { cache: 'no-cache' });
  } catch { /* 下で断る */ }
  // 電波がないと、画面の写し（index.html）が返ることがある。それを入れないように
  if (!res || !res.ok || /text\/html/.test(res.headers.get('content-type') || '')) {
    throw new Error(`道具のファイル（kit/${name}）を読めませんでした。電波を確かめて、もう一度。`);
  }
  return res.text();
}

function installKitDialog(c, sec) {
  const status = h('p', { class: 'status' });
  const close = () => { dlg.close(); dlg.remove(); };
  const go = btn('入れる', async () => {
    go.disabled = true;
    status.textContent = '入れています…';
    try {
      const files = await Promise.all(KIT.map(async ([from, to]) => ({ path: to, content: await kitFile(from) })));
      let added = null;
      for (let attempt = 0; attempt < 3 && added === null; attempt++) {
        const snap = await gh(c).snapshot(branch(c));
        const add = [];
        for (const f of files) if (!(await hasFile(snap, f.path, c))) add.push(f); // すでにあるファイルは変えない
        if (!add.length) {
          added = 0;
          break;
        }
        try {
          await gh(c).commit({ branch: branch(c), parent: snap.head, files: add, message: '台本帳：道具を入れる（daihon/）' });
          added = add.length;
        } catch (e) {
          if (!(e instanceof RefMoved)) throw e;
        }
      }
      if (added === null) throw new Error('ほかの保存と重なりました。少し待ってから、もう一度。');
      close();
      toast(added ? '道具を入れました。' : '道具はもう入っていました。', 2000);
      S.snaps.delete(c.repo);
      fillRepo(c, sec);
    } catch (e) {
      go.disabled = false;
      status.textContent = errorText(e);
    }
  }, 'primary');
  const dlg = h('dialog', { class: 'dialog' },
    h('h2', {}, `台本帳の道具を入れる（${repoName(c)}）`),
    h('p', {}, `「${c.repo}」の枝「${branch(c)}」に、次のファイルを足します。すでにあるファイルは変えません。`),
    h('ul', { class: 'kit-files' }, KIT.map(([, to]) => h('li', {}, h('code', {}, to)))),
    h('p', { class: 'hint' }, '台本は daihon/scripts/ に置きます。ほかのファイル（動画を作る道具など）には触りません。'),
    isPublic(c) ? h('p', { class: 'error' }, 'このリポジトリは公開されています。ここに置く台本・メモは、誰でも読めます。まだ出していない動画の台本は、非公開のリポジトリに置いてください。') : null,
    status,
    h('div', { class: 'row' }, go, btn('やめる', close, 'ghost')));
  document.body.append(dlg);
  dlg.showModal();
}

async function checkNewBranches(c, sec) {
  try {
    const names = (await gh(c).branches()).map((b) => b.name);
    S.branchesBy.set(c.repo, names);
    const known = store.loadKnownBranches(repoKey(c));
    if (!known) {
      store.saveKnownBranches(repoKey(c), names);
      return;
    }
    const fresh = names.filter((n) => !known.includes(n) && n !== branch(c));
    if (!fresh.length) return;
    sec.querySelector('.repo-head').after(h('div', { class: 'banner' },
      h('div', {}, `新しい枝があります：${fresh.join('、')}`),
      h('div', { class: 'hint' }, 'AI が別の枝に記録したのかもしれません。切り替えると、その枝の台本を見られます。'),
      h('div', { class: 'row' },
        ...fresh.slice(0, 3).map((n) => btn(`${n} を開く`, () => switchBranch(c, n))),
        btn('わかった', (ev) => { store.saveKnownBranches(repoKey(c), names); ev.target.closest('.banner').remove(); }, 'ghost'))));
  } catch { /* 枝の一覧が読めなくても台本は使える */ }
}

function switchBranch(c, name) {
  c.branch = name;
  store.saveSettings(S.settings);
  const names = S.branchesBy.get(c.repo);
  if (names) store.saveKnownBranches(repoKey(c), names);
  S.snaps.delete(c.repo);
  location.hash = '#/';
  showList();
}

async function pickBranch(c) {
  try {
    const names = S.branchesBy.get(c.repo) || (await gh(c).branches()).map((b) => b.name);
    S.branchesBy.set(c.repo, names);
    const dlg = h('dialog', { class: 'dialog' },
      h('h2', {}, `${repoName(c)} の枝（ブランチ）を選ぶ`),
      h('div', { class: 'branch-list' }, names.map((n) => btn(n, () => { dlg.close(); dlg.remove(); switchBranch(c, n); },
        n === branch(c) ? 'primary' : ''))),
      h('div', { class: 'row' }, btn('閉じる', () => { dlg.close(); dlg.remove(); }, 'ghost')));
    document.body.append(dlg);
    dlg.showModal();
  } catch (e) {
    toast(errorText(e));
  }
}

function newScriptDialog(c) {
  const id = h('input', { placeholder: '例：s18_new_orb', autocapitalize: 'off', spellcheck: 'false' });
  const title = h('input', { placeholder: '例：海の上の光（あとで変えられる）' });
  const fmt = h('select', {}, h('option', { value: 'short' }, 'ショート'), h('option', { value: 'long' }, '長尺'));
  const status = h('p', { class: 'status' });
  const dlg = h('dialog', { class: 'dialog' },
    h('h2', {}, `新しい台本（${repoName(c)}）`),
    h('label', {}, '番号（半角の英数字と _ 。動画の id になる）'), id,
    h('label', {}, 'タイトル'), title,
    h('label', {}, '種類'), fmt,
    h('p', { class: 'hint' }, '「構成」の段階で作ります。まず見出しとメモで流れを書き、AI に「セリフを書いて」と頼めます。'),
    status,
    h('div', { class: 'row' },
      btn('作る', async () => {
        const v = id.value.trim();
        if (!/^[a-z0-9][a-z0-9_-]*$/i.test(v)) return (status.textContent = '番号は半角の英数字と _ - で。');
        status.textContent = '作っています…';
        try {
          const snap = await gh(c).snapshot(branch(c));
          await loadConf(c, snap);
          const path = `${folder(c)}/${v}.md`;
          if (await hasFile(snap, path, c)) return (status.textContent = 'その番号の台本はもうあります。');
          const used = new Set();
          const doc = {
            front: { id: v, title: title.value.trim() || v, format: fmt.value, stage: '構成', tempo: fmt.value === 'short' ? '1.12' : '1' },
            blocks: [{ id: newId(used), kind: 'heading', level: 2, text: 'はじめに' }, { id: newId(used), kind: 'note', text: 'ここに、この動画で見せたいこと・流れを書く' }],
          };
          await gh(c).commit({ branch: branch(c), parent: snap.head, files: [{ path, content: serialize(doc) }], message: `台本アプリ：${v} を作る` });
          S.snaps.delete(c.repo);
          dlg.close();
          dlg.remove();
          location.hash = scriptHash(c, v);
        } catch (e) {
          status.textContent = errorText(e);
        }
      }, 'primary'),
      btn('やめる', () => { dlg.close(); dlg.remove(); }, 'ghost')));
  document.body.append(dlg);
  dlg.showModal();
}

// ---------------------------------------------------------------- 台本を開く
function paths(c, id) {
  const d = folder(c);
  return { md: `${d}/${id}.md`, notes: `${d}/${id}.notes.json`, timing: `${d}/${id}.timing.json` };
}

function fingerprints(doc) {
  const m = {};
  for (const b of doc.blocks) m[b.id] = fragment([b]);
  return m;
}

async function loadLatest(c, id) {
  const snap = await gh(c).snapshot(branch(c));
  S.snaps.set(c.repo, snap);
  const cf = await loadConf(c, snap);
  const p = paths(c, id);
  const md = await readFile(snap, p.md, c);
  if (md === null) throw new Error(`台本「${p.md}」が見つかりません（${c.repo}・枝：${branch(c)}）。`);
  const [notes, timingText, guide] = await Promise.all([
    readFile(snap, p.notes, c), readFile(snap, p.timing, c), readFile(snap, cf.guide, c)]);
  let timing = null;
  try { timing = timingText ? JSON.parse(timingText) : null; } catch { timing = null; }
  return { head: snap.head, md, notes: notes || '', timing, guide: guide || '' };
}

async function openScript(c, id) {
  S.ctx = c;
  if (S.script && S.script.id === id && S.script.ctx === c && S.script.loaded) return renderScript();
  const mine = { id, ctx: c, loading: true };
  S.script = mine;
  fill(APP,
    h('header', { class: 'topbar' }, btn('← 一覧', () => { location.hash = '#/'; }, 'ghost'), h('h1', {}, id)),
    h('main', { class: 'page' }, h('p', { class: 'status' }, '読み込んでいます…')));
  try {
    const latest = await loadLatest(c, id);
    if (S.script !== mine) return; // 読み込みの間に別の画面へ移った
    setupScript(c, id, latest, store.loadDraft(repoKey(c), branch(c), id));
    renderScript();
  } catch (e) {
    if (S.script !== mine) return;
    fill(APP.querySelector('main'), h('p', { class: 'error' }, errorText(e)), btn('もう一度', () => { S.script = null; openScript(c, id); }));
  }
}

/** 最新の台本に、この端末の保存前の直し（下書き）をかけ直して、画面の状態を作る。 */
function setupScript(c, id, latest, rawDraft) {
  const draft = rawDraft ? { ops: rawDraft.ops || [], noteOps: rawDraft.noteOps || [], logs: rawDraft.logs || [], ngAdds: rawDraft.ngAdds || [] } : null;
  const base = { head: latest.head, md: latest.md, notes: latest.notes };
  let doc = parse(latest.md);
  let notes;
  try {
    notes = parseNotes(latest.notes);
  } catch {
    notes = parseNotes('');
  }
  let ops = [];
  let noteOps = [];
  let conflicts = [];
  if (draft && (draft.ops.length || draft.noteOps.length || draft.logs.length || draft.ngAdds.length)) {
    const r = replay(doc, draft.ops);
    const rn = replayNotes(notes, draft.noteOps);
    doc = r.doc;
    notes = rn.notes;
    ops = r.ops;
    noteOps = rn.ops;
    conflicts = r.conflicts;
    if (conflicts.length) {
      const used = new Set(notes.items.map((n) => n.id));
      for (const item of conflictNotes(conflicts, used, nowIso())) {
        notes.items.push(item);
        noteOps.push({ t: 'note-add', item });
      }
    }
  }
  const seenStored = store.loadSeen(repoKey(c), id);
  const seen = seenStored || fingerprints(parse(latest.md));
  if (!seenStored) store.saveSeen(repoKey(c), id, seen);
  S.script = {
    id, ctx: c, loaded: true, base, doc, notes, ops, noteOps,
    logs: draft ? draft.logs : [], ngAdds: draft ? draft.ngAdds : [],
    timing: latest.timing, guide: latest.guide, ng: [...parseNg(latest.guide), ...(draft ? draft.ngAdds.map((x) => x.phrase) : [])],
    seen, editing: null, panel: window.innerWidth >= 1000 ? 'notes' : null, filterLine: null,
    conflicts, saving: false, remoteChanged: false, error: null,
  };
  persistDraft();
}

function persistDraft() {
  const sc = S.script;
  if (!sc || !sc.loaded) return;
  if (!sc.ops.length && !sc.noteOps.length && !sc.logs.length && !sc.ngAdds.length) {
    store.clearDraft(repoKey(sc.ctx), branch(sc.ctx), sc.id);
    return;
  }
  const ok = store.saveDraft(repoKey(sc.ctx), branch(sc.ctx), sc.id, { ops: sc.ops, noteOps: sc.noteOps, logs: sc.logs, ngAdds: sc.ngAdds, savedAt: nowIso() });
  if (!ok) toast('この端末に下書きを残せませんでした（容量がいっぱい）。早めに保存してください。', 6000);
}

function pendingCount() {
  const sc = S.script;
  return sc.ops.length + sc.noteOps.length + sc.ngAdds.length;
}

function addOp(op) {
  const sc = S.script;
  applyOp(sc.doc, op);
  pushOp(sc.ops, op);
  persistDraft();
}

function addNoteOp(op) {
  const sc = S.script;
  applyNoteOp(sc.notes, op);
  sc.noteOps.push(op);
  persistDraft();
}

// ---------------------------------------------------------------- 台本の画面
function analyze() {
  const sc = S.script;
  const blocks = sc.doc.blocks;
  const tempo = parseFloat(sc.doc.front.tempo) || 1;
  const cps = charsPerSec(blocks, sc.timing, tempo);
  const matchers = ngMatchers(sc.ng);
  const repeated = repeatedEndings(blocks);
  const counts = {};
  for (const n of sc.notes.items) {
    if (!n.line) continue;
    const c = counts[n.line] || (counts[n.line] = { com: 0, prop: 0 });
    if (n.type === 'proposal') c.prop++;
    else c.com++;
  }
  let total = 0;
  const secs = {};
  for (const b of blocks) {
    const s = blockSeconds(b, cps, sc.timing);
    secs[b.id] = s;
    total += s.sec;
  }
  const marks = {};
  let changed = 0;
  const mine = new Set(sc.ops.map((o) => o.id || (o.block && o.block.id)));
  for (const b of blocks) {
    if (mine.has(b.id)) continue; // 自分で直した行には印を付けない
    const fp = sc.seen[b.id];
    if (fp === undefined) marks[b.id] = 'new';
    else if (fp !== fragment([b])) marks[b.id] = 'changed';
    if (marks[b.id]) changed++;
  }
  return { cps, matchers, repeated, counts, secs, total, marks, changed };
}

function renderScript() {
  const sc = S.script;
  if (!sc || !sc.loaded) return;
  const scrollY = window.scrollY;
  const A = analyze();
  sc.A = A;
  const stage = sc.doc.front.stage || '';
  const notesCount = sc.notes.items.filter((n) => (n.type === 'proposal' && n.status === 'pending') || n.type === 'comment').length;
  const saveBtn = btn(sc.saving ? '保存中…' : pendingCount() ? `保存（${pendingCount()}）` : '保存済み', () => save(),
    pendingCount() ? 'primary' : 'ghost', { id: 'save-btn', disabled: sc.saving || !pendingCount() });
  const stageSel = h('select', { class: 'stage-select', 'aria-label': '段階', onchange: (e) => setFront('stage', e.target.value) },
    STAGES.map((s) => h('option', { value: s, selected: s === stage }, s)),
    !STAGES.includes(stage) ? h('option', { value: stage, selected: true }, stage || '（段階なし）') : null);
  const timeInput = h('input', { class: 'time-input', placeholder: '1:23へ', inputmode: 'decimal', enterkeyhint: 'go', 'aria-label': '動画の秒数で探す',
    // iPhone の数字の画面には改行キーがないので、「完了」で閉じたとき（change）にも飛ぶ
    onkeydown: (e) => { if (e.key === 'Enter') { sc.lastJump = null; goTime(e.target.value); } },
    onchange: (e) => goTime(e.target.value) });
  const banners = [];
  if (missingIds(sc.doc)) {
    banners.push(h('div', { class: 'banner warn' },
      h('div', {}, '番号（行末の ^xxxx）のない行があります。番号がないと、直しやメモを正しい行に付けられません。'),
      h('div', { class: 'row' }, btn('番号を振って保存する', () => fixIds(), 'primary'))));
  }
  if (sc.conflicts.length) {
    banners.push(h('div', { class: 'banner warn' },
      h('div', {}, `AI か別の端末でも同じ所が変わっていました（${sc.conflicts.length} か所）。あなたの直しを残し、相手の文は「メモ・提案」に置きました。`),
      h('div', { class: 'row' }, btn('メモ・提案を見る', () => openPanel('notes')), btn('わかった', () => { sc.conflicts = []; renderScript(); }, 'ghost'))));
  }
  if (sc.remoteChanged) {
    banners.push(h('div', { class: 'banner' },
      h('div', {}, 'GitHub でこの台本かメモが変わりました（AI の提案かもしれません）。'),
      h('div', { class: 'row' }, btn('読み込む', () => reloadScript(), 'primary'))));
  }
  if (sc.error) banners.push(h('div', { class: 'banner error' }, sc.error, h('div', { class: 'row' }, btn('閉じる', () => { sc.error = null; renderScript(); }, 'ghost'))));
  if (!AI_EDITS_DIRECTLY.has(stage) && stage) {
    banners.push(h('div', { class: 'hint stage-hint' }, `「${stage}」の段階：AI は台本を直接変えず、提案を出します。`));
  }

  const list = h('div', { class: 'blocks', id: 'blocks' }, sc.doc.blocks.map((b) => blockEl(b, A)));
  const panel = sc.panel ? panelEl(sc.panel, A) : null;
  fill(APP,
    h('header', { class: 'topbar' },
      btn('← 一覧', () => { location.hash = '#/'; }, 'ghost'),
      h('h1', { title: sc.doc.front.title || sc.id }, sc.doc.front.title || sc.id),
      saveBtn),
    h('div', { class: 'toolbar' },
      stageSel,
      h('span', { class: 'total', title: sc.timing ? '書き出した秒数と、変わった行の目安' : '文字数からの目安' },
        `尺 ${formatDuration(A.total)}${sc.timing ? '' : '（目安）'}`),
      timeInput,
      btn('構成', () => openPanel(sc.panel === 'outline' ? null : 'outline'), sc.panel === 'outline' ? 'chip on' : 'chip'),
      btn(`メモ・提案 ${notesCount}`, () => openPanel(sc.panel === 'notes' ? null : 'notes'), sc.panel === 'notes' ? 'chip on' : 'chip'),
      A.changed ? btn(`変わった行 ${A.changed}：確認した`, () => markSeen(), 'chip warn') : null,
      S.settings.repos.length > 1 ? h('span', { class: 'muted small repo-tag', title: sc.ctx.repo }, repoName(sc.ctx)) : null,
      h('details', { class: 'menu' }, h('summary', { class: 'btn chip' }, 'その他'),
        h('div', { class: 'menu-items' },
          btn('最新を読み込む', () => reloadScript()),
          btn('この台本の下書きを捨てる', () => discardDraft(), 'danger')))),
    h('div', { class: 'layout' + (panel ? ' with-panel panel-' + sc.panel : '') },
      h('main', { class: 'page script' }, banners, list,
        h('div', { class: 'row end' }, btn('＋ 最後に行を足す', () => insertAfter(sc.doc.blocks.length ? sc.doc.blocks[sc.doc.blocks.length - 1].id : null)))),
      panel),
    sc.saving ? h('div', { class: 'cover', role: 'status' }, h('span', {}, '保存しています…')) : null);
  if (sc.editing) {
    const ta = APP.querySelector('.editing textarea, .editing input');
    if (ta && !sc.keepFocus) ta.focus({ preventScroll: true });
  }
  window.scrollTo(0, scrollY);
}

function blockEl(b, A) {
  const sc = S.script;
  if (sc.editing === b.id) return editorEl(b);
  const cls = ['blk', 'kind-' + b.kind];
  if (b.kind === 'heading') cls.push('lv' + b.level);
  if (A.marks[b.id]) cls.push('mark-' + A.marks[b.id]);
  if (sc.flash === b.id) cls.push('flash');
  const c = A.counts[b.id];
  const t = sc.timing && sc.timing.lines && sc.timing.lines[b.id];
  const meta = h('div', { class: 'meta' },
    t ? h('span', { class: 'time' + (b.kind === 'line' && t.say !== b.text ? ' stale' : ''), title: b.kind === 'line' && t.say !== b.text ? '書き出したあとに文が変わった' : '動画の中の秒数' }, formatTime(t.t[0])) : null,
    b.kind === 'line' && b.text ? h('span', { class: 'dur' }, formatDuration(A.secs[b.id].sec)) : null,
    A.marks[b.id] === 'new' ? h('span', { class: 'badge new' }, '新しい') : null,
    A.marks[b.id] === 'changed' ? h('span', { class: 'badge changed' }, '変わった') : null,
    A.repeated.has(b.id) ? h('span', { class: 'badge warn', title: '同じ語尾が3行以上続いている' }, '語尾が続く') : null,
    b.kind === 'line' && b.text.length > LONG_LINE ? h('span', { class: 'badge warn', title: `${LONG_LINE}字を超えている` }, `長い ${b.text.length}字`) : null,
    c && c.prop ? h('button', { type: 'button', class: 'badge prop', onclick: (e) => { e.stopPropagation(); showNotesFor(b.id); } }, `提案 ${c.prop}`) : null,
    c && c.com ? h('button', { type: 'button', class: 'badge com', onclick: (e) => { e.stopPropagation(); showNotesFor(b.id); } }, `メモ ${c.com}`) : null);
  let content;
  if (b.kind === 'heading') content = h(b.level <= 2 ? 'h2' : 'h3', {}, b.text);
  else if (b.kind === 'direction') content = h('div', { class: 'dir' }, h('span', { class: 'tag' }, '演出'), b.text);
  else if (b.kind === 'note') content = h('div', { class: 'note' }, h('span', { class: 'tag' }, 'メモ'), b.text);
  else {
    content = h('div', {},
      b.speaker ? h('div', { class: 'speaker' }, b.speaker) : null,
      b.text ? ngTextEl(b.text, A.matchers) : h('div', { class: 'say silent' }, '（ナレーションなし）'),
      shownCaption(b) ? captionEl(shownCaption(b)) : (b.text ? h('div', { class: 'nocap' }, '字幕なし') : null));
  }
  return h('div', { class: cls.join(' '), dataset: { id: b.id }, tabindex: 0, role: 'button',
    onclick: () => openEditor(b.id), onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) openEditor(b.id); } },
  content, meta);
}

// ---------------------------------------------------------------- 行を直す
function openEditor(id) {
  const sc = S.script;
  if (sc.editing && sc.editing !== id) commitEditor();
  sc.editing = id;
  sc.keepFocus = false;
  renderScript();
  const el = APP.querySelector('.editing');
  if (el) el.scrollIntoView({ block: 'nearest' });
}

function readEditor() {
  const el = APP.querySelector('.editing');
  if (!el) return null;
  const kind = el.querySelector('[name=kind]').value;
  const id = el.dataset.id;
  if (kind === 'heading') return { id, kind, level: parseInt(el.querySelector('[name=level]').value, 10), text: el.querySelector('[name=text]').value.replace(/\s*\n\s*/g, ' ').trim() };
  if (kind === 'line') {
    const mode = el.querySelector('[name=capmode]').value;
    const cap = mode === 'same' ? null : mode === 'none' ? '' : el.querySelector('[name=cap]').value.replace(/／/g, '\n').replace(/\n+$/, '');
    const speaker = el.querySelector('[name=speaker]').value.replace(/\s+/g, ' ').trim();
    return { id, kind, text: el.querySelector('[name=say]').value.replace(/\s*\n\s*/g, '').trim(), cap: mode === 'custom' && !cap ? '' : cap, ...(speaker ? { speaker } : {}) };
  }
  return { id, kind, text: el.querySelector('[name=text]').value.replace(/\s*\n\s*/g, ' ').trim() };
}

/** 開いている行の直しを、操作として残す。 */
function commitEditor() {
  const sc = S.script;
  if (!sc || !sc.editing) return;
  const old = sc.doc.blocks.find((b) => b.id === sc.editing);
  const next = readEditor();
  sc.editing = null;
  if (!old || !next) return;
  const justAdded = sc.ops.some((o) => o.t === 'insert' && o.block.id === old.id && !o.src);
  if (justAdded && old.kind === 'line' && next.kind === 'line' && !next.text && !next.cap && !old.text && !old.cap) {
    // 足したまま何も書かなかった行は消す
    addOp({ t: 'delete', id: old.id, block: cloneBlock(old) });
    return;
  }
  if (!sameBlock(old, next)) addOp({ t: 'edit', id: old.id, from: cloneBlock(old), to: cloneBlock(next) });
}

function closeEditor() {
  commitEditor();
  renderScript();
}

function editorEl(b) {
  const sc = S.script;
  const kindSel = h('select', { name: 'kind', 'aria-label': '行の種類', onchange: () => rerenderEditor(readEditor()) },
    Object.entries(KIND_LABEL).map(([k, label]) => h('option', { value: k, selected: k === b.kind }, label)));
  const fields = [];
  const preview = h('div', { class: 'cap-preview' });
  const info = h('div', { class: 'muted small' });
  const updatePreview = () => {
    const nb = readEditor();
    if (!nb || nb.kind !== 'line') return;
    const shown = shownCaption(nb);
    fill(preview, shown ? captionEl(shown) : h('div', { class: 'nocap' }, '字幕なし'));
    const sec = nb.text ? nb.text.length / sc.A.cps + 0.2 : 0;
    const hits = [...new Set(highlight(nb.text, sc.A.matchers).filter((x) => x.ng).map((x) => x.ng))];
    fill(info, nb.text ? `${nb.text.length}字・約${sec.toFixed(1)}秒` : '',
      hits.length ? h('span', { class: 'ng-hint' }, `　NG：${hits.join('、')}`) : '');
    const capTa = APP.querySelector('.editing [name=cap]');
    if (capTa) capTa.closest('.capwrap').hidden = APP.querySelector('.editing [name=capmode]').value !== 'custom';
  };
  if (b.kind === 'heading') {
    fields.push(h('label', {}, '見出し'), h('input', { name: 'text', value: b.text }),
      h('label', {}, '大きさ'), h('select', { name: 'level' },
        h('option', { value: 2, selected: b.level <= 2 }, '章（##）'), h('option', { value: 3, selected: b.level >= 3 }, '節・FILE（###）')));
  } else if (b.kind === 'line') {
    const mode = b.cap === null || b.cap === undefined ? 'same' : b.cap === '' ? 'none' : 'custom';
    fields.push(
      h('label', {}, '話者（空ならナレーション）'),
      h('input', { name: 'speaker', value: b.speaker || '', list: 'speakers', placeholder: speakersOf(sc.doc).join('・') || '例：カセツ', autocomplete: 'off' }),
      h('datalist', { id: 'speakers' }, speakersOf(sc.doc).map((s) => h('option', { value: s }))),
      h('label', {}, 'セリフ（読ませる文。空なら無音）'),
      h('textarea', { name: 'say', rows: 2, oninput: updatePreview, value: b.text }),
      info,
      h('label', {}, '字幕（見せる文）'),
      h('select', { name: 'capmode', onchange: () => {
        const ta = APP.querySelector('.editing [name=cap]');
        if (ta && APP.querySelector('.editing [name=capmode]').value === 'custom' && !ta.value) ta.value = APP.querySelector('.editing [name=say]').value;
        updatePreview();
      } },
      h('option', { value: 'same', selected: mode === 'same' }, 'セリフと同じ'),
      h('option', { value: 'custom', selected: mode === 'custom' }, '別に書く'),
      h('option', { value: 'none', selected: mode === 'none' }, '字幕なし')),
      h('div', { class: 'capwrap', hidden: mode !== 'custom' },
        h('textarea', { name: 'cap', rows: 2, oninput: updatePreview, value: mode === 'custom' ? b.cap : '' }),
        h('div', { class: 'hint' }, '改行は「／」かそのまま改行。【 】で囲むと黄色。')),
      preview);
  } else {
    fields.push(h('label', {}, KIND_LABEL[b.kind]), h('textarea', { name: 'text', rows: 2, value: b.text }));
  }
  const commentBox = h('div', { class: 'comment-box', hidden: true });
  const el = h('div', { class: 'blk editing kind-' + b.kind, dataset: { id: b.id } },
    h('div', { class: 'row between' }, h('span', { class: 'muted small' }, `^${b.id}`), kindSel),
    fields,
    h('div', { class: 'row' },
      btn('閉じる', () => closeEditor(), 'primary'),
      btn('メモを付ける', () => showCommentBox(commentBox, b)),
      b.kind === 'line' ? btn('選んだ所を NG に', () => addNgFromSelection()) : null),
    commentBox,
    h('div', { class: 'row' },
      btn('↑', () => moveBlock(b.id, -1), '', { 'aria-label': '上へ' }),
      btn('↓', () => moveBlock(b.id, 1), '', { 'aria-label': '下へ' }),
      btn('下に行を足す', () => insertAfter(b.id)),
      btn('消す', () => deleteBlock(b.id), 'danger')));
  queueMicrotask(updatePreview);
  return el;
}

/** 話者の候補：front matter の speakers（「カセツ, 識」）と、台本で使っている話者。 */
function speakersOf(doc) {
  const listed = String(doc.front.speakers || '').split(/[,、，]/).map((s) => s.trim()).filter(Boolean);
  return [...new Set([...listed, ...doc.blocks.filter((b) => b.speaker).map((b) => b.speaker)])];
}

function rerenderEditor(nb) {
  // 種類を変えたときは、その種類の入力欄で開き直す（まだ操作にはしない）
  const el = APP.querySelector('.editing');
  if (!el) return;
  const conv = { id: nb.id, kind: nb.kind, text: nb.text || '' };
  if (nb.kind === 'heading') conv.level = 2;
  if (nb.kind === 'line') conv.cap = null;
  const fresh = editorEl(conv);
  el.replaceWith(fresh);
}

function selectionIn(name) {
  const ta = APP.querySelector(`.editing [name=${name}]`);
  if (!ta || ta.selectionStart === undefined) return '';
  return ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
}

function showCommentBox(box, b) {
  const quote = selectionIn(b.kind === 'line' ? 'say' : 'text');
  let tag = b.kind === 'line' ? '言い回し' : b.kind === 'heading' ? '構成' : 'その他';
  const body = h('textarea', { rows: 3, placeholder: '例：説明くさい。もっと短く／ここで間を置きたい' });
  const tagRow = h('div', { class: 'tags' });
  const drawTags = () => fill(tagRow, ...TAGS.map((t) => btn(t, () => { tag = t; drawTags(); }, t === tag ? 'chip on' : 'chip')));
  drawTags();
  box.hidden = false;
  fill(box,
    quote ? h('div', { class: 'quote' }, `「${quote}」について`) : h('div', { class: 'hint' }, '行の中の一部について書くときは、先にその部分を選んでから「メモを付ける」。'),
    tagRow, body,
    h('div', { class: 'row' },
      btn('付ける', () => {
        if (!body.value.trim()) return toast('メモを書いてください');
        S.script.keepFocus = true;
        commitEditor();
        const used = new Set(S.script.notes.items.map((n) => n.id));
        addNoteOp({ t: 'note-add', item: { id: newId(used), type: 'comment', line: b.id, ...(quote ? { quote } : {}), body: body.value.trim(), tag, status: 'open', by: 'me', at: nowIso() } });
        toast('メモを付けました。保存すると AI が読めます。');
        renderScript();
      }, 'primary'),
      btn('やめる', () => { box.hidden = true; }, 'ghost')));
  body.focus();
}

function addNgFromSelection() {
  const phrase = selectionIn('say').replace(/\s+/g, '');
  if (!phrase) return toast('NG にしたい言葉を、セリフの中で選んでから押してください。');
  const sc = S.script;
  if (sc.ng.includes(phrase)) return toast(`「${phrase}」はもう NG です。`);
  const reason = prompt(`「${phrase}」を NG の言い回しに足します。理由があれば（なくてもよい）`, '');
  if (reason === null) return;
  sc.ngAdds.push({ phrase, reason: reason.trim() });
  sc.ng.push(phrase);
  persistDraft();
  toast(`「${phrase}」を NG に足しました。保存すると AI の点検にも使われます。`);
  sc.keepFocus = true;
  const id = sc.editing;
  if (id) {
    // 直しを残して、同じ行を開いたままにする（すぐ言い換えられるように）
    commitEditor();
    sc.editing = id;
    renderScript();
  }
}

function insertAfter(afterId) {
  const sc = S.script;
  if (sc.editing) commitEditor();
  const used = new Set(sc.doc.blocks.map((b) => b.id));
  const block = { id: newId(used), kind: 'line', text: '', cap: null };
  addOp({ t: 'insert', after: afterId, block });
  sc.editing = block.id;
  renderScript();
  const el = APP.querySelector('.editing');
  if (el) el.scrollIntoView({ block: 'center' });
}

function deleteBlock(id) {
  const sc = S.script;
  const b = sc.doc.blocks.find((x) => x.id === id);
  if (!b) return;
  if (!confirm(`この${KIND_LABEL[b.kind]}を消しますか？\n\n${fragment([b]).slice(0, 80)}`)) return;
  sc.editing = null;
  addOp({ t: 'delete', id, block: cloneBlock(b) });
  renderScript();
}

function moveBlock(id, dir) {
  const sc = S.script;
  commitEditor();
  const blocks = sc.doc.blocks;
  const i = blocks.findIndex((b) => b.id === id);
  if (dir < 0 && i > 0) addOp({ t: 'move', id, after: i >= 2 ? blocks[i - 2].id : null });
  if (dir > 0 && i < blocks.length - 1) addOp({ t: 'move', id, after: blocks[i + 1].id });
  sc.editing = id;
  renderScript();
}

/** 見出しから、次の同じか上の見出しの手前までを [始め, 終わり) で返す。 */
function sectionRange(blocks, i) {
  const lv = blocks[i].level;
  for (let j = i + 1; j < blocks.length; j++) if (blocks[j].kind === 'heading' && blocks[j].level <= lv) return [i, j];
  return [i, blocks.length];
}

/** 節（見出しとその中の行）をまとめて、となりの節と入れ替える。 */
function moveSection(id, dir) {
  const sc = S.script;
  if (sc.editing) commitEditor();
  const blocks = sc.doc.blocks;
  const i = blocks.findIndex((b) => b.id === id);
  if (i < 0) return;
  const lv = blocks[i].level;
  const [s, e] = sectionRange(blocks, i);
  const ids = blocks.slice(s, e).map((b) => b.id);
  let after;
  if (dir < 0) {
    let p = -1;
    for (let j = s - 1; j >= 0; j--) if (blocks[j].kind === 'heading' && blocks[j].level <= lv) { p = j; break; }
    if (p < 0 || blocks[p].level < lv) return toast('これより上へは動かせません。');
    after = p > 0 ? blocks[p - 1].id : null;
  } else {
    if (e >= blocks.length || blocks[e].level !== lv) return toast('これより下へは動かせません。');
    const [, e2] = sectionRange(blocks, e);
    after = blocks[e2 - 1].id;
  }
  for (const x of ids) {
    addOp({ t: 'move', id: x, after });
    after = x;
  }
  renderScript();
}

function setFront(key, value) {
  const sc = S.script;
  const from = sc.doc.front[key];
  if (from === value) return;
  addOp({ t: 'front', key, from, to: value });
  renderScript();
}

// ---------------------------------------------------------------- 構成とメモの欄
function openPanel(name) {
  const sc = S.script;
  if (sc.editing) commitEditor();
  sc.panel = name;
  sc.filterLine = null;
  renderScript();
}

function showNotesFor(id) {
  const sc = S.script;
  if (sc.editing) commitEditor();
  sc.panel = 'notes';
  sc.filterLine = id;
  renderScript();
}

function scrollToBlock(id) {
  const sc = S.script;
  sc.flash = id;
  if (window.innerWidth < 1000) sc.panel = null;
  renderScript();
  const el = APP.querySelector(`.blk[data-id="${CSS.escape(id)}"]`);
  if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  setTimeout(() => { if (S.script === sc) sc.flash = null; }, 1600);
}

function panelEl(name, A) {
  const sc = S.script;
  const close = btn('閉じる', () => openPanel(null), 'ghost');
  if (name === 'outline') {
    const rows = [];
    const blocks = sc.doc.blocks;
    const heads = blocks.map((b, i) => (b.kind === 'heading' ? i : -1)).filter((i) => i >= 0);
    const firstHead = heads.length ? heads[0] : blocks.length;
    const sum = (from, to) => {
      let sec = 0; let lines = 0; let notes = 0;
      for (let k = from; k < to; k++) {
        const b = blocks[k];
        sec += A.secs[b.id].sec;
        if (b.kind === 'line') lines++;
        if (A.counts[b.id]) notes += A.counts[b.id].com + A.counts[b.id].prop;
      }
      return { sec, lines, notes };
    };
    if (firstHead > 0) {
      const s = sum(0, firstHead);
      rows.push(h('div', { class: 'ol-row lv2', onclick: () => scrollToBlock(blocks[0].id) },
        h('div', { class: 'ol-title' }, '（最初の見出しの前）'), h('div', { class: 'ol-meta' }, `${s.lines}行・${formatDuration(s.sec)}`)));
    }
    for (const i of heads) {
      const b = blocks[i];
      let end = blocks.length;
      for (const j of heads) if (j > i && blocks[j].level <= b.level) { end = j; break; }
      const s = sum(i, end);
      const t = sc.timing && sc.timing.lines && sc.timing.lines[b.id];
      rows.push(h('div', { class: 'ol-row lv' + b.level },
        h('div', { class: 'ol-title', onclick: () => scrollToBlock(b.id) }, b.text),
        h('div', { class: 'ol-meta' },
          t ? h('span', { class: 'time' }, formatTime(t.t[0])) : null,
          `${s.lines}行・${formatDuration(s.sec)}`,
          s.notes ? h('span', { class: 'badge com' }, `メモ・提案 ${s.notes}`) : null,
          btn('↑', () => moveSection(b.id, -1), 'mini', { 'aria-label': 'この節を上へ' }),
          btn('↓', () => moveSection(b.id, 1), 'mini', { 'aria-label': 'この節を下へ' }))));
    }
    return h('aside', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', {}, '構成'), close),
      h('p', { class: 'hint' }, `全体 ${formatDuration(A.total)}${sc.timing ? '' : '（文字数からの目安）'}。↑↓ で節ごと並べ替え。`),
      rows.length ? rows : h('p', { class: 'muted' }, '見出し（## や ###）がまだありません。行を開いて種類を「見出し」にできます。'));
  }
  // メモ・提案
  const order = new Map(sc.doc.blocks.map((b, i) => [b.id, i]));
  let items = sc.notes.items.filter((n) => n.type === 'comment' || n.status === 'pending');
  if (sc.filterLine) items = items.filter((n) => n.line === sc.filterLine);
  items.sort((a, b) => (order.get(a.line) ?? 1e9) - (order.get(b.line) ?? 1e9) || String(a.at).localeCompare(String(b.at)));
  return h('aside', { class: 'panel' },
    h('div', { class: 'panel-head' }, h('h2', {}, 'メモ・提案'), close),
    sc.filterLine ? h('div', { class: 'row' }, h('span', { class: 'muted small' }, 'この行のものだけ'), btn('すべて表示', () => { sc.filterLine = null; renderScript(); }, 'chip')) : null,
    items.length ? items.map((n) => (n.type === 'proposal' ? proposalEl(n) : commentEl(n)))
      : h('p', { class: 'muted' }, sc.filterLine ? 'この行には、まだありません。行を開いて「メモを付ける」。' : 'まだありません。行を開いて「メモを付ける」と、AI への頼みごとを残せます。'),
    h('p', { class: 'hint' }, 'メモを付けて保存したら、AI に「メモに対応して」と頼むと、AI が提案を出します。'));
}

function lineRef(id) {
  const b = S.script.doc.blocks.find((x) => x.id === id);
  if (!id) return h('div', { class: 'lineref muted' }, '台本全体');
  if (!b) return h('div', { class: 'lineref muted' }, `^${id}（台本にもうない行）`);
  return h('button', { type: 'button', class: 'lineref', onclick: () => scrollToBlock(id) },
    (b.kind === 'line' ? (b.text || '（ナレーションなし）') : `${KIND_LABEL[b.kind]}：${b.text}`).slice(0, 60));
}

function commentEl(n) {
  const status = n.status === 'open' ? 'AI の対応待ち' : n.status === 'answered' ? 'AI が答えた' : n.status;
  return h('div', { class: 'ncard comment' },
    h('div', { class: 'nhead' },
      h('span', { class: 'tag' }, n.tag || 'メモ'),
      h('span', { class: 'nstatus s-' + n.status }, status),
      h('span', { class: 'muted small' }, `${byName(n.by)}・${dateText(n.at)}`)),
    lineRef(n.line),
    n.quote ? h('div', { class: 'quote' }, `「${n.quote}」`) : null,
    h('div', { class: 'nbody' }, n.body),
    n.reply ? h('div', { class: 'reply' }, h('b', {}, `${byName(n.reply_by || 'AI')}：`), n.reply) : null,
    h('div', { class: 'row' },
      n.status === 'answered' ? btn('済み', () => doneComment(n), 'primary') : null,
      n.status === 'answered' ? btn('もう一度 AI に', () => { addNoteOp({ t: 'note-set', id: n.id, patch: { status: 'open' } }); renderScript(); }) : null,
      n.status === 'open' ? btn('取り消す', () => {
        if (!confirm('このメモを取り消しますか？')) return;
        addNoteOp({ t: 'note-remove', id: n.id, item: n });
        renderScript();
      }, 'ghost') : null));
}

function doneComment(n, silent = false) {
  const sc = S.script;
  addNoteOp({ t: 'note-remove', id: n.id, item: n });
  sc.logs.push({ at: nowIso(), script: sc.id, line: n.line, kind: 'comment-done', body: n.body, ...(n.quote ? { quote: n.quote } : {}), ...(n.tag ? { tag: n.tag } : {}), ...(n.reply ? { reply: n.reply } : {}) });
  persistDraft();
  if (!silent) renderScript();
}

function diffEl(before, after) {
  const parts = diffChars(before, after);
  return [
    h('div', { class: 'dline' }, h('span', { class: 'dlabel' }, 'いま'),
      h('span', { class: 'dtext' }, parts.filter((p) => p.op !== '+').map((p) => (p.op === '-' ? h('del', {}, p.text) : p.text)))),
    h('div', { class: 'dline' }, h('span', { class: 'dlabel' }, '案'),
      h('span', { class: 'dtext' }, parts.filter((p) => p.op !== '-').map((p) => (p.op === '+' ? h('ins', {}, p.text) : p.text)))),
  ];
}

function proposalEl(p) {
  const sc = S.script;
  const cur = sc.doc.blocks.find((b) => b.id === p.line);
  const curText = cur ? fragment([cur]) : null;
  const stale = (p.op === 'replace' || p.op === 'delete') && cur && p.before !== undefined && curText !== p.before;
  const opLabel = { replace: '差し替え', insert: 'この後ろに足す', delete: '消す' }[p.op] || p.op;
  const editBox = h('div', { class: 'edit-box', hidden: true });
  let body;
  if (p.op === 'replace') body = diffEl(curText ?? p.before ?? '', p.after || '');
  else if (p.op === 'insert') body = [h('div', { class: 'dline' }, h('span', { class: 'dlabel' }, '足す'), h('span', { class: 'dtext' }, h('ins', {}, p.after || '')))];
  else body = [h('div', { class: 'dline' }, h('span', { class: 'dlabel' }, '消す'), h('span', { class: 'dtext' }, h('del', {}, curText ?? p.before ?? '')))];
  const forComment = p.for ? sc.notes.items.find((n) => n.id === p.for) : null;
  return h('div', { class: 'ncard proposal' },
    h('div', { class: 'nhead' },
      h('span', { class: 'tag prop' }, `提案・${opLabel}`),
      h('span', { class: 'muted small' }, `${byName(p.by)}・${dateText(p.at)}`)),
    lineRef(p.line),
    forComment ? h('div', { class: 'muted small' }, `メモ「${forComment.body.slice(0, 40)}」への提案`) : null,
    h('div', { class: 'diff' }, body),
    p.reason ? h('div', { class: 'reason' }, p.reason) : null,
    stale ? h('div', { class: 'hint warn' }, 'この提案のあとに、この行は変わっています（「いま」が今の文）。') : null,
    !cur && p.op !== 'insert' ? h('div', { class: 'hint warn' }, 'この行はもう台本にありません。') : null,
    editBox,
    h('div', { class: 'row' },
      (cur || p.op === 'insert') ? btn('取り込む', () => acceptProposal(p), 'primary') : null,
      p.op !== 'delete' && (cur || p.op === 'insert') ? btn('直して取り込む', () => {
        editBox.hidden = false;
        const ta = h('textarea', { rows: 3, value: p.after || '' });
        fill(editBox,
          h('div', { class: 'hint' }, '1行目がセリフ。「字幕：」で始まる行が字幕（／で改行）。'),
          ta,
          h('div', { class: 'row' }, btn('これで取り込む', () => acceptProposal(p, ta.value), 'primary'), btn('やめる', () => { editBox.hidden = true; }, 'ghost')));
        ta.focus();
      }) : null,
      btn('却下', () => rejectProposal(p), 'ghost')));
}

function acceptProposal(p, edited) {
  const sc = S.script;
  if (sc.editing) commitEditor();
  const text = edited !== undefined ? edited : p.after;
  const cur = sc.doc.blocks.find((b) => b.id === p.line);
  const used = new Set(sc.doc.blocks.map((b) => b.id));
  let after = '';
  if (p.op === 'replace') {
    const blocks = parseFragment(text || '');
    if (!cur || !blocks.length) return toast('取り込めませんでした（文が空か、行がもうありません）。');
    const next = { ...blocks[0], id: cur.id };
    addOp({ t: 'edit', id: cur.id, from: cloneBlock(cur), to: cloneBlock(next), src: 'proposal' });
    // 2行以上あれば、後ろに足す
    let anchor = cur.id;
    for (const extra of blocks.slice(1)) {
      const block = { ...extra, id: newId(used) };
      addOp({ t: 'insert', after: anchor, block, src: 'proposal' });
      anchor = block.id;
    }
    after = fragment(blocks);
  } else if (p.op === 'insert') {
    const blocks = parseFragment(text || '');
    if (!blocks.length) return toast('取り込めませんでした（文が空です）。');
    let anchor = sc.doc.blocks.some((b) => b.id === p.line) ? p.line : (sc.doc.blocks.length ? sc.doc.blocks[sc.doc.blocks.length - 1].id : null);
    for (const nb of blocks) {
      const block = { ...nb, id: newId(used) };
      addOp({ t: 'insert', after: anchor, block, src: 'proposal' });
      anchor = block.id;
    }
    after = fragment(blocks);
  } else if (p.op === 'delete') {
    if (!cur) return toast('この行はもうありません。');
    addOp({ t: 'delete', id: cur.id, block: cloneBlock(cur), src: 'proposal' });
  }
  const forComment = p.for ? sc.notes.items.find((n) => n.id === p.for) : null;
  sc.logs.push({
    at: nowIso(), script: sc.id, line: p.line,
    kind: edited !== undefined && edited !== p.after ? 'accept-edited' : 'accept',
    ...(cur ? { before: fragment([cur]) } : {}), ...(after ? { after } : {}),
    ...(edited !== undefined && edited !== p.after ? { proposed: p.after } : {}),
    by: p.by, ...(p.reason ? { reason: p.reason } : {}), ...(forComment ? { comment: forComment.body } : {}),
  });
  addNoteOp({ t: 'note-remove', id: p.id, item: p });
  if (forComment && !sc.notes.items.some((n) => n.type === 'proposal' && n.for === forComment.id && n.status === 'pending')) {
    doneComment(forComment, true);
  }
  toast('取り込みました。保存すると記録されます。');
  renderScript();
}

function rejectProposal(p) {
  const sc = S.script;
  const forComment = p.for ? sc.notes.items.find((n) => n.id === p.for) : null;
  sc.logs.push({
    at: nowIso(), script: sc.id, line: p.line, kind: 'reject', op: p.op,
    ...(p.before !== undefined ? { before: p.before } : {}), ...(p.after !== undefined ? { after: p.after } : {}),
    by: p.by, ...(p.reason ? { reason: p.reason } : {}), ...(forComment ? { comment: forComment.body } : {}),
  });
  addNoteOp({ t: 'note-remove', id: p.id, item: p });
  toast('却下しました。断った案も記録され、AI の手本になります。');
  renderScript();
}

// ---------------------------------------------------------------- 秒数・確認・読み直し
function goTime(value) {
  const sc = S.script;
  if (!value.trim() || value === sc.lastJump) return;
  sc.lastJump = value;
  jumpToTime(value);
}

function jumpToTime(value) {
  const sc = S.script;
  const t = parseTime(value);
  if (t === null) return toast('「1:23」や「83」の形で入れてください。');
  if (!sc.timing) return toast('まだ書き出しの秒数がありません（AI が動画にすると出ます）。');
  const id = lineAtTime(sc.timing, t);
  if (!id || !sc.doc.blocks.some((b) => b.id === id)) return toast('その秒数の行が見つかりませんでした。');
  scrollToBlock(id);
}

function markSeen() {
  const sc = S.script;
  sc.seen = fingerprints(sc.doc);
  store.saveSeen(repoKey(sc.ctx), sc.id, sc.seen);
  renderScript();
}

async function reloadScript() {
  const sc = S.script;
  if (sc.editing) commitEditor();
  try {
    const latest = await loadLatest(sc.ctx, sc.id);
    if (S.script !== sc) return;
    const keep = { panel: sc.panel };
    setupScript(sc.ctx, sc.id, latest, store.loadDraft(repoKey(sc.ctx), branch(sc.ctx), sc.id));
    S.script.panel = keep.panel;
    renderScript();
    toast('最新を読み込みました。');
  } catch (e) {
    if (S.script !== sc) return;
    sc.error = errorText(e);
    renderScript();
  }
}

function discardDraft() {
  const sc = S.script;
  if (!pendingCount() && !sc.logs.length) return toast('保存していない直しはありません。');
  if (!confirm('保存していない直し・メモ・提案の答えを、すべて捨てますか？（元に戻せません）')) return;
  store.clearDraft(repoKey(sc.ctx), branch(sc.ctx), sc.id);
  S.script = null;
  openScript(sc.ctx, sc.id);
}

async function fixIds() {
  const sc = S.script;
  if (pendingCount()) return toast('先に保存してから番号を振ってください。');
  try {
    const snap = await gh(sc.ctx).snapshot(branch(sc.ctx));
    const p = paths(sc.ctx, sc.id);
    const md = await readFile(snap, p.md, sc.ctx);
    const doc = parse(md);
    const n = assignIds(doc);
    if (n) await gh(sc.ctx).commit({ branch: branch(sc.ctx), parent: snap.head, files: [{ path: p.md, content: serialize(doc) }], message: `台本アプリ：${sc.id} の行に番号を振る` });
    toast(`${n} 行に番号を振りました。`);
    if (S.script !== sc) return;
    S.script = null;
    openScript(sc.ctx, sc.id);
  } catch (e) {
    if (S.script !== sc) return;
    sc.error = errorText(e);
    renderScript();
  }
}

// ---------------------------------------------------------------- 保存
async function save() {
  const sc = S.script;
  if (!sc || sc.saving) return;
  if (sc.editing) commitEditor();
  if (!pendingCount() && !sc.logs.length) return renderScript();
  sc.saving = true;
  sc.error = null;
  renderScript();
  const p = paths(sc.ctx, sc.id);
  const at = nowIso();
  try {
    let result = null;
    for (let attempt = 0; attempt < 4 && !result; attempt++) {
      const snap = await gh(sc.ctx).snapshot(branch(sc.ctx));
      const latestMd = await readFile(snap, p.md, sc.ctx);
      if (latestMd === null) throw new Error('台本が GitHub で消されていました。直しはこの端末に残っています。');
      const latestNotes = (await readFile(snap, p.notes, sc.ctx)) || '';
      let doc = sc.doc;
      let notes = sc.notes;
      let ops = sc.ops;
      let conflicts = [];
      if (latestMd !== sc.base.md || latestNotes !== sc.base.notes) {
        const r = replay(parse(latestMd), sc.ops);
        const rn = replayNotes(parseNotes(latestNotes), sc.noteOps);
        doc = r.doc;
        notes = rn.notes;
        ops = r.ops;
        conflicts = r.conflicts;
        const used = new Set(notes.items.map((n) => n.id));
        notes.items.push(...conflictNotes(conflicts, used, at));
      }
      const files = [];
      const md = serialize(doc);
      if (md !== latestMd) files.push({ path: p.md, content: md });
      const notesText = notes.items.length || (await hasFile(snap, p.notes, sc.ctx)) ? serializeNotes(notes) : '';
      if (notesText && notesText !== latestNotes) files.push({ path: p.notes, content: notesText });
      const logs = [...editLog(ops, sc.id, at), ...sc.logs];
      const cf = conf(sc.ctx);
      if (logs.length) {
        const logPath = `${cf.edits}/${monthKey()}.jsonl`;
        const old = (await readFile(snap, logPath, sc.ctx)) || '';
        files.push({ path: logPath, content: (old && !old.endsWith('\n') ? old + '\n' : old) + logs.map((l) => JSON.stringify(l)).join('\n') + '\n' });
      }
      if (sc.ngAdds.length) {
        let guide = (await readFile(snap, cf.guide, sc.ctx)) || '';
        const before = guide;
        for (const a of sc.ngAdds) guide = addNg(guide, a.phrase, a.reason);
        if (guide !== before) files.push({ path: cf.guide, content: guide });
      }
      if (!files.length) {
        result = { head: snap.head, md: latestMd, notes: latestNotes, doc, notesObj: notes, conflicts, nothing: true };
        break;
      }
      const parts = [];
      const nEdit = ops.filter((o) => !o.src && o.t !== 'front').length;
      if (nEdit) parts.push(`直し ${nEdit}`);
      const nCom = sc.noteOps.filter((o) => o.t === 'note-add' && o.item.type === 'comment').length;
      if (nCom) parts.push(`メモ ${nCom}`);
      const nAns = sc.logs.filter((l) => /^(accept|reject)/.test(l.kind)).length;
      if (nAns) parts.push(`提案の答え ${nAns}`);
      if (sc.ngAdds.length) parts.push(`NG ${sc.ngAdds.length}`);
      const st = ops.find((o) => o.t === 'front' && o.key === 'stage');
      if (st) parts.push(`段階→${st.to}`);
      const message = `台本アプリ：${sc.id}（${parts.join('・') || '保存'}）`;
      try {
        const head = await gh(sc.ctx).commit({ branch: branch(sc.ctx), parent: snap.head, files, message });
        result = { head, md, notes: notesText || latestNotes, doc, notesObj: notes, conflicts };
        for (const f of files) {
          if (f.content !== null) store.blobCache.set(await gitBlobSha(f.content), f.content);
        }
      } catch (e) {
        if (!(e instanceof RefMoved)) throw e;
      }
    }
    if (!result) throw new Error('何度か試しましたが、ほかの保存と重なって保存できませんでした。少し待ってから、もう一度。');
    // 自分で直した行は「変わった行」の印を付けない
    const touched = new Set(sc.ops.map((o) => o.id || (o.block && o.block.id)));
    const fp = fingerprints(parse(result.md));
    for (const id of touched) if (fp[id] !== undefined) sc.seen[id] = fp[id];
    store.saveSeen(repoKey(sc.ctx), sc.id, sc.seen);
    sc.base = { head: result.head, md: result.md, notes: result.notes };
    sc.doc = parse(result.md);
    sc.notes = result.notesObj;
    sc.ops = [];
    sc.noteOps = [];
    sc.logs = [];
    sc.ngAdds = [];
    sc.conflicts = result.conflicts;
    sc.remoteChanged = false;
    store.clearDraft(repoKey(sc.ctx), branch(sc.ctx), sc.id);
    S.snaps.delete(sc.ctx.repo);
    toast(result.nothing ? '変わった所はありませんでした。' : result.conflicts.length ? '保存しました（重なった所があります。上の知らせを見てください）。' : '保存しました。');
  } catch (e) {
    sc.error = errorText(e);
  } finally {
    sc.saving = false;
    renderScript();
  }
}

// ---------------------------------------------------------------- GitHub の変更に気づく
async function pollRemote() {
  const sc = S.script;
  if (!sc || !sc.loaded || sc.saving || sc.remoteChanged || document.hidden) return;
  try {
    const head = await gh(sc.ctx).headSha(branch(sc.ctx));
    if (head === sc.base.head) return;
    const snap = await gh(sc.ctx).snapshot(branch(sc.ctx));
    const p = paths(sc.ctx, sc.id);
    const [md, notes, timing] = await Promise.all([readFile(snap, p.md, sc.ctx), readFile(snap, p.notes, sc.ctx), readFile(snap, p.timing, sc.ctx)]);
    if (S.script !== sc) return;
    let newTiming = null;
    try { newTiming = timing ? JSON.parse(timing) : null; } catch { newTiming = null; }
    const timingChanged = newTiming && JSON.stringify(newTiming) !== JSON.stringify(sc.timing);
    if (md !== sc.base.md || (notes || '') !== sc.base.notes) {
      sc.remoteChanged = true;
      if (!sc.editing) renderScript(); // 入力中は描き直さない（次に描くときに知らせが出る）
    } else {
      sc.base.head = head;
      if (timingChanged) {
        sc.timing = newTiming;
        if (!sc.editing) renderScript();
      }
    }
  } catch { /* 電波がないときは次の機会に */ }
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) pollRemote(); });
setInterval(pollRemote, 90000);

window.addEventListener('beforeunload', (e) => {
  const sc = S.script;
  if (sc && sc.editing) {
    commitEditor();
  }
  if (sc && sc.loaded && pendingCount()) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// ---------------------------------------------------------------- はじめ
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
route();
