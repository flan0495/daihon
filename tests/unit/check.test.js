import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../../js/format.js';
import {
  BASE_CPS, addNg, blockSeconds, charsPerSec, ending, formatDuration, formatTime, highlight, lineAtTime, ngMatchers,
  parseNg, parseTime, repeatedEndings,
} from '../../js/check.js';
import { diffChars } from '../../js/diff.js';

const GUIDE = '# きまり\n\n<!-- daihon:ng -->\n- いかがでした：締めの決まり文句\n- /と言える(でしょ|だろ)う/\n- 深掘り\n<!-- /daihon:ng -->\n\n## ほか\n';

test('NG の一覧を読む（理由は読まない・/…/ は正規表現）', () => {
  assert.deepEqual(parseNg(GUIDE), ['いかがでした', '/と言える(でしょ|だろ)う/', '深掘り']);
  assert.deepEqual(parseNg('印のない文'), []);
  assert.deepEqual(parseNg(''), []);
});

test('NG に足す：印の中に。なければ印ごと作る。重ねない', () => {
  const g = addNg(GUIDE, '紐解く', '大げさ');
  assert.deepEqual(parseNg(g), ['いかがでした', '/と言える(でしょ|だろ)う/', '深掘り', '紐解く']);
  assert.ok(g.includes('- 紐解く：大げさ\n<!-- /daihon:ng -->'));
  assert.equal(addNg(g, '紐解く'), g);
  const fresh = addNg('# 語り口\n本文', 'まさに');
  assert.deepEqual(parseNg(fresh), ['まさに']);
  assert.ok(fresh.startsWith('# 語り口\n本文\n\n'));
  assert.deepEqual(parseNg(addNg('', 'X')), ['X']);
});

test('NG の所に印を付ける', () => {
  const m = ngMatchers(parseNg(GUIDE));
  const segs = highlight('いかがでしたか。と言えるでしょう。', m);
  assert.deepEqual(segs.filter((s) => s.ng).map((s) => s.text), ['いかがでした', 'と言えるでしょう']);
  assert.equal(segs.map((s) => s.text).join(''), 'いかがでしたか。と言えるでしょう。');
  // 壊れた正規表現は無視する
  assert.equal(ngMatchers(['/(/']).length, 0);
  // 記号を含む語もそのまま探す
  assert.equal(highlight('a.b と aXb', ngMatchers(['a.b'])).filter((s) => s.ng).length, 1);
});

test('語尾が3行続くと印（daihon.py と同じ）', () => {
  assert.equal(ending('わかっていません。'), 'ません');
  assert.equal(ending('いません」。'), 'ません');
  assert.equal(ending('はい。'), '');
  const doc = parse('一つ目はわかっていません。 ^a111\n〔演出〕間 ^d111\n二つ目もわかっていません。 ^b111\n三つ目もわかっていません。 ^c111\n四つ目は違う。 ^e111');
  assert.deepEqual([...repeatedEndings(doc.blocks)].sort(), ['a111', 'b111', 'c111']);
});

test('尺：書き出した秒数があれば使い、なければ文字数から', () => {
  const doc = parse('あいうえおかきくけこ ^a111\n〔無音〕 ^b111\n〔演出〕暗転（2.5秒） ^c111\n## 見出し ^h111');
  const [a, b, c, hd] = doc.blocks;
  assert.equal(charsPerSec(doc.blocks, null, 1.12), BASE_CPS * 1.12);
  assert.equal(blockSeconds(a, 5, null).sec, 10 / 5 + 0.2);
  assert.equal(blockSeconds(b, 5, null).sec, 1.5);
  assert.equal(blockSeconds(c, 5, null).sec, 2.5);
  assert.equal(blockSeconds(hd, 5, null).sec, 0);
  const timing = { lines: { a111: { t: [1, 4], say: 'あいうえおかきくけこ' } } };
  assert.deepEqual(blockSeconds(a, 5, timing), { sec: 3, actual: true });
  // 書き出したあとに文が変わったら目安にもどる
  assert.equal(blockSeconds({ ...a, text: '別' }, 5, timing).actual, false);
});

test('話す速さを、書き出した秒数から合わせる（100字以上あるとき）', () => {
  const text = 'あ'.repeat(120);
  const doc = parse(`${text} ^a111`);
  const timing = { lines: { a111: { t: [0, 20], say: text } } };
  assert.equal(charsPerSec(doc.blocks, timing, 1), 6);
  const short = { lines: { a111: { t: [0, 20], say: 'あ' } } };
  assert.equal(charsPerSec(parse('あ ^a111').blocks, short, 1), BASE_CPS);
});

test('秒数の読み書き', () => {
  assert.equal(parseTime('1:23'), 83);
  assert.equal(parseTime('１：２３'), 83);
  assert.equal(parseTime('83'), 83);
  assert.equal(parseTime('1.23'), 83);
  assert.equal(parseTime('１．２３'), 83);
  assert.equal(parseTime('83.5'), 83.5);
  assert.equal(parseTime('1分23秒'), 83);
  assert.equal(parseTime('2分'), 120);
  assert.equal(parseTime('1:02:03'), 3723);
  assert.equal(parseTime('きのう'), null);
  assert.equal(parseTime(''), null);
  assert.equal(formatTime(83.4), '1:23');
  assert.equal(formatDuration(8.25), '8.3秒');
  assert.equal(formatDuration(42), '42秒');
  assert.equal(formatDuration(83), '1分23秒');
});

test('動画の秒数から、そのとき話している行', () => {
  const timing = { lines: { a: { t: [0, 3] }, b: { t: [3.2, 6] }, c: { t: [6.5, 9] } } };
  assert.equal(lineAtTime(timing, 0), 'a');
  assert.equal(lineAtTime(timing, 4), 'b');
  assert.equal(lineAtTime(timing, 6.2), 'b');
  assert.equal(lineAtTime(timing, 100), 'c');
  assert.equal(lineAtTime(null, 1), null);
});

test('文字の違い', () => {
  const d = diffChars('夜の海に、光がひとつ。', '夜の海に、青い光がひとつだけ。');
  assert.equal(d.filter((p) => p.op !== '+').map((p) => p.text).join(''), '夜の海に、光がひとつ。');
  assert.equal(d.filter((p) => p.op !== '-').map((p) => p.text).join(''), '夜の海に、青い光がひとつだけ。');
  assert.deepEqual(d.filter((p) => p.op === '+').map((p) => p.text), ['青い', 'だけ']);
  assert.deepEqual(diffChars('同じ', '同じ'), [{ op: '=', text: '同じ' }]);
  assert.deepEqual(diffChars('', 'あ'), [{ op: '+', text: 'あ' }]);
  // ほぼ書き換えなら、細切れにせず前と後を並べる
  assert.deepEqual(diffChars('これは、まさに説明のつかない現象と言えるでしょう。', 'いまも、説明はついていません。'),
    [{ op: '-', text: 'これは、まさに説明のつかない現象と言えるでしょう' }, { op: '+', text: 'いまも、説明はついていません' }, { op: '=', text: '。' }]);
  // 変わった所にはさまれた1字は、変わった所に含める
  assert.deepEqual(diffChars('あいう', 'かいき'), [{ op: '-', text: 'あいう' }, { op: '+', text: 'かいき' }]);
  // とても長い文でも止まらない
  const long = diffChars('あ'.repeat(800) + 'い'.repeat(800), 'う'.repeat(800));
  assert.equal(long.filter((p) => p.op !== '-').map((p) => p.text).join(''), 'う'.repeat(800));
});
