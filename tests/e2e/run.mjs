// 画面のテスト：本物のブラウザ（Chromium）でアプリを開き、GitHub の代わりにメモリの中の偽物とやりとりする。
//   npm run e2e                 … テストだけ
//   SHOTS=写真のフォルダ npm run e2e … 画面の写真も撮る
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { FakeGitHub } from './fake-github.mjs';
import { repoFiles } from './demo.mjs';

// playwright は、入っている所から読む（npm i -D playwright でも、全体に入れたものでも）
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SHOTS = process.env.SHOTS || '';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const month = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; })();

let failures = 0;
let passes = 0;
function check(cond, msg) {
  if (cond) {
    passes++;
    console.log(`  ok  ${msg}`);
  } else {
    failures++;
    console.log(`  NG  ${msg}`);
  }
}

function serve() {
  const server = http.createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    const file = join(ROOT, path.endsWith('/') ? path + 'index.html' : path);
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end('not found');
    }
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

/** 偽の GitHub を、リポジトリ（/repos/持ち主/名前）ごとに振り分ける。知らないリポジトリは、本物と同じく 404。 */
function githubFor(fakes) {
  return (method, url, body, headers) => {
    if (headers.authorization !== 'Bearer test-token') return { status: 401, body: { message: 'Bad credentials' } };
    const path = decodeURIComponent(new URL(url).pathname).toLowerCase();
    const fake = fakes.find((f) => path === `/repos/${f.owner}/${f.repo}` || path.startsWith(`/repos/${f.owner}/${f.repo}/`));
    return fake ? fake.handle(method, url, body, headers) : { status: 404, body: { message: 'Not Found' } };
  };
}

async function open(browser, fakes, url, options = {}) {
  const ctx = await browser.newContext({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo', ...options });
  const github = githubFor(fakes);
  await ctx.route('https://api.github.com/**', async (route) => {
    const req = route.request();
    const data = req.postData();
    const r = github(req.method(), req.url(), data ? JSON.parse(data) : null, req.headers());
    await route.fulfill({ status: r.status, contentType: 'application/json; charset=utf-8', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(r.body) });
  });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
  page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'テストで足した' : undefined));
  await page.goto(url);
  return { ctx, page };
}

async function shot(page, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, name + '.png') });
}

const saveBtn = (page) => page.locator('#save-btn');
async function save(page) {
  await saveBtn(page).click();
  await page.waitForFunction(() => {
    const b = document.querySelector('#save-btn');
    return b && b.textContent === '保存済み';
  }, null, { timeout: 5000 });
}
async function editLine(page, id, text) {
  await page.locator(`.blk[data-id="${id}"]`).click();
  await page.locator('.editing [name=say]').fill(text);
  await page.locator('.editing').getByRole('button', { name: '閉じる', exact: true }).click();
}
async function select(page, name, phrase) {
  await page.locator(`.editing [name=${name}]`).evaluate((ta, s) => {
    const i = ta.value.indexOf(s);
    ta.focus();
    ta.setSelectionRange(i, i + s.length);
  }, phrase);
}
const notesOf = (fake) => JSON.parse(fake.read('scripts/demo01.notes.json') || '{"items":[]}').items;
const logOf = (fake) => (fake.read(`voice/edits/${month}.jsonl`) || '').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));

async function main() {
  const server = await serve();
  const url = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const fake = new FakeGitHub({ files: repoFiles() });
  // 2つ目の動画のリポジトリ：台本はまだない（ほかの AI が作った動画）。既定の枝は master
  const fake2 = new FakeGitHub({ repo: 'shorts', branch: 'master', files: { 'README.md': '# ショート\n', 'pipeline/make.py': 'print("render")\n' } });
  const fakes = [fake, fake2];
  const phone = { ...devices['iPhone 13'], defaultBrowserType: undefined };
  let errors = [];
  const sec = (page, repo) => page.locator(`.repo-sec[data-repo="${repo}"]`);
  const settingsOf = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('daihon.settings')));

  // ------------------------------------------------------------ 1. 設定と一覧（スマホ）
  console.log('1. 設定と一覧（スマホ）');
  let { ctx, page } = await open(browser, fakes, url, phone);
  await page.locator('#f-token').fill('bad-token');
  await page.locator('#f-repo').fill('https://github.com/me/videos');
  await page.getByRole('button', { name: '足す', exact: true }).click();
  await page.getByText('鍵（トークン）が使えません').waitFor();
  check(true, 'まちがった鍵では、わかる言葉で断る');
  await shot(page, 'phone-0-settings');
  await page.locator('#f-token').fill('test-token');
  await page.getByRole('button', { name: '足す', exact: true }).click();
  await page.locator('.repo-row', { hasText: 'me/videos' }).waitFor();
  check(await page.locator('#f-repo').inputValue() === '', '足したら、入れる欄が空になる');
  await page.locator('#f-repo').fill('me/nope');
  await page.locator('#f-repo').press('Enter');
  await page.getByText('「me/nope」：リポジトリかファイルが見つかりません').waitFor();
  check(await page.locator('.repo-row').count() === 1, '鍵で選んでいないリポジトリは足さずに、理由を出す');
  await page.locator('#f-repo').fill('ME/Videos');
  await page.locator('#f-repo').press('Enter');
  await page.getByText('そのリポジトリはもう入っています').waitFor();
  check(true, '同じリポジトリは（大文字・小文字がちがっても）二重に足さない');
  await page.locator('#f-repo').fill('git@github.com:me/shorts.git');
  await page.locator('#f-repo').press('Enter');
  await page.locator('.repo-row', { hasText: 'me/shorts' }).waitFor();
  check((await page.locator('.repo-row', { hasText: 'me/shorts' }).textContent()).includes('枝：master'), 'リポジトリごとに既定の枝を入れる（shorts は master）');
  await shot(page, 'phone-0-settings-repos');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await sec(page, 'me/videos').locator('.script-card').first().waitFor();
  await sec(page, 'me/shorts').locator('.empty').waitFor();
  const cards = await sec(page, 'me/videos').locator('.script-card .sc-title').allTextContents();
  check(cards.length === 2 && !cards.some((t) => /README/.test(t)), `一覧に台本が2本（README は出ない）：${cards.join('／')}`);
  check(cards[0].includes('海辺'), '構成の段階の台本が先に並ぶ');
  check((await sec(page, 'me/shorts').locator('.empty').textContent()).includes('kit/SETUP.md'), '台本のないリポジトリには、AI への頼み方を出す');
  const settings = await settingsOf(page);
  check(settings.token === 'test-token' && settings.repos.length === 2 && !('repo' in settings), '設定は「鍵1つ＋リポジトリの一覧」の形で残る');
  check(settings.repos[0].repo === 'me/videos' && settings.repos[0].branch === 'main' && settings.repos[1].repo === 'me/shorts' && settings.repos[1].branch === 'master',
    'URL や「git@…」を「持ち主/名前」に直し、それぞれの既定の枝を入れる');
  check(!/null|undefined/.test(await page.locator('body').innerText()), '一覧に「null」などの字が出ない');
  await shot(page, 'phone-1-list');

  // 台本のないリポジトリに、台本帳の道具を入れる（AI がネットにつながらなくても済むように、アプリから入れる）
  console.log('1b. 台本帳の道具を入れる');
  const kitFiles = ['daihon.json', 'daihon/daihon.py', 'daihon/RULES.md', 'daihon/SETUP.md', 'daihon/guide.md', 'daihon/edits/README.md'];
  check(await page.locator('.repo-head .badge.warn').count() === 0, '非公開のリポジトリには「公開」の印を出さない');
  check(await sec(page, 'me/shorts').getByText('アプリで入れずに、AI に頼む').count() === 1, '入れる前は、AI に頼むやり方も出す（たたんで）');
  await sec(page, 'me/shorts').getByRole('button', { name: '台本帳の道具を入れる' }).click();
  await page.locator('dialog .kit-files').waitFor();
  check((await page.locator('dialog .kit-files li').allTextContents()).join(',') === kitFiles.join(','), '入れる前に、足すファイルを見せる');
  await shot(page, 'phone-1b-kit');
  const shortsBefore = fake2.messages().length;
  await page.locator('dialog').getByRole('button', { name: '入れる', exact: true }).click();
  await sec(page, 'me/shorts').getByText('道具は入っています').waitFor();
  const kitRead = (name) => readFile(join(ROOT, 'kit', name), 'utf8');
  check(fake2.read('daihon/daihon.py', 'master') === await kitRead('daihon.py') && fake2.read('daihon/RULES.md', 'master') === await kitRead('RULES.md')
    && fake2.read('daihon/edits/README.md', 'master') === await kitRead('templates/edits-README.md'), '道具（kit/）のファイルが、そのまま入る');
  check(JSON.parse(fake2.read('daihon.json', 'master')).folder === 'daihon/scripts', 'daihon.json で、台本の場所を daihon/scripts/ にする');
  check(fake2.messages().length === shortsBefore + 1 && fake2.messages()[0] === '台本帳：道具を入れる（daihon/）', `1回の commit で入れる：${fake2.messages()[0]}`);
  check(fake2.read('pipeline/make.py', 'master') === 'print("render")\n' && fake2.read('README.md', 'master') === '# ショート\n', 'ほかのファイルには触らない');
  check((await sec(page, 'me/shorts').locator('.ask-text').textContent()).includes('daihon/SETUP.md'), '入れたあとは、AI への頼み方を出す');
  check((await sec(page, 'me/shorts').locator('.empty').textContent()).includes('daihon/scripts/'), '台本の場所は daihon.json のとおり');
  await shot(page, 'phone-1c-kit-done');

  // ------------------------------------------------------------ 2. 台本を開く
  console.log('2. 台本を開く');
  await page.getByText('見本：山の上の三つの光').click();
  await page.locator('.blk[data-id="l001"]').waitFor();
  check(new URL(page.url()).hash === '#/s/me/videos/demo01', `台本の場所に、リポジトリの名前が入る：${new URL(page.url()).hash}`);
  check((await page.locator('.repo-tag').textContent()) === 'videos', 'リポジトリが2つ以上なら、どのリポジトリの台本か出す');
  check(await page.locator('mark.ng').count() === 4, 'NG の言い回しに印（4か所）');
  check((await page.locator('.blk[data-id="l001"] .cap .hl').textContent()) === '三つの光', '字幕の【 】を黄色で見せる');
  check(await page.locator('.blk[data-id="l008"] .nocap').count() === 1, '字幕なしの行は「字幕なし」');
  check((await page.locator('.blk[data-id="l001"] .time').textContent()) === '0:02', '書き出した秒数を行に出す');
  check(/尺 2\d秒/.test(await page.locator('.total').textContent()), `尺の合計：${await page.locator('.total').textContent()}`);
  check(await page.locator('.stage-hint').count() === 1, '推敲の段階は「AI は提案を出す」と知らせる');
  check(!/null|undefined/.test(await page.locator('body').innerText()), '台本の画面に「null」などの字が出ない');
  await shot(page, 'phone-2-script');

  // ------------------------------------------------------------ 3. 直す → 下書きが残る → 保存
  console.log('3. 直す・下書き・保存');
  await page.locator('.blk[data-id="l002"]').click();
  await shot(page, 'phone-3-editor');
  await page.locator('.editing [name=say]').fill('見た人は、十人をこえています。');
  check((await page.locator('.editing .muted.small').last().textContent()).includes('15字'), '入力中に字数と秒数の目安が出る');
  await page.locator('.editing').getByRole('button', { name: '閉じる', exact: true }).click();
  check((await saveBtn(page).textContent()) === '保存（1）', '保存していない直しの数が出る');
  await page.reload();
  await page.locator('.blk[data-id="l002"]').waitFor();
  check((await page.locator('.blk[data-id="l002"] .say').textContent()) === '見た人は、十人をこえています。', '読み直しても下書きが残る');
  check((await saveBtn(page).textContent()) === '保存（1）', '読み直しても保存ボタンに数が残る');
  await save(page);
  check(fake.read('scripts/demo01.md').includes('見た人は、十人をこえています。 ^l002'), 'GitHub の台本が、番号そのままで直った');
  check(fake.read('scripts/demo01.md').split('\n').length === (await import('./demo.mjs')).DEMO_MD.split('\n').length, 'ほかの行は変わらない');
  let log = logOf(fake);
  check(log.length === 1 && log[0].kind === 'edit' && log[0].before === '目撃した人は、十人を超えています。', '直しの記録（voice/edits）に前と後が残る');
  check(fake.messages()[0] === '台本アプリ：demo01（直し 1）', `commit の説明：${fake.messages()[0]}`);
  check(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('draft.')).length) === 0, '保存したら下書きを消す');

  // ------------------------------------------------------------ 4. 一部を選んでメモ
  console.log('4. メモを付ける');
  await page.locator('.blk[data-id="l003"]').click();
  await select(page, 'say', 'ゆっくりと');
  await page.locator('.editing').getByRole('button', { name: 'メモを付ける' }).click();
  check((await page.locator('.comment-box .quote').textContent()) === '「ゆっくりと」について', '選んだ所がメモに入る');
  await page.locator('.comment-box').getByRole('button', { name: '演出' }).click();
  await page.locator('.comment-box textarea').fill('ここで間を置きたい。もっと短く');
  await page.locator('.comment-box').getByRole('button', { name: '付ける' }).click();
  await save(page);
  let notes = notesOf(fake);
  check(notes.length === 1 && notes[0].type === 'comment' && notes[0].quote === 'ゆっくりと' && notes[0].tag === '演出' && notes[0].status === 'open' && notes[0].line === 'l003', 'メモが notes.json に入る（行・選んだ所・種類）');
  check(fake.read('scripts/demo01.notes.json').startsWith('{\n "version": 1,\n "items": [\n'), 'notes.json は daihon.py と同じ書き方');
  const commentId = notes[0].id;

  // ------------------------------------------------------------ 5. AI の提案が届く → 取り込む
  console.log('5. AI の提案を取り込む');
  notes[0] = { ...notes[0], status: 'answered', reply: '短くして、後ろに間を置く案を出しました。', reply_by: 'codex' };
  notes.push({ id: 'pr01', type: 'proposal', op: 'replace', line: 'l003', before: '光は、ゆっくりと形を変えていきました。', after: '光は、形を変えていった。', reason: '短く', status: 'pending', by: 'codex', at: '2026-01-01T10:00:00+09:00', for: commentId });
  notes.push({ id: 'pr02', type: 'proposal', op: 'insert', line: 'l003', after: '〔演出〕間（1秒）', reason: '間を置く', status: 'pending', by: 'codex', at: '2026-01-01T10:00:01+09:00', for: commentId });
  notes.push({ id: 'pr03', type: 'proposal', op: 'replace', line: 'l008', before: '三つの光、いかがでしたでしょうか。\n字幕：（なし）', after: 'あなたは、どう見ましたか。\n字幕：（なし）', reason: '決まり文句をやめる', status: 'pending', by: 'claude', at: '2026-01-01T10:00:02+09:00' });
  fake.push({ 'scripts/demo01.notes.json': JSON.stringify({ version: 1, items: notes }, null, 1) + '\n' }, 'AI の提案');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.getByText('GitHub でこの台本かメモが変わりました').waitFor();
  check(true, 'GitHub の変更に気づいて知らせる');
  await page.getByRole('button', { name: '読み込む', exact: true }).click();
  await page.locator('.blk[data-id="l003"] .badge.prop').waitFor();
  check((await page.locator('.blk[data-id="l003"] .badge.prop').textContent()) === '提案 2', '行に提案の数が出る');
  await page.locator('.blk[data-id="l003"] .badge.prop').click();
  await page.locator('.ncard.proposal').first().waitFor();
  check(await page.locator('.ncard.proposal').count() === 2, 'その行の提案だけを出す');
  check(await page.locator('.ncard.comment .reply').count() === 1, 'AI の返事も出る');
  check((await page.locator('.ncard.proposal del').first().textContent()) === 'ゆっくりと', '消える所に取り消し線');
  await shot(page, 'phone-4-proposals');
  await page.locator('.ncard.proposal').first().getByRole('button', { name: '取り込む', exact: true }).click();
  await page.locator('.ncard.proposal').first().getByRole('button', { name: '取り込む', exact: true }).click();
  check(await page.locator('.ncard.comment').count() === 0, '提案をすべて答えたら、もとのメモは「済み」になる');
  await page.locator('.panel').getByRole('button', { name: 'すべて表示' }).click();
  await page.locator('.ncard.proposal').getByRole('button', { name: '却下' }).click();
  await page.locator('.panel').getByRole('button', { name: '閉じる', exact: true }).click();
  await save(page);
  const md5 = fake.read('scripts/demo01.md');
  check(md5.includes('光は、形を変えていった。 ^l003\n〔演出〕間（1秒） ^'), '提案の差し替えと、足す提案が台本に入る');
  check(md5.includes('三つの光、いかがでしたでしょうか。'), '却下した提案は入らない');
  notes = notesOf(fake);
  check(notes.length === 0, '答えた提案とメモは notes.json から消える');
  log = logOf(fake);
  const kinds = log.slice(1).map((l) => l.kind);
  check(JSON.stringify(kinds) === JSON.stringify(['accept', 'accept', 'comment-done', 'reject']), `取り込み・却下・済みを記録：${kinds.join(',')}`);
  check(log.find((l) => l.kind === 'reject').after.startsWith('あなたは、どう見ましたか。'), '却下した案も記録に残る（AI の手本）');
  check(log.find((l) => l.kind === 'accept').comment === 'ここで間を置きたい。もっと短く', '取り込みの記録に、もとのメモが付く');

  // ------------------------------------------------------------ 6. 同じ行を AI と同時に直した
  console.log('6. 同じ行が同時に変わったとき');
  await editLine(page, 'l005', '撮られたのは、夜の九時すぎ。');
  fake.push({ 'scripts/demo01.md': fake.read('scripts/demo01.md').replace('撮影されたのは、午後九時すぎ。', '撮影は、午後九時すぎでした。').replace('目撃', '目撃') }, 'AI の直し');
  await save(page);
  await page.getByText('同じ所が変わっていました').waitFor();
  check(fake.read('scripts/demo01.md').includes('撮られたのは、夜の九時すぎ。 ^l005'), 'あなたの文を残す');
  notes = notesOf(fake);
  check(notes.length === 1 && notes[0].by === '同時の変更' && notes[0].after === '撮影は、午後九時すぎでした。', '相手の文は提案として残る（消えない）');
  await page.getByRole('button', { name: 'わかった' }).click();

  // ------------------------------------------------------------ 7. 保存の途中でほかの保存が入った
  console.log('7. 保存が重なったとき');
  await editLine(page, 'l007', '光の正体は、まだわかっていません。');
  fake.failNextPatch = 1;
  await save(page);
  const msgs = fake.messages();
  check(msgs[0] === '台本アプリ：demo01（直し 1）' && msgs[1] === '割り込み', 'やり直して、ほかの保存のあとに保存する');
  check(fake.read('scripts/demo01.md').includes('まだわかっていません。 ^l007'), '直しは失われない');

  // ------------------------------------------------------------ 8. NG を足す・行を足す・動かす・消す・段階
  console.log('8. NG・行の追加・並べ替え・削除・段階');
  await page.locator('.blk[data-id="l001"]').click();
  await select(page, 'say', 'ある夜');
  await page.locator('.editing').getByRole('button', { name: '選んだ所を NG に' }).click();
  await page.locator('.editing').getByRole('button', { name: '閉じる', exact: true }).click();
  check(await page.locator('.blk[data-id="l001"] mark.ng').count() === 1, '足した NG にすぐ印が付く');
  await page.locator('.blk[data-id="l001"]').click();
  await page.locator('.editing').getByRole('button', { name: '下に行を足す' }).click();
  await page.locator('.editing [name=say]').fill('足した行です。');
  await page.locator('.editing [name=capmode]').selectOption('custom');
  await page.locator('.editing [name=cap]').fill('足した／【行】');
  check((await page.locator('.editing .cap-preview .hl').textContent()) === '行', '字幕の見え方をその場で見せる');
  await page.locator('.editing').getByRole('button', { name: '下へ', exact: true }).click();
  await page.locator('.editing').getByRole('button', { name: '閉じる', exact: true }).click();
  await page.locator('.blk[data-id="n001"]').click();
  await page.locator('.editing').getByRole('button', { name: '消す' }).click();
  await page.locator('.blk[data-id="l005"]').click();
  await page.locator('.editing [name=speaker]').fill('識');
  await page.locator('.editing').getByRole('button', { name: '閉じる', exact: true }).click();
  check((await page.locator('.blk[data-id="l005"] .speaker').textContent()) === '識' && (await page.locator('.blk[data-id="l005"] .say').textContent()) === '撮られたのは、夜の九時すぎ。', '話者を付けられる（読む文には入らない）');
  await page.locator('.stage-select').selectOption('確定');
  await page.locator('.blk[data-id="l004"]').click();
  await page.locator('.editing').getByRole('button', { name: '下に行を足す' }).click();
  await page.locator('.editing').getByRole('button', { name: '閉じる', exact: true }).click();
  await save(page);
  const md8 = fake.read('scripts/demo01.md');
  check(/ある夜、山の上に三つの光が並びました。 \^l001\n字幕：山の上に【三つの光】\n見た人は、十人をこえています。 \^l002\n足した行です。 \^[a-z0-9]{4}\n字幕：足した／【行】\n/.test(md8), '足した行が、動かした場所に字幕付きで入る');
  check(!md8.includes('〔メモ〕ここで地図を出す'), '消した行がなくなる');
  check(md8.includes('撮られたのは、夜の九時すぎ。 ^l005\n話者：識\n'), '話者は「話者：…」の行で、セリフのすぐ下に書かれる');
  check(md8.includes('stage: 確定'), '段階が変わる');
  check(!/〔無音〕 \^l004\n字幕：【問題の映像】\n〔無音〕/.test(md8), '何も書かずに閉じた行は残らない');
  check(fake.read('voice/guide.md').includes('- ある夜：テストで足した\n<!-- /daihon:ng -->'), 'NG が語り口のきまりに足される');
  check(/段階→確定/.test(fake.messages()[0]) && /NG 1/.test(fake.messages()[0]), `commit の説明：${fake.messages()[0]}`);
  log = logOf(fake);
  check(log.some((l) => l.kind === 'insert' && l.after === '足した行です。\n字幕：足した／【行】') && log.some((l) => l.kind === 'delete' && l.before === '〔メモ〕ここで地図を出す'), '足した行・消した行も記録');

  // ------------------------------------------------------------ 9. 秒数で探す・写しを使う
  console.log('9. 秒数で探す・読み込みの節約');
  await page.locator('.time-input').fill('0:15');
  await page.locator('.time-input').press('Enter');
  check(await page.locator('.blk.flash[data-id="l005"]').count() === 1, '動画の 0:15 の行へ飛ぶ');
  const before = fake.log.length;
  await page.reload();
  await page.locator('.blk[data-id="l001"]').waitFor();
  const blobs = fake.log.slice(before).filter((l) => l.includes('/git/blobs/'));
  check(blobs.length === 0, `読み直しても、変わっていないファイルは取りに行かない（${blobs.length}件）`);
  errors.push(...page.errors);
  await ctx.close();

  // ------------------------------------------------------------ 10. 前の形の設定・番号のない行・2つ目のリポジトリ・枝
  console.log('10. 前の形の設定・番号のない行・2つ目のリポジトリ・枝');
  ({ ctx, page } = await open(browser, fakes, url, { viewport: { width: 1280, height: 860 } }));
  // 前の形（リポジトリが1つだったころ）の設定と、前の形のリンク
  await page.evaluate(() => localStorage.setItem('daihon.settings', JSON.stringify({ token: 'test-token', repo: 'me/videos', branch: 'main', folder: 'scripts', guide: 'voice/guide.md', edits: 'voice/edits' })));
  fake.push({ 'scripts/hand.md': '---\nid: hand\ntitle: 手で書いた台本\nstage: 台本\n---\n\n## はじめに\nAI が番号を付け忘れた行。\n' }, '手で書いた');
  await page.goto(url + '#/s/hand');
  await page.reload();
  await page.getByText('番号（行末の ^xxxx）のない行があります').waitFor();
  check(true, '前の形の設定とリンク（#/s/台本の番号）も、そのまま使える');
  check(await page.locator('.repo-tag').count() === 0, 'リポジトリが1つなら、リポジトリの名前は出さない');
  await page.getByRole('button', { name: '番号を振って保存する' }).click();
  await page.getByText('番号（行末の ^xxxx）のない行があります').waitFor({ state: 'detached' });
  check(/AI が番号を付け忘れた行。 \^[a-z0-9]{4}\n$/.test(fake.read('scripts/hand.md')), '番号のない行に番号を振って保存する');

  // あとからリポジトリを足す（欄に入れて、そのまま「保存」でもよい）
  await page.goto(url + '#/settings');
  await page.locator('.repo-row', { hasText: 'me/videos' }).waitFor();
  await page.locator('#f-repo').fill('https://github.com/me/shorts/tree/master/pipeline');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await sec(page, 'me/shorts').locator('.empty').waitFor();
  const s10 = await settingsOf(page);
  check(s10.repos.length === 2 && !('repo' in s10) && s10.repos[0].repo === 'me/videos' && s10.repos[1].repo === 'me/shorts', '前の形の設定を新しい形に移し、足したリポジトリと一緒に保存する');

  // AI への頼み方をコピーする
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: url.replace(/\/$/, '') });
  await sec(page, 'me/shorts').getByRole('button', { name: 'コピー', exact: true }).click();
  await page.getByText('コピーしました').waitFor();
  check(await page.evaluate(() => navigator.clipboard.readText()) === '最新を取り込んでから（git pull）、daihon/SETUP.md の手順で、このリポジトリを台本帳に対応させて。', 'AI への頼み方をコピーできる');

  // 2つ目のリポジトリに、新しい台本を作って書く
  const videosHead = fake.messages()[0];
  await sec(page, 'me/shorts').getByRole('button', { name: '＋ 新しい台本' }).click();
  check((await page.locator('dialog h2').textContent()).includes('shorts'), 'どのリポジトリに作るか、ダイアログに出す');
  await page.locator('dialog input').first().fill('demo03');
  await page.locator('dialog input').nth(1).fill('見本：森の音');
  await page.locator('dialog').getByRole('button', { name: '作る' }).click();
  await page.locator('.blk.kind-heading').waitFor();
  const md10 = fake2.read('daihon/scripts/demo03.md', 'master');
  check(md10 && md10.includes('stage: 構成') && /## はじめに \^[a-z0-9]{4}/.test(md10), '新しい台本が、選んだリポジトリの既定の枝に「構成」の段階で作られる');
  check(fake.read('scripts/demo03.md') === null, 'ほかのリポジトリには作らない');
  check(new URL(page.url()).hash === '#/s/me/shorts/demo03', `作った台本を開く：${new URL(page.url()).hash}`);
  check((await page.locator('.repo-tag').textContent()) === 'shorts', 'どのリポジトリの台本か出す');
  check(await page.locator('.stage-hint').count() === 0, '構成の段階では「提案を出す」の知らせは出ない');
  await page.getByRole('button', { name: '＋ 最後に行を足す' }).click();
  await page.locator('.editing [name=say]').fill('森の奥で、音がしました。いかがでしたか。');
  await page.locator('.editing').getByRole('button', { name: '閉じる', exact: true }).click();
  check(await page.locator('mark.ng').count() === 1, 'NG の言い回しは、そのリポジトリの語り口のきまり（daihon/guide.md）から');
  await save(page);
  check(/森の奥で、音がしました。いかがでしたか。 \^[a-z0-9]{4}\n/.test(fake2.read('daihon/scripts/demo03.md', 'master')), '直しは、その台本のリポジトリの daihon.json の場所に保存される');
  check((fake2.read(`daihon/edits/${month}.jsonl`, 'master') || '').includes('"kind":"insert"'), '直しの記録も、そのリポジトリの daihon.json の場所に残る');
  check(fake2.read(`voice/edits/${month}.jsonl`, 'master') === null && fake2.read('scripts/demo03.md', 'master') === null, '決まった場所（scripts/・voice/）には書かない');
  check(fake.messages()[0] === videosHead, 'ほかのリポジトリは変わらない');

  // 枝：AI が別の枝に記録したら、そのリポジトリの所で知らせる
  fake.addBranch('claude/new-idea');
  await page.goto(url + '#/');
  await page.getByText('新しい枝があります').waitFor();
  check(await sec(page, 'me/videos').getByText('新しい枝があります').count() === 1 && await sec(page, 'me/shorts').getByText('新しい枝があります').count() === 0,
    'AI が作った新しい枝を、そのリポジトリの所で知らせる');
  await shot(page, 'pc-0-list');
  await page.getByRole('button', { name: 'claude/new-idea を開く' }).click();
  await sec(page, 'me/videos').getByRole('button', { name: '枝：claude/new-idea' }).waitFor();
  let s10b = await settingsOf(page);
  check(s10b.repos[0].branch === 'claude/new-idea' && s10b.repos[1].branch === 'master', '枝を切り替えるのは、そのリポジトリだけ');
  await sec(page, 'me/videos').getByRole('button', { name: '枝：claude/new-idea' }).click();
  await page.locator('dialog .branch-list').getByRole('button', { name: 'main', exact: true }).click();
  await sec(page, 'me/videos').getByRole('button', { name: '枝：main' }).waitFor();
  s10b = await settingsOf(page);
  check(s10b.repos[0].branch === 'main', '枝の一覧から選んで、もとの枝にもどせる');
  await page.goto(url + '#/s/me/other/x');
  await page.getByText('「me/other」は設定にないリポジトリです').waitFor();
  check(true, '設定にないリポジトリの台本へのリンクは、わけを出して一覧を見せる');
  const installBtns = page.locator('.install-btn');
  check(await installBtns.count() === 1 && !(await installBtns.first().isVisible()), '入れられると知らせがないうちは「アプリとして入れる」を出さない');
  await page.evaluate(() => {
    const e = new Event('beforeinstallprompt', { cancelable: true });
    e.prompt = () => { window.__prompted = (window.__prompted || 0) + 1; return Promise.resolve(); };
    dispatchEvent(e);
  });
  await page.getByRole('button', { name: 'アプリとして入れる' }).click();
  check(await page.evaluate(() => window.__prompted) === 1, '「アプリとして入れる」でブラウザの入れる画面を出す');
  check(!(await installBtns.first().isVisible()), '一度押したらボタンを隠す（同じ知らせは1回しか使えない）');

  // ------------------------------------------------------------ 11. 大きい画面（PC）：横に メモ・提案
  console.log('11. PC の画面');
  const n11 = notesOf(fake);
  n11.push({ id: 'pr11', type: 'proposal', op: 'replace', line: 'l006', before: 'これは、まさに説明のつかない現象と言えるでしょう。\n字幕：説明のつかない現象', after: 'いまも、説明はついていません。\n字幕：説明のつかない現象', reason: '「まさに」「と言えるでしょう」をやめて、事実だけを言う', status: 'pending', by: 'claude', at: '2026-01-02T09:00:00+09:00' });
  n11.push({ id: 'cm11', type: 'comment', line: 'l002', body: '数字はどの資料から？', tag: '事実', status: 'open', by: 'me', at: '2026-01-02T08:00:00+09:00' });
  fake.push({ 'scripts/demo01.notes.json': JSON.stringify({ version: 1, items: n11 }, null, 1) + '\n' }, 'AI の提案');
  await page.goto(url + '#/s/me/videos/demo01');
  await page.locator('.panel .ncard').first().waitFor();
  const box = await page.locator('.panel').boundingBox();
  check(box && box.x > 700, 'PC では メモ・提案 が横に並ぶ');
  await shot(page, 'pc-1-script');
  await page.getByRole('button', { name: '構成', exact: true }).click();
  await page.locator('.ol-row').first().waitFor();
  check(await page.locator('.ol-row').count() === 3, '構成の欄に見出しが並ぶ');
  await page.locator('.ol-row', { hasText: '二つ目の記録' }).getByRole('button', { name: 'この節を上へ' }).click();
  const heads = await page.locator('.blk.kind-heading').allTextContents();
  check(heads.join('/') === 'はじめに/二つ目の記録/一つ目の記録', `節ごと並べ替え：${heads.join('/')}`);
  await shot(page, 'pc-2-outline');
  await page.locator('details.menu summary').click();
  await page.getByRole('button', { name: 'この台本の下書きを捨てる' }).click();
  await page.locator('.blk[data-id="l001"]').waitFor();
  const heads2 = await page.locator('.blk.kind-heading').allTextContents();
  check(heads2.join('/') === 'はじめに/一つ目の記録/二つ目の記録', '下書きを捨てると、GitHub の版にもどる');
  // リポジトリを外す
  await page.goto(url + '#/settings');
  await page.locator('.repo-row', { hasText: 'me/shorts' }).getByRole('button', { name: '外す' }).click();
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await sec(page, 'me/videos').locator('.script-card').first().waitFor();
  check(await page.locator('.repo-sec').count() === 1 && (await settingsOf(page)).repos.length === 1, '外したリポジトリは一覧から消える');
  check(fake2.read('daihon/scripts/demo03.md', 'master') !== null, '外しても、GitHub の台本は消えない');
  errors.push(...page.errors);
  await ctx.close();

  // ------------------------------------------------------------ 12. iPad
  console.log('12. iPad の画面');
  ({ ctx, page } = await open(browser, fakes, url, { ...devices['iPad (gen 7) landscape'], defaultBrowserType: undefined }));
  // こまかい設定を省いた形（足りない所は決まった値で補う）
  await page.evaluate(() => localStorage.setItem('daihon.settings', JSON.stringify({ token: 'test-token', repos: [{ repo: 'me/videos', branch: 'main' }] })));
  await page.goto(url + '#/s/me/videos/demo01');
  await page.reload();
  await page.locator('.panel .ncard').first().waitFor();
  check(true, 'iPad の横向きでも開ける');
  await shot(page, 'ipad-1-script');
  errors.push(...page.errors);
  await ctx.close();

  // ------------------------------------------------------------ 13b. ファイルがとても多いリポジトリ（一覧が途中まで）
  console.log('13b. ファイルが多すぎて、一覧が途中までのリポジトリ');
  const oldLog = JSON.stringify({ at: '2026-01-01T00:00:00+09:00', script: 'demo01', line: 'l001', kind: 'edit', before: 'A', after: 'B' }) + '\n';
  const oldNotes = JSON.stringify({ version: 1, items: [{ id: 'cm99', type: 'comment', line: 'l007', body: '前からあるメモ', tag: 'その他', status: 'open', by: 'me', at: '2026-01-01T00:00:00+09:00' }] }, null, 1) + '\n';
  const fake3 = new FakeGitHub({ repo: 'big', isPrivate: false, files: { ...repoFiles(), [`voice/edits/${month}.jsonl`]: oldLog, 'scripts/demo01.notes.json': oldNotes } });
  fake3.hide = (p) => p !== 'README.md'; // まとめての一覧には README しか出ない
  ({ ctx, page } = await open(browser, [fake3], url, { viewport: { width: 1280, height: 860 } }));
  await page.evaluate(() => localStorage.setItem('daihon.settings', JSON.stringify({ token: 'test-token', repos: [{ repo: 'me/big', branch: 'main' }] })));
  await page.reload();
  await page.locator('.script-card').first().waitFor();
  check(await page.locator('.script-card').count() === 2, '一覧が途中までなら、台本のフォルダをあらためて読んで並べる');
  check(await page.locator('.repo-head .badge.warn', { hasText: '公開' }).count() === 1, '公開のリポジトリには「公開」の印を出す');
  await page.getByText('見本：山の上の三つの光').click();
  await page.locator('.blk[data-id="l001"]').waitFor();
  check(await page.locator('mark.ng').count() === 4 && (await page.locator('.blk[data-id="l007"] .badge.com').count()) === 1, '一覧にないファイル（語り口のきまり・メモ）も、1つずつ読みに行く');
  await editLine(page, 'l002', '見た人は、十人ほど。');
  await save(page);
  const log3 = fake3.read(`voice/edits/${month}.jsonl`);
  check(log3.startsWith(oldLog) && log3.split('\n').filter(Boolean).length === 2, '前からある直しの記録を消さずに、後ろに足す');
  check(fake3.read('scripts/demo01.notes.json') === oldNotes, '前からあるメモを消さない');
  check(fake3.read('voice/guide.md') === (await import('./demo.mjs')).GUIDE, '語り口のきまりも変えない');
  errors.push(...page.errors);
  await ctx.close();

  // ------------------------------------------------------------ 13. iPhone の Safari（ホーム画面からではない）
  console.log('13. iPhone の Safari で開いたとき');
  ctx = await browser.newContext({ ...phone, locale: 'ja-JP' });
  await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => false }));
  page = await ctx.newPage();
  await page.goto(url);
  await page.locator('.ios-hint').waitFor();
  check((await page.locator('.ios-hint').textContent()).includes('ホーム画面に置いて'), 'Safari のままなら、先にホーム画面に置くよう知らせる（鍵が引き継がれないため）');
  await ctx.close();
  ({ ctx, page } = await open(browser, fakes, url, phone));
  check(await page.locator('.ios-hint').count() === 0, 'ほかのブラウザやホーム画面からなら、その知らせは出ない');
  await ctx.close();

  check(errors.length === 0, `画面のエラーなし${errors.length ? '：' + errors.join(' / ') : ''}`);
  await browser.close();
  server.close();
  console.log(`\n${passes} ok, ${failures} NG`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
