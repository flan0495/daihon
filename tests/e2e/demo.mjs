// e2e テストと画面の写真に使う、見本のリポジトリの中身（架空の動画）。

export const DEMO_MD = `---
id: demo01
title: 見本：山の上の三つの光
format: short
spec: specs/demo01.json
stage: 推敲
tempo: 1.12
---

## はじめに ^h001
〔演出〕暗転から、低い音（1.5秒） ^d001
ある夜、山の上に三つの光が並びました。 ^l001
字幕：山の上に【三つの光】
目撃した人は、十人を超えています。 ^l002
光は、ゆっくりと形を変えていきました。 ^l003
〔無音〕 ^l004
字幕：【問題の映像】

### 一つ目の記録 ^h002
撮影されたのは、午後九時すぎ。 ^l005
これは、まさに説明のつかない現象と言えるでしょう。 ^l006
字幕：説明のつかない現象
〔メモ〕ここで地図を出す ^n001

### 二つ目の記録 ^h003
光の正体は、まだ深掘りされていません。 ^l007
三つの光、いかがでしたでしょうか。 ^l008
字幕：（なし）
`;

export const DRAFT_MD = `---
id: demo02
title: 見本：海辺の足あと
format: long
spec: specs/demo02.json
stage: 構成
tempo: 1
---

## はじめに ^h101
〔メモ〕足あとが見つかった浜の様子から入る ^n101

## 第1章 見つかった日 ^h102
〔メモ〕最初の通報と、その日の天気 ^n102
`;

export const GUIDE = `# 語り口のきまり

## NG の言い回し

<!-- daihon:ng -->
- いかがでした：締めの決まり文句
- と言えるでしょう：言い切らずにぼかす
- 深掘り：はやり言葉
- まさに：強調のしすぎ
<!-- /daihon:ng -->
`;

export const DEMO_TIMING = `${JSON.stringify({
  total: 24.5,
  lines: {
    d001: { t: [0, 1.5], say: '' },
    l001: { t: [1.5, 5.2], say: 'ある夜、山の上に三つの光が並びました。' },
    l002: { t: [5.4, 8.6], say: '目撃した人は、十人を超えています。' },
    l003: { t: [8.8, 12.4], say: '光は、ゆっくりと形を変えていきました。' },
    l004: { t: [12.6, 14.1], say: '' },
    l005: { t: [14.3, 17.0], say: '撮影されたのは、午後九時すぎ。' },
    l006: { t: [17.2, 21.9], say: 'これは、まさに説明のつかない現象と言えるでしょう。' },
    l007: { t: [22.1, 24.5], say: '光の正体は、まだ深掘りされていません。' },
  },
}, null, 1)}\n`;

export function repoFiles() {
  return {
    'README.md': '# 見本のリポジトリ\n',
    'scripts/README.md': '# 台本の書き方\n',
    'scripts/demo01.md': DEMO_MD,
    'scripts/demo01.timing.json': DEMO_TIMING,
    'scripts/demo02.md': DRAFT_MD,
    'specs/demo01.json': '{}\n',
    'voice/guide.md': GUIDE,
  };
}
