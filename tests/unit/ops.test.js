import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cloneBlock, parse, serialize } from '../../js/format.js';
import {
  applyNoteOp, applyOp, conflictNotes, editLog, emptyNotes, parseNotes, pushOp, replay, replayNotes, serializeNotes,
} from '../../js/ops.js';

const BASE = '---\nid: t\nstage: 推敲\n---\n\n## 一 ^h111\nA ^a111\nB ^b111\nC ^c111\n';
const doc = () => parse(BASE);
const block = (d, id) => d.blocks.find((b) => b.id === id);
const edit = (d, id, text) => ({ t: 'edit', id, from: cloneBlock(block(d, id)), to: { ...cloneBlock(block(d, id)), text } });
const texts = (d) => d.blocks.map((b) => b.text);

/** 画面と同じく、doc にかけてから ops に足す */
function act(d, ops, op) {
  applyOp(d, op);
  pushOp(ops, op);
}

test('直し・足す・消す・動かす・段階', () => {
  const d = doc();
  const ops = [];
  act(d, ops, edit(d, 'a111', 'A2'));
  act(d, ops, { t: 'insert', after: 'a111', block: { id: 'n111', kind: 'line', text: 'N', cap: null } });
  act(d, ops, { t: 'delete', id: 'b111', block: cloneBlock(block(d, 'b111')) });
  act(d, ops, { t: 'move', id: 'c111', after: 'h111' });
  act(d, ops, { t: 'front', key: 'stage', from: '推敲', to: '確定' });
  assert.deepEqual(texts(d), ['一', 'C', 'A2', 'N']);
  assert.equal(d.front.stage, '確定');
  // 同じ操作を元の台本にかけ直すと、同じになる
  const r = replay(doc(), ops);
  assert.equal(serialize(r.doc), serialize(d));
  assert.deepEqual(r.conflicts, []);
});

test('同じ行を何度直しても、操作は1つ。元にもどせば0', () => {
  const d = doc();
  const ops = [];
  act(d, ops, edit(d, 'a111', 'A2'));
  act(d, ops, edit(d, 'a111', 'A3'));
  assert.equal(ops.length, 1);
  assert.equal(ops[0].from.text, 'A');
  assert.equal(ops[0].to.text, 'A3');
  act(d, ops, edit(d, 'a111', 'A'));
  assert.equal(ops.length, 0);
});

test('足した行を直すと、足す操作の中身が変わる。消すと何も残らない', () => {
  const d = doc();
  const ops = [];
  act(d, ops, { t: 'insert', after: 'a111', block: { id: 'n111', kind: 'line', text: '', cap: null } });
  act(d, ops, edit(d, 'n111', '新しい'));
  assert.equal(ops.length, 1);
  assert.equal(ops[0].block.text, '新しい');
  act(d, ops, { t: 'move', id: 'n111', after: 'c111' });
  act(d, ops, { t: 'delete', id: 'n111', block: cloneBlock(block(d, 'n111')) });
  assert.equal(ops.length, 0);
  assert.equal(serialize(d), BASE);
});

test('直してから消すと、「消した」だけを、直す前の文で残す', () => {
  const d = doc();
  const ops = [];
  act(d, ops, edit(d, 'a111', 'A2'));
  act(d, ops, { t: 'delete', id: 'a111', block: cloneBlock(block(d, 'a111')) });
  assert.equal(ops.length, 1);
  assert.equal(ops[0].t, 'delete');
  assert.equal(ops[0].block.text, 'A');
  const r = replay(doc(), ops);
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(texts(r.doc), ['一', 'B', 'C']);
});

test('提案を取り込んだ行は、あとで直しても消しても並びが崩れない', () => {
  const d = doc();
  const ops = [];
  act(d, ops, edit(d, 'a111', 'A2'));
  act(d, ops, { ...edit(d, 'a111', 'A3'), src: 'proposal' });
  act(d, ops, { t: 'delete', id: 'a111', block: cloneBlock(block(d, 'a111')) });
  const r = replay(doc(), ops);
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(texts(r.doc), ['一', 'B', 'C']);
  // 提案から足した行を直すと、足す操作とは別の直しになる（記録に「あなたの直し」が残る）
  const d2 = doc();
  const ops2 = [];
  act(d2, ops2, { t: 'insert', after: 'a111', block: { id: 'p111', kind: 'line', text: '案', cap: null }, src: 'proposal' });
  act(d2, ops2, edit(d2, 'p111', '案を直した'));
  assert.equal(ops2.length, 2);
  assert.deepEqual(editLog(ops2, 't', 'x').map((l) => l.kind), ['edit']);
});

test('相手（AI）が別の行を直していたら、両方の直しが残る', () => {
  const d = doc();
  const ops = [];
  act(d, ops, edit(d, 'a111', '私のA'));
  const theirs = parse(BASE.replace('C ^c111', 'AIのC ^c111'));
  const r = replay(theirs, ops);
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(texts(r.doc), ['一', '私のA', 'B', 'AIのC']);
});

test('同じ行を両方で直していたら、私の文を残し、相手の文を提案にする', () => {
  const d = doc();
  const ops = [];
  act(d, ops, edit(d, 'a111', '私のA'));
  const theirs = parse(BASE.replace('A ^a111', 'AIのA ^a111'));
  const r = replay(theirs, ops);
  assert.equal(block(r.doc, 'a111').text, '私のA');
  assert.equal(r.conflicts.length, 1);
  assert.equal(r.conflicts[0].kind, 'both');
  const [n] = conflictNotes(r.conflicts, new Set(), 'now');
  assert.equal(n.type, 'proposal');
  assert.equal(n.line, 'a111');
  assert.equal(n.before, '私のA');
  assert.equal(n.after, 'AIのA');
  // 両方が同じ文にしていたら、ぶつかりではない
  const same = replay(parse(BASE.replace('A ^a111', '私のA ^a111')), ops);
  assert.deepEqual(same.conflicts, []);
  assert.equal(same.ops.length, 0);
});

test('直した行が相手側で消されていたら、文をメモに残す', () => {
  const d = doc();
  const ops = [];
  act(d, ops, edit(d, 'a111', '私のA'));
  const r = replay(parse(BASE.replace('A ^a111\n', '')), ops);
  assert.equal(r.conflicts[0].kind, 'gone');
  const [n] = conflictNotes(r.conflicts, new Set(), 'now');
  assert.equal(n.type, 'comment');
  assert.match(n.body, /私のA/);
});

test('消そうとした行が相手側で直されていたら、消さない', () => {
  const d = doc();
  const ops = [];
  act(d, ops, { t: 'delete', id: 'b111', block: cloneBlock(block(d, 'b111')) });
  const r = replay(parse(BASE.replace('B ^b111', 'AIのB ^b111')), ops);
  assert.equal(block(r.doc, 'b111').text, 'AIのB');
  assert.equal(r.conflicts[0].kind, 'kept');
});

test('足した行の番号が相手とぶつかったら、番号を変えて足す', () => {
  const d = doc();
  const ops = [];
  act(d, ops, { t: 'insert', after: 'a111', block: { id: 'z999', kind: 'line', text: '私の', cap: null } });
  const r = replay(parse(BASE + 'AIの ^z999\n'), ops);
  const mine = r.doc.blocks.find((b) => b.text === '私の');
  assert.ok(mine);
  assert.notEqual(mine.id, 'z999');
  assert.equal(r.ops[0].block.id, mine.id);
});

test('足す場所の行が相手側で消えていたら、最後に足す', () => {
  const d = doc();
  const ops = [];
  act(d, ops, { t: 'insert', after: 'a111', block: { id: 'n111', kind: 'line', text: 'N', cap: null } });
  const r = replay(parse(BASE.replace('A ^a111\n', '')), ops);
  assert.deepEqual(texts(r.doc), ['一', 'B', 'C', 'N']);
});

test('直しの記録：自分の直し・足し・消しだけ（提案の取り込みは別に記録）', () => {
  const d = doc();
  const ops = [];
  act(d, ops, edit(d, 'a111', 'A2'));
  act(d, ops, { t: 'insert', after: 'a111', block: { id: 'n111', kind: 'line', text: 'N', cap: null } });
  act(d, ops, { t: 'delete', id: 'c111', block: cloneBlock(block(d, 'c111')) });
  act(d, ops, { ...edit(d, 'b111', 'B2'), src: 'proposal' });
  act(d, ops, { t: 'move', id: 'b111', after: 'h111' });
  const log = editLog(ops, 't', '2026-01-01T00:00:00+09:00');
  assert.deepEqual(log.map((l) => l.kind), ['edit', 'insert', 'delete']);
  assert.deepEqual(log[0], { at: '2026-01-01T00:00:00+09:00', script: 't', line: 'a111', kind: 'edit', before: 'A', after: 'A2' });
});

test('メモ：足す・変える・消す、とかけ直し', () => {
  const notes = emptyNotes();
  const add = { t: 'note-add', item: { id: 'm111', type: 'comment', line: 'a111', body: '短く', status: 'open' } };
  applyNoteOp(notes, add);
  applyNoteOp(notes, { t: 'note-set', id: 'm111', patch: { status: 'answered' } });
  assert.equal(notes.items[0].status, 'answered');
  // 相手側でメモが増えていても、こちらのメモを足せる
  const theirs = parseNotes(serializeNotes({ version: 1, items: [{ id: 'q111', type: 'proposal', line: 'b111', op: 'replace', status: 'pending' }] }));
  const r = replayNotes(theirs, [add, { t: 'note-remove', id: 'q111', item: theirs.items[0] }]);
  assert.deepEqual(r.notes.items.map((n) => n.id), ['m111']);
  // 番号がぶつかったら変える
  const clash = replayNotes({ version: 1, items: [{ id: 'm111', type: 'comment', body: '別' }] }, [add]);
  assert.equal(clash.notes.items.length, 2);
  assert.notEqual(clash.notes.items[1].id, 'm111');
});

test('notes.json の書き方は daihon.py と同じ（字下げ1・最後に改行）', () => {
  const text = serializeNotes({ version: 1, items: [{ id: 'a', body: '日本語' }] });
  assert.equal(text, '{\n "version": 1,\n "items": [\n  {\n   "id": "a",\n   "body": "日本語"\n  }\n ]\n}\n');
  assert.deepEqual(parseNotes(''), emptyNotes());
});
