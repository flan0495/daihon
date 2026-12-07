// 台本（<id>.md）の読み書き。kit/daihon.py（Python。AI が使う道具）と同じ規則。
// 変えるときは両方を変え、tests/fixtures/sample.md と sample.json を両方のテストで通す。

export const MARK = { direction: '〔演出〕', note: '〔メモ〕', silent: '〔無音〕' };
export const CAP_NONE = '（なし）';
export const STAGES = ['構成', '台本', '推敲', '確定'];
export const AI_EDITS_DIRECTLY = new Set(['構成', '台本']);
export const KIND_LABEL = { line: 'セリフ', direction: '演出', note: 'メモ', heading: '見出し' };

const ID_RE = /\s\^([a-z0-9]{3,12})$/;
const HEAD_RE = /^(#{1,3})\s+(.*)$/;
const ID_CHARS = 'abcdefghijkmnpqrstuvwxyz23456789'; // 見間違えやすい l・o・0・1 は使わない

/**
 * 台本の文字列を { front, blocks, warnings } にする。
 * blocks:
 *   見出し {id, kind:'heading', level, text}
 *   演出   {id, kind:'direction', text}
 *   メモ   {id, kind:'note', text}
 *   セリフ {id, kind:'line', text（無音なら ''）, cap（null=セリフと同じ／''=字幕なし／文字列）, speaker?（話者。あるときだけ）}
 */
export function parse(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const front = {};
  const blocks = [];
  const warnings = [];
  let start = 0;
  if (lines.length && lines[0].trim() === '---') {
    let j = 1;
    while (j < lines.length && lines[j].trim() !== '---') {
      const k = lines[j].indexOf(':');
      if (k >= 0) {
        const key = lines[j].slice(0, k).trim();
        if (key) front[key] = lines[j].slice(k + 1).trim();
      }
      j++;
    }
    start = j + 1;
  }
  for (let n = start; n < lines.length; n++) {
    let raw = lines[n].trim();
    if (!raw) continue;
    if (raw.startsWith('話者：') || raw.startsWith('話者:')) {
      const val = raw.slice(3).trim();
      const prev = blocks[blocks.length - 1];
      if (prev && prev.kind === 'line') {
        if (val) prev.speaker = val;
        else delete prev.speaker;
      } else {
        warnings.push(`${n + 1}行目：話者の前にセリフがない（メモとして残した）`);
        blocks.push({ id: '', kind: 'note', text: raw });
      }
      continue;
    }
    if (raw.startsWith('字幕：') || raw.startsWith('字幕:')) {
      const val = raw.slice(3).trim();
      const prev = blocks[blocks.length - 1];
      if (prev && prev.kind === 'line') {
        prev.cap = val === CAP_NONE ? '' : val.replace(/／/g, '\n');
      } else {
        warnings.push(`${n + 1}行目：字幕の前にセリフがない（メモとして残した）`);
        blocks.push({ id: '', kind: 'note', text: raw });
      }
      continue;
    }
    let id = '';
    const m = raw.match(ID_RE);
    if (m) {
      id = m[1];
      raw = raw.slice(0, m.index).trim();
    }
    const h = raw.match(HEAD_RE);
    if (h) {
      blocks.push({ id, kind: 'heading', level: h[1].length, text: h[2].trim() });
    } else if (raw.startsWith(MARK.direction)) {
      blocks.push({ id, kind: 'direction', text: raw.slice(MARK.direction.length).trim() });
    } else if (raw.startsWith(MARK.note)) {
      blocks.push({ id, kind: 'note', text: raw.slice(MARK.note.length).trim() });
    } else if (raw.startsWith(MARK.silent)) {
      if (raw.slice(MARK.silent.length).trim()) warnings.push(`${n + 1}行目：〔無音〕の後ろの文は読まれない（消した）`);
      blocks.push({ id, kind: 'line', text: '', cap: null });
    } else {
      blocks.push({ id, kind: 'line', text: raw, cap: null });
    }
  }
  return { front, blocks, warnings };
}

/** 1つのブロックを台本の行（字幕の行を含む）にする。 */
export function blockLines(b, withId = true) {
  const tail = withId && b.id ? ` ^${b.id}` : '';
  switch (b.kind) {
    case 'heading': return ['#'.repeat(b.level || 2) + ' ' + b.text + tail];
    case 'direction': return [MARK.direction + b.text + tail];
    case 'note': return [MARK.note + b.text + tail];
    default: {
      const out = [(b.text || MARK.silent) + tail];
      if (b.speaker) out.push('話者：' + b.speaker);
      if (b.cap !== null && b.cap !== undefined) out.push('字幕：' + (b.cap === '' ? CAP_NONE : b.cap.replace(/\n/g, '／')));
      return out;
    }
  }
}

export function serialize(doc) {
  const head = Object.keys(doc.front || {}).length
    ? ['---', ...Object.entries(doc.front).map(([k, v]) => `${k}: ${v}`), '---', '']
    : [];
  const body = [];
  doc.blocks.forEach((b, i) => {
    if (b.kind === 'heading' && i > 0) body.push('');
    body.push(...blockLines(b));
  });
  if (!head.length && !body.length) return '';
  return [...head, ...body].join('\n') + '\n';
}

/** 提案などで使う、番号を付けない台本の断片。 */
export function fragment(blocks) {
  return blocks.flatMap((b) => blockLines(b, false)).join('\n');
}

export function parseFragment(text) {
  return parse(text.replace(/^\n+|\n+$/g, '')).blocks;
}

export function newId(used) {
  for (;;) {
    let id = '';
    for (let i = 0; i < 4; i++) id += ID_CHARS[Math.floor(Math.random() * ID_CHARS.length)];
    if (!used.has(id)) {
      used.add(id);
      return id;
    }
  }
}

/** 番号のない行・重複した番号の2つ目以降に、新しい番号を振る。振った数を返す。 */
export function assignIds(doc) {
  const used = new Set(doc.blocks.filter((b) => b.id).map((b) => b.id));
  const seen = new Set();
  let n = 0;
  for (const b of doc.blocks) {
    if (!b.id || seen.has(b.id)) {
      b.id = newId(used);
      n++;
    }
    seen.add(b.id);
  }
  return n;
}

export function missingIds(doc) {
  const seen = new Set();
  return doc.blocks.some((b) => {
    const bad = !b.id || seen.has(b.id);
    seen.add(b.id);
    return bad;
  });
}

export function cloneBlock(b) {
  return b.kind === 'line' ? { id: b.id, kind: b.kind, text: b.text, cap: b.cap ?? null, ...(b.speaker ? { speaker: b.speaker } : {}) }
    : b.kind === 'heading' ? { id: b.id, kind: b.kind, level: b.level, text: b.text }
      : { id: b.id, kind: b.kind, text: b.text };
}

export function sameBlock(a, b) {
  if (!a || !b) return a === b;
  return fragment([a]) === fragment([b]);
}

/** 字幕に実際に出る文（cap が null ならセリフ）。 */
export function shownCaption(b) {
  if (b.kind !== 'line') return '';
  return b.cap === null || b.cap === undefined ? b.text : b.cap;
}
