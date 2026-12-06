// NG の言い回し・語尾の続き・尺の目安・秒数。pipeline/daihon.py の check と同じ規則。

export const LONG_LINE = 60;
export const BASE_CPS = 6.0; // 1秒に読む文字数の目安（tempo 1.0 のとき）。書き出した秒数があれば、それで合わせる
const SILENT_SEC = 1.5;
const GAP_SEC = 0.2;

const NG_START = '<!-- daihon:ng -->';
const NG_END = '<!-- /daihon:ng -->';

/** voice/guide.md の NG の一覧を読む。「- 語句：理由」の語句。/…/ は正規表現。 */
export function parseNg(guide) {
  if (!guide) return [];
  const s = guide.indexOf(NG_START);
  const e = guide.indexOf(NG_END, s + 1);
  if (s < 0 || e < 0) return [];
  return guide.slice(s + NG_START.length, e).split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('- '))
    .map((l) => l.slice(2).split('：')[0].trim())
    .filter(Boolean);
}

/** NG の一覧に語句を足した guide.md を返す（すでにあれば、そのまま）。 */
export function addNg(guide, phrase, reason = '') {
  const item = `- ${phrase}${reason ? '：' + reason : ''}`;
  if (parseNg(guide).includes(phrase)) return guide;
  if (!guide || guide.indexOf(NG_START) < 0 || guide.indexOf(NG_END) < 0) {
    const base = guide ? guide.replace(/\n*$/, '\n\n') : '# 語り口のきまり\n\n';
    return `${base}## NG の言い回し\n\n${NG_START}\n${item}\n${NG_END}\n`;
  }
  const e = guide.indexOf(NG_END);
  return guide.slice(0, e) + item + '\n' + guide.slice(e);
}

export function ngMatchers(list) {
  return list.map((ng) => {
    if (ng.length > 2 && ng.startsWith('/') && ng.endsWith('/')) {
      try {
        return { ng, re: new RegExp(ng.slice(1, -1), 'g') };
      } catch {
        return null;
      }
    }
    return { ng, re: new RegExp(ng.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g') };
  }).filter(Boolean);
}

/** 文を [{text, ng}] に分ける（NG の所に印を付けるため）。 */
export function highlight(text, matchers) {
  const marks = new Array(text.length).fill(null);
  for (const { ng, re } of matchers) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      if (!m[0].length) {
        re.lastIndex++;
        continue;
      }
      for (let i = m.index; i < m.index + m[0].length; i++) marks[i] = marks[i] || ng;
    }
  }
  const out = [];
  for (let i = 0; i < text.length; i++) {
    const last = out[out.length - 1];
    if (last && last.ng === marks[i]) last.text += text[i];
    else out.push({ text: text[i], ng: marks[i] });
  }
  return out;
}

export function ending(text) {
  const t = text.replace(/[。、！？!?…」』）)\s]+$/, '');
  return t.length >= 3 ? t.slice(-3) : '';
}

/** 同じ語尾が3行以上続く行の番号の集合。 */
export function repeatedEndings(blocks) {
  const out = new Set();
  let run = [];
  for (const b of blocks) {
    if (b.kind !== 'line' || !b.text) continue;
    const e = ending(b.text);
    run = run.length && e && ending(run[run.length - 1].text) === e ? [...run, b] : [b];
    if (run.length >= 3) run.forEach((x) => out.add(x.id));
  }
  return out;
}

/** 1秒あたりの文字数。書き出した秒数（timing）があれば、文が同じ行で合わせる。 */
export function charsPerSec(blocks, timing, tempo) {
  let chars = 0;
  let secs = 0;
  if (timing && timing.lines) {
    for (const b of blocks) {
      const t = b.kind === 'line' && b.text && timing.lines[b.id];
      if (t && t.say === b.text) {
        chars += b.text.length;
        secs += t.t[1] - t.t[0];
      }
    }
  }
  if (chars >= 100 && secs > 0) return chars / secs;
  return BASE_CPS * (tempo || 1);
}

/** ブロックの長さ（秒）。{sec, actual}。actual は書き出した秒数をそのまま使ったとき true。 */
export function blockSeconds(b, cps, timing) {
  const t = timing && timing.lines && timing.lines[b.id];
  if (b.kind === 'line') {
    if (t && t.say === b.text) return { sec: t.t[1] - t.t[0], actual: true };
    return { sec: b.text ? b.text.length / cps + GAP_SEC : SILENT_SEC, actual: false };
  }
  if (b.kind === 'direction') {
    const m = b.text.match(/（(\d+(?:\.\d+)?)秒）/);
    return { sec: m ? parseFloat(m[1]) : 0, actual: false };
  }
  return { sec: 0, actual: false };
}

export function formatTime(sec) {
  if (!Number.isFinite(sec)) return '';
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function formatDuration(sec) {
  if (sec < 60) return `${sec < 10 ? sec.toFixed(1) : Math.round(sec)}秒`;
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}分${String(s % 60).padStart(2, '0')}秒`;
}

/** 「1:23」「1.23」「83」「1分23秒」「1:02:03」を秒に。読めなければ null。
 *  「1.23」は、コロンを打ちにくいスマホの数字の画面のため（小数点の後ろが2けたなら 分.秒）。 */
export function parseTime(input) {
  const s = String(input).trim().replace(/[：]/g, ':').replace(/[．]/g, '.')
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/^(\d+)\.(\d{2})$/, '$1:$2');
  let m = s.match(/^(?:(\d+):)?(\d+):(\d{1,2}(?:\.\d+)?)$/);
  if (m) return (m[1] ? +m[1] * 3600 : 0) + +m[2] * 60 + +m[3];
  m = s.match(/^(?:(\d+)分)?(?:(\d+(?:\.\d+)?)秒?)?$/);
  if (m && (m[1] || m[2])) return (m[1] ? +m[1] * 60 : 0) + (m[2] ? +m[2] : 0);
  return null;
}

/** 秒数 t のところで話している（または直前の）行の番号。 */
export function lineAtTime(timing, t) {
  if (!timing || !timing.lines) return null;
  let best = null;
  for (const [id, v] of Object.entries(timing.lines)) {
    if (v.t[0] <= t + 0.05 && (!best || v.t[0] > best.start)) best = { id, start: v.t[0] };
  }
  return best && best.id;
}
