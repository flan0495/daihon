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

async function open(browser, fake, url, options = {}) {
  const ctx = await browser.newContext({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo', ...options });
  await ctx.route('https://api.github.com/**', async (route) => {
    const req = route.request();
    const data = req.postData();
    const r = fake.handle(req.method(), req.url(), data ? JSON.parse(data) : null, req.headers());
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
  const phone = { ...devices['iPhone 13'], defaultBrowserType: undefined };
  let errors = [];

  // ------------------------------------------------------------ 1. 設定と一覧（スマホ）
  console.log('1. 設定と一覧（スマホ）');
  let { ctx, page } = await open(browser, fake, url, phone);
  await page.locator('#f-repo').fill('https://github.com/me/videos');
  await page.locator('#f-token').fill('bad-token');
  await page.getByRole('button', { name: 'つないでみる' }).click();
  await page.getByText('鍵（トークン）が使えません').waitFor();
  check(true, 'まちがった鍵では、わかる言葉で断る');
  await shot(page, 'phone-0-settings');
  await page.locator('#f-token').fill('test-token');
  await page.getByRole('button', { name: 'つないでみる' }).click();
  await page.locator('.script-card').first().waitFor();
  const cards = await page.locator('.script-card .sc-title').allTextContents();
  check(cards.length === 2 && !cards.some((t) => /README/.test(t)), `一覧に台本が2本（README は出ない）：${cards.join('／')}`);
  check(cards[0].includes('海辺'), '構成の段階の台本が先に並ぶ');
  const settings = await page.evaluate(() => JSON.parse(localStorage.getItem('daihon.settings')));
  check(settings.repo === 'me/videos' && settings.branch === 'main', 'リポジトリの URL を「持ち主/名前」に直し、既定の枝を入れる');
  check(!/null|undefined/.test(await page.locator('body').innerText()), '一覧に「null」などの字が出ない');
  await shot(page, 'phone-1-list');

  // ------------------------------------------------------------ 2. 台本を開く
  console.log('2. 台本を開く');
  await page.getByText('見本：山の上の三つの光').click();
  await page.locator('.blk[data-id="l001"]').waitFor();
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
  await page.locator('.stage-select').selectOption('確定');
  await page.locator('.blk[data-id="l004"]').click();
  await page.locator('.editing').getByRole('button', { name: '下に行を足す' }).click();
  await page.locator('.editing').getByRole('button', { name: '閉じる', exact: true }).click();
  await save(page);
  const md8 = fake.read('scripts/demo01.md');
  check(/ある夜、山の上に三つの光が並びました。 \^l001\n字幕：山の上に【三つの光】\n見た人は、十人をこえています。 \^l002\n足した行です。 \^[a-z0-9]{4}\n字幕：足した／【行】\n/.test(md8), '足した行が、動かした場所に字幕付きで入る');
  check(!md8.includes('〔メモ〕ここで地図を出す'), '消した行がなくなる');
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

  // ------------------------------------------------------------ 10. 新しい台本・番号のない行・枝
  console.log('10. 新しい台本・番号のない行・新しい枝');
  ({ ctx, page } = await open(browser, fake, url, { viewport: { width: 1280, height: 860 } }));
  await page.evaluate(() => localStorage.setItem('daihon.settings', JSON.stringify({ token: 'test-token', repo: 'me/videos', branch: 'main', folder: 'scripts', guide: 'voice/guide.md', edits: 'voice/edits' })));
  fake.push({ 'scripts/hand.md': '---\nid: hand\ntitle: 手で書いた台本\nstage: 台本\n---\n\n## はじめに\nAI が番号を付け忘れた行。\n' }, '手で書いた');
  await page.reload();
  await page.locator('.script-card').first().waitFor();
  await page.getByRole('button', { name: '＋ 新しい台本' }).click();
  await page.locator('dialog input').first().fill('demo03');
  await page.locator('dialog input').nth(1).fill('見本：森の音');
  await page.locator('dialog').getByRole('button', { name: '作る' }).click();
  await page.locator('.blk.kind-heading').waitFor();
  const md10 = fake.read('scripts/demo03.md');
  check(md10 && md10.includes('stage: 構成') && /## はじめに \^[a-z0-9]{4}/.test(md10), '新しい台本が「構成」の段階で作られる');
  check(await page.locator('.stage-hint').count() === 0, '構成の段階では「提案を出す」の知らせは出ない');
  await page.goto(url + '#/s/hand');
  await page.getByText('番号（行末の ^xxxx）のない行があります').waitFor();
  await page.getByRole('button', { name: '番号を振って保存する' }).click();
  await page.getByText('番号（行末の ^xxxx）のない行があります').waitFor({ state: 'detached' });
  check(/AI が番号を付け忘れた行。 \^[a-z0-9]{4}\n$/.test(fake.read('scripts/hand.md')), '番号のない行に番号を振って保存する');
  fake.addBranch('claude/new-idea');
  await page.goto(url + '#/');
  await page.getByText('新しい枝があります').waitFor();
  check(true, 'AI が作った新しい枝を知らせる');

  // ------------------------------------------------------------ 11. 大きい画面（PC）：横に メモ・提案
  console.log('11. PC の画面');
  const n11 = notesOf(fake);
  n11.push({ id: 'pr11', type: 'proposal', op: 'replace', line: 'l006', before: 'これは、まさに説明のつかない現象と言えるでしょう。\n字幕：説明のつかない現象', after: 'いまも、説明はついていません。\n字幕：説明のつかない現象', reason: '「まさに」「と言えるでしょう」をやめて、事実だけを言う', status: 'pending', by: 'claude', at: '2026-01-02T09:00:00+09:00' });
  n11.push({ id: 'cm11', type: 'comment', line: 'l002', body: '数字はどの資料から？', tag: '事実', status: 'open', by: 'me', at: '2026-01-02T08:00:00+09:00' });
  fake.push({ 'scripts/demo01.notes.json': JSON.stringify({ version: 1, items: n11 }, null, 1) + '\n' }, 'AI の提案');
  await page.goto(url + '#/s/demo01');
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
  errors.push(...page.errors);
  await ctx.close();

  // ------------------------------------------------------------ 12. iPad
  console.log('12. iPad の画面');
  ({ ctx, page } = await open(browser, fake, url, { ...devices['iPad (gen 7) landscape'], defaultBrowserType: undefined }));
  await page.evaluate(() => localStorage.setItem('daihon.settings', JSON.stringify({ token: 'test-token', repo: 'me/videos', branch: 'main', folder: 'scripts', guide: 'voice/guide.md', edits: 'voice/edits' })));
  await page.goto(url + '#/s/demo01');
  await page.reload();
  await page.locator('.panel .ncard').first().waitFor();
  check(true, 'iPad の横向きでも開ける');
  await shot(page, 'ipad-1-script');
  errors.push(...page.errors);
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
