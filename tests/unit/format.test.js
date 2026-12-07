import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  assignIds, cloneBlock, fragment, missingIds, newId, parse, parseFragment, sameBlock, serialize, shownCaption,
} from '../../js/format.js';

const fix = (name) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');

test('見本の台本を、kit/daihon.py と同じ形に読む', () => {
  const doc = parse(fix('sample.md'));
  const want = JSON.parse(fix('sample.json'));
  assert.deepEqual(doc.front, want.front);
  assert.deepEqual(doc.blocks, want.blocks);
  assert.deepEqual(doc.warnings, []);
});

test('読んで書くと、元の文字列にもどる', () => {
  const text = fix('sample.md');
  assert.equal(serialize(parse(text)), text);
});

test('字幕の書き方：同じ・なし・改行', () => {
  const [same, none, custom] = parseFragment('A ^aaaa\nB ^bbbb\n字幕：（なし）\nC ^cccc\n字幕：上／【下】');
  assert.equal(same.cap, null);
  assert.equal(shownCaption(same), 'A');
  assert.equal(none.cap, '');
  assert.equal(shownCaption(none), '');
  assert.equal(custom.cap, '上\n【下】');
  assert.equal(fragment([custom]), 'C\n字幕：上／【下】');
});

test('無音の行と、その後ろの文への注意', () => {
  const doc = parse('〔無音〕読まれない ^aaaa\n字幕：見出し');
  assert.equal(doc.blocks[0].text, '');
  assert.equal(doc.blocks[0].cap, '見出し');
  assert.equal(doc.warnings.length, 1);
  assert.equal(serialize(doc), '〔無音〕 ^aaaa\n字幕：見出し\n');
});

test('セリフのない字幕の行はメモとして残す', () => {
  const doc = parse('## 見出し ^aaaa\n字幕：迷子');
  assert.equal(doc.blocks[1].kind, 'note');
  assert.equal(doc.warnings.length, 1);
});

test('見出しの前に空行を1つ入れる（最初の見出しは除く）', () => {
  const doc = parse('## 一 ^aaaa\nA ^bbbb\n### 二 ^cccc\nB ^dddd');
  assert.equal(serialize(doc), '## 一 ^aaaa\nA ^bbbb\n\n### 二 ^cccc\nB ^dddd\n');
});

test('CRLF でも読める', () => {
  const doc = parse('---\r\nid: x\r\n---\r\nA ^aaaa\r\n');
  assert.equal(doc.front.id, 'x');
  assert.equal(doc.blocks[0].text, 'A');
});

test('行末の番号は ^ と英小文字・数字 3〜12字だけ', () => {
  const [a, b] = parseFragment('価格は 2^10 円 ^ab3d\n指数 x ^AB');
  assert.equal(a.id, 'ab3d');
  assert.equal(a.text, '価格は 2^10 円');
  assert.equal(b.id, '');
  assert.equal(b.text, '指数 x ^AB');
});

test('番号を振る：ない行と重複だけ', () => {
  const doc = parse('A ^aaaa\nB\nC ^aaaa');
  assert.equal(missingIds(doc), true);
  assert.equal(assignIds(doc), 2);
  assert.equal(missingIds(doc), false);
  assert.equal(doc.blocks[0].id, 'aaaa');
  assert.notEqual(doc.blocks[2].id, 'aaaa');
});

test('新しい番号は見間違えやすい字を使わず、重ならない', () => {
  const used = new Set();
  for (let i = 0; i < 2000; i++) {
    const id = newId(used);
    assert.match(id, /^[a-km-np-z2-9]{4}$/);
  }
  assert.equal(used.size, 2000);
});

test('同じかどうかは番号を見ない', () => {
  assert.ok(sameBlock({ id: 'a', kind: 'line', text: 'X', cap: null }, { id: 'b', kind: 'line', text: 'X', cap: null }));
  assert.ok(!sameBlock({ id: 'a', kind: 'line', text: 'X', cap: null }, { id: 'a', kind: 'line', text: 'X', cap: '' }));
});

test('話者（話者：…）は、読む文に入れず、すぐ上のセリフに付ける', () => {
  const d = parse('見てたの!? ^a111\n字幕：見てたの!?\n話者：識\nうん。 ^b111\n## 見出し ^h111\n話者：カセツ');
  assert.equal(d.blocks[0].speaker, '識');
  assert.equal(d.blocks[0].text, '見てたの!?');
  assert.equal('speaker' in d.blocks[1], false);
  assert.equal(d.warnings[0], '6行目：話者の前にセリフがない（メモとして残した）');
  assert.equal(serialize(parse('見てたの!? ^a111\n字幕：（なし）\n話者：識')), '見てたの!? ^a111\n話者：識\n字幕：（なし）\n');
  assert.equal(cloneBlock(d.blocks[0]).speaker, '識');
  assert.equal(sameBlock(d.blocks[0], { ...d.blocks[0], speaker: 'カセツ' }), false);
});
