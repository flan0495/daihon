// 2つの文の違いを文字ごとに出す（提案の「いま」と「案」を見比べるため）。

/** [{op:'=', text}, {op:'-', text}, {op:'+', text}] を返す。 */
export function diffChars(a, b) {
  const A = [...a];
  const B = [...b];
  // 前後の同じ部分は先に除く（長い文でも軽く）
  let pre = 0;
  while (pre < A.length && pre < B.length && A[pre] === B[pre]) pre++;
  let suf = 0;
  while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++;
  const a2 = A.slice(pre, A.length - suf);
  const b2 = B.slice(pre, B.length - suf);
  const n = a2.length;
  const m = b2.length;
  const out = [];
  const push = (op, ch) => {
    const last = out[out.length - 1];
    if (last && last.op === op) last.text += ch;
    else out.push({ op, text: ch });
  };
  if (pre) out.push({ op: '=', text: A.slice(0, pre).join('') });
  if (n * m > 400000) {
    if (n) out.push({ op: '-', text: a2.join('') });
    if (m) out.push({ op: '+', text: b2.join('') });
  } else {
    const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        L[i][j] = a2[i] === b2[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a2[i] === b2[j]) {
        push('=', a2[i]);
        i++;
        j++;
      } else if (L[i + 1][j] >= L[i][j + 1]) {
        push('-', a2[i++]);
      } else {
        push('+', b2[j++]);
      }
    }
    while (i < n) push('-', a2[i++]);
    while (j < m) push('+', b2[j++]);
  }
  const mid = tidy(pre ? out.slice(1) : out);
  const res = pre ? [out[0], ...mid] : mid;
  if (suf) {
    const tail = A.slice(A.length - suf).join('');
    const last = res[res.length - 1];
    if (last && last.op === '=') last.text += tail;
    else res.push({ op: '=', text: tail });
  }
  return res;
}

/**
 * 読みやすくする：変わった所にはさまれた1字だけの「同じ」は、変わった所に含める。
 * そのあとも同じ所が少なければ（ほぼ書き換え）、前の文と後の文をそのまま並べる。
 */
function tidy(parts) {
  let cur = parts;
  for (;;) {
    const next = [];
    let del = '';
    let ins = '';
    const flush = () => {
      if (del) next.push({ op: '-', text: del });
      if (ins) next.push({ op: '+', text: ins });
      del = '';
      ins = '';
    };
    let merged = false;
    cur.forEach((p, i) => {
      const between = i > 0 && i < cur.length - 1 && cur[i - 1].op !== '=' && cur[i + 1].op !== '=';
      if (p.op === '=' && between && [...p.text].length <= 1) {
        del += p.text;
        ins += p.text;
        merged = true;
      } else if (p.op === '-') del += p.text;
      else if (p.op === '+') ins += p.text;
      else {
        flush();
        next.push({ ...p });
      }
    });
    flush();
    cur = next;
    if (!merged) break;
  }
  const same = cur.filter((p) => p.op === '=').reduce((n, p) => n + [...p.text].length, 0);
  const changed = cur.filter((p) => p.op !== '=').reduce((n, p) => n + [...p.text].length, 0);
  if (same && same * 2 < changed) {
    const a = cur.filter((p) => p.op !== '+').map((p) => p.text).join('');
    const b = cur.filter((p) => p.op !== '-').map((p) => p.text).join('');
    return [{ op: '-', text: a }, { op: '+', text: b }];
  }
  return cur;
}
