// 台本とメモへの変更を「操作」として持つ。保存の前に GitHub の最新が変わっていたら、
// 最新の台本に操作をかけ直す（同じ行が両方で変わっていたら、こちらの文を残し、相手の文を提案として残す）。

import { cloneBlock, fragment, newId, sameBlock } from './format.js';

/* 台本の操作
   {t:'edit',   id, from, to, src?}   ブロックを差し替える（from・to はブロックの写し）。src:'proposal' は提案の取り込み
   {t:'insert', after, block}         after（番号、null なら先頭）の後ろに足す
   {t:'delete', id, block}
   {t:'move',   id, after}
   {t:'front',  key, from, to}
   メモ（notes.json）の操作
   {t:'note-add', item} / {t:'note-set', id, patch} / {t:'note-remove', id, item} */

function indexOf(doc, id) {
  return doc.blocks.findIndex((b) => b.id === id);
}

function insertAfter(doc, after, block) {
  if (after === null || after === undefined) {
    doc.blocks.unshift(block);
    return true;
  }
  const i = indexOf(doc, after);
  if (i < 0) {
    doc.blocks.push(block);
    return false;
  }
  doc.blocks.splice(i + 1, 0, block);
  return true;
}

/** 操作を1つ台本にかける（その場で doc を変える）。かからなかったら false。 */
export function applyOp(doc, op) {
  switch (op.t) {
    case 'edit': {
      const i = indexOf(doc, op.id);
      if (i < 0) return false;
      doc.blocks[i] = cloneBlock({ ...op.to, id: op.id });
      return true;
    }
    case 'insert':
      if (indexOf(doc, op.block.id) >= 0) return false;
      insertAfter(doc, op.after, cloneBlock(op.block));
      return true;
    case 'delete': {
      const i = indexOf(doc, op.id);
      if (i < 0) return false;
      doc.blocks.splice(i, 1);
      return true;
    }
    case 'move': {
      const i = indexOf(doc, op.id);
      if (i < 0 || op.after === op.id) return false;
      const [b] = doc.blocks.splice(i, 1);
      if (op.after !== null && indexOf(doc, op.after) < 0) {
        doc.blocks.splice(i, 0, b);
        return false;
      }
      insertAfter(doc, op.after, b);
      return true;
    }
    case 'front':
      doc.front[op.key] = op.to;
      return true;
    default:
      return false;
  }
}

/**
 * 操作の並びを、別の（新しい）台本にかけ直す。
 * 戻り値 { doc, ops（新しい台本に合わせ直した操作）, conflicts }
 * conflicts: {kind:'both', id, mine, theirs}  同じ行が両方で変わっていた（こちらの文を残した）
 *            {kind:'gone', mine}              直した行が相手側で消されていた
 *            {kind:'kept', id, theirs}         消そうとした行が相手側で直されていた（消していない）
 */
export function replay(base, ops) {
  const doc = { front: { ...base.front }, blocks: base.blocks.map(cloneBlock) };
  const out = [];
  const conflicts = [];
  const used = new Set(doc.blocks.map((b) => b.id));
  for (const op of ops) {
    if (op.t === 'edit') {
      const i = indexOf(doc, op.id);
      if (i < 0) {
        conflicts.push({ kind: 'gone', mine: op.to });
        continue;
      }
      const cur = doc.blocks[i];
      if (sameBlock(cur, op.to)) continue;
      if (!sameBlock(cur, op.from)) conflicts.push({ kind: 'both', id: op.id, mine: op.to, theirs: cloneBlock(cur) });
      applyOp(doc, op);
      out.push({ ...op, from: cloneBlock(cur) });
    } else if (op.t === 'insert') {
      let block = op.block;
      const j = indexOf(doc, block.id);
      if (j >= 0) {
        if (sameBlock(doc.blocks[j], block)) continue;
        block = { ...cloneBlock(block), id: newId(used) };
      }
      used.add(block.id);
      insertAfter(doc, op.after, cloneBlock(block));
      out.push({ ...op, block });
    } else if (op.t === 'delete') {
      const i = indexOf(doc, op.id);
      if (i < 0) continue;
      if (!sameBlock(doc.blocks[i], op.block)) {
        conflicts.push({ kind: 'kept', id: op.id, theirs: cloneBlock(doc.blocks[i]) });
        continue;
      }
      applyOp(doc, op);
      out.push(op);
    } else if (op.t === 'move') {
      if (applyOp(doc, op)) out.push(op);
    } else if (op.t === 'front') {
      const cur = doc.front[op.key];
      if (cur === op.to) continue;
      doc.front[op.key] = op.to;
      out.push({ ...op, from: cur });
    }
  }
  return { doc, ops: out, conflicts };
}

/** 操作を足す。同じ行を続けて直したときは1つにまとめる（直しの記録が1行1件になるように）。 */
export function pushOp(ops, op) {
  const touches = (o, id) => o.id === id || (o.t === 'insert' && o.block.id === id);
  if (op.t === 'edit') {
    // 足したばかりの行を直した → 足す操作の中身を変える（提案から足した行は、取り込んだ文を残すため別にする）
    const ins = ops.findIndex((o) => o.t === 'insert' && o.block.id === op.id && !o.src);
    if (ins >= 0 && !op.src && !ops.some((o, k) => k > ins && o.t === 'edit' && o.id === op.id)) {
      ops[ins] = { ...ops[ins], block: cloneBlock({ ...op.to, id: op.id }) };
      return ops;
    }
    // 同じ行の直しが前にある（そのあと別の種類の操作がその行にない）→ 1つにまとめる
    let k = ops.length - 1;
    while (k >= 0 && !touches(ops[k], op.id)) k--;
    if (k >= 0 && ops[k].t === 'edit' && (ops[k].src || '') === (op.src || '')) {
      if (sameBlock(ops[k].from, op.to)) ops.splice(k, 1);
      else ops[k] = { ...ops[k], to: op.to };
      return ops;
    }
  }
  if (op.t === 'delete') {
    // 足したばかりの行を消した → 足したことも、その行への操作も、なかったことにする
    const ins = ops.findIndex((o) => o.t === 'insert' && o.block.id === op.id && !o.src);
    if (ins >= 0) {
      const keep = ops.filter((o) => !touches(o, op.id));
      ops.splice(0, ops.length, ...keep);
      return ops;
    }
    // 消す前の直しは記録に残さない（消した、だけを残す）。消す行の中身は直す前のものにする。
    // 提案の取り込みがからむ行は、並びが崩れないよう、そのまま残す
    const edits = ops.filter((o) => o.t === 'edit' && o.id === op.id);
    if (edits.length && edits.every((o) => !o.src)) {
      op = { ...op, block: edits[0].from };
      ops.splice(0, ops.length, ...ops.filter((o) => !(o.t === 'edit' && o.id === op.id)));
    }
  }
  if (op.t === 'front') {
    const k = ops.findIndex((o) => o.t === 'front' && o.key === op.key);
    if (k >= 0) {
      if (ops[k].from === op.to) ops.splice(k, 1);
      else ops[k] = { ...ops[k], to: op.to };
      return ops;
    }
  }
  ops.push(op);
  return ops;
}

// ---------------------------------------------------------------- メモ（notes.json）
export function emptyNotes() {
  return { version: 1, items: [] };
}

export function parseNotes(text) {
  if (!text) return emptyNotes();
  const d = JSON.parse(text);
  return { ...d, version: d.version || 1, items: Array.isArray(d.items) ? d.items : [] };
}

export function serializeNotes(notes) {
  return JSON.stringify(notes, null, 1) + '\n';
}

export function applyNoteOp(notes, op) {
  const i = notes.items.findIndex((n) => n.id === op.id || (op.item && n.id === op.item.id));
  if (op.t === 'note-add') {
    if (i >= 0) return false;
    notes.items.push(structuredClone(op.item));
  } else if (op.t === 'note-set') {
    if (i < 0) return false;
    notes.items[i] = { ...notes.items[i], ...op.patch };
  } else if (op.t === 'note-remove') {
    if (i < 0) return false;
    notes.items.splice(i, 1);
  }
  return true;
}

export function replayNotes(base, ops) {
  const notes = structuredClone(base);
  const out = [];
  const used = new Set(notes.items.map((n) => n.id));
  for (const op of ops) {
    if (op.t === 'note-add' && used.has(op.item.id)) {
      const same = notes.items.find((n) => n.id === op.item.id);
      if (JSON.stringify(same) === JSON.stringify(op.item)) continue;
      const item = { ...op.item, id: newId(used) };
      notes.items.push(structuredClone(item));
      out.push({ ...op, item });
      continue;
    }
    if (applyNoteOp(notes, op)) {
      if (op.t === 'note-add') used.add(op.item.id);
      out.push(op);
    }
  }
  return { notes, ops: out };
}

/** 保存のときにぶつかった行を、メモの提案・コメントに変える（相手の文が消えないように）。 */
export function conflictNotes(conflicts, used, at) {
  const items = [];
  for (const c of conflicts) {
    if (c.kind === 'both') {
      items.push({
        id: newId(used), type: 'proposal', op: 'replace', line: c.id,
        before: fragment([c.mine]), after: fragment([c.theirs]),
        reason: '保存のとき、AI か別の端末でも同じ行が変わっていました。あなたの文を残し、相手の文をこの提案に置きました。',
        status: 'pending', by: '同時の変更', at,
      });
    } else if (c.kind === 'gone') {
      items.push({
        id: newId(used), type: 'comment', line: null,
        body: `直した行が、保存の前に AI か別の端末で消されていました。直した文：\n${fragment([c.mine])}`,
        status: 'answered', by: 'app', at,
      });
    } else if (c.kind === 'kept') {
      items.push({
        id: newId(used), type: 'comment', line: c.id,
        body: 'この行を消そうとしましたが、保存の前に AI か別の端末で直されていたので、消していません。',
        status: 'answered', by: 'app', at,
      });
    }
  }
  return items;
}

/** 台本の操作から、直しの記録（voice/edits）に足す行を作る。提案の取り込みは別に記録するので除く。 */
export function editLog(ops, script, at) {
  const out = [];
  for (const op of ops) {
    if (op.src) continue;
    if (op.t === 'edit') {
      const before = fragment([op.from]);
      const after = fragment([op.to]);
      if (before !== after) out.push({ at, script, line: op.id, kind: 'edit', before, after });
    } else if (op.t === 'insert') {
      out.push({ at, script, line: op.block.id, kind: 'insert', after: fragment([op.block]) });
    } else if (op.t === 'delete') {
      out.push({ at, script, line: op.id, kind: 'delete', before: fragment([op.block]) });
    }
  }
  return out;
}

export function nowIso(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
    + `${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}

export function monthKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
