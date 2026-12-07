# 台本帳の取り決め（AI 向け。Claude Code・Codex など共通）

このリポジトリの台本は「台本帳」の形式で書く。
オーナーは **台本アプリ**（https://flan0495.github.io/daihon/ 。PC・iPad・iPhone のブラウザ）で台本を読み、直し、メモを付ける。
アプリは GitHub のこのリポジトリに直接記録する（サーバーはない）。

| 場所 | 中身 |
|---|---|
| `daihon.json` | 下の3つの場所。台本アプリも同じものを読む |
| `daihon/scripts/<id>.md` | 台本。**セリフと字幕の正** |
| `daihon/scripts/<id>.notes.json` | オーナーのメモと、AI の提案 |
| `daihon/scripts/<id>.timing.json` | 書き出した動画の、行ごとの秒数（あれば） |
| `daihon/guide.md` | 語り口のきまりと、NG の言い回し |
| `daihon/edits/YYYY-MM.jsonl` | オーナーの直しの記録（アプリが書く） |
| `daihon/daihon.py` | 道具（Python 3.8 以上。追加の部品なし） |

場所は `daihon.json` の `folder`・`guide`・`edits` で変えられる。以下は、変えていないときの場所で書く。

## いちばん大事

- **作業の前に必ず `git pull`**（オーナーが別の端末で直している）
- **セリフと字幕の正は台本（`<id>.md`）**。ほかのファイルに写した文は、台本から写し直す（写した側を直さない）
- 行末の `^xxxx` は行の番号。**消さない・変えない・使い回さない**。新しい行は番号なしで書き、`python3 daihon/daihon.py ids <id>` で振る
- **段階（front matter の `stage`）で、台本を直接書き換えてよいかが決まる**
  - `構成`・`台本`：直接書き換えてよい
  - `推敲`・`確定`：**直接書き換えない**。`daihon.py propose` で提案を出し、オーナーがアプリで「取り込む／却下／直して取り込む」を選ぶ
  - 例外は、オーナーがチャットで「直接直して」と言ったときだけ
- 直した文や提案の文を、チャットに並べ直さない（オーナーはアプリで読む）。「提案を N 件出した」「どの枝に push した」だけ伝える
- 台本アプリが開くのは、オーナーがアプリで選んだ枝（ふつうは既定の枝）。**それ以外の枝に push したら、枝の名前をオーナーに伝える**（アプリの「枝：」で切り替えれば見られる）

## 頼まれ方ごとの手順

### 「台本を書いて」（新しい動画）
1. `daihon/guide.md` と、直しの記録の最近の分（`tail -n 80 daihon/edits/*.jsonl`）を読む。`reject` は「こう書かない」例
2. **まず構成だけ**：`python3 daihon/daihon.py new <id> --title "題名"`（`stage: 構成` で作られる）。`##`・`###` の見出し、`〔演出〕`、`〔メモ〕`（その節で何を見せ、何を引きにするか）で流れを書く。セリフはまだ書かない
3. `ids` → `check` → commit・push して、**オーナーの確認を待つ**（構成が決まる前にセリフを書かない。手戻りの元）
4. 「セリフを書いて」と言われたら `stage: 台本` にして、セリフと字幕を書く → `ids` → `check`（注意が出た所は直す）→ commit・push
5. オーナーがアプリで読み、`推敲` に切り替える

### 「メモに対応して」「コメントを見て直して」
1. `git pull` → `python3 daihon/daihon.py todo <id>`（対応待ちのメモが、行の文と一緒に出る）
2. メモごとに：
   - `推敲`・`確定`：`python3 daihon/daihon.py propose <id> --line <番号> --after "新しい文\n字幕：…" --reason "何をどう変えたか" --for <メモの番号> --by <自分の名前>`
     - 行を足す：`--op insert`（`--line` の行の後ろに入る）。消す：`--op delete`
     - 1つのメモに案を2つ出してもよい（オーナーが選ぶ）
   - `構成`・`台本`：台本を直接直し、`python3 daihon/daihon.py reply <id> --comment <番号> --text "こう直した"`
   - 意味がわからない・事実の確認が要る：勝手に決めず `reply` で聞く
3. `check` → commit・push。オーナーには「提案を N 件出した」とだけ伝える

### 「動画にして」「台本を反映して」
1. `git pull` → `python3 daihon/daihon.py check <id>`
2. 音声・字幕・映像を作る道具には、台本の文を `python3 daihon/daihon.py lines <id>` の JSON から渡す（このリポジトリでのつなぎ方は、AGENTS.md の「台本（台本帳）」の節）
3. 書き出したら、行ごとの秒数を `[{"line": "番号", "start": 秒, "end": 秒}, …]` の JSON にして `python3 daihon/daihon.py timing <id> そのファイル`。できた `<id>.timing.json` を commit・push する（アプリで「動画の 1:23 の行」を探せるようになる）

### 「直しの記録から語り口のきまりを更新して」
`daihon/edits/*.jsonl` を読み、くり返し出てくる直し方を、`daihon/guide.md` の「オーナーの直しから見えたこと」と NG の言い回しに足す案を作る。差分を見せて、オーナーが良いと言ってから commit する。

## 台本の形式（`<id>.md`）

```markdown
---
id: s01_example
title: 動画のタイトル
format: short
stage: 推敲
tempo: 1.12
---

## 章の見出し ^h1a2
### 節の見出し ^h2b3
〔演出〕地図：海の上 ^d3c4
2015年、ある海の上。 ^k5d6
字幕：2015年／【ある海の上】
見てたの!? ^k6d7
話者：識
〔無音〕 ^k7e8
字幕：「見えた！」／（現場の声）
〔メモ〕ここで少し間を置きたい ^n9f2
```

- **front matter**（`---` の間）：`id`・`title`・`format`（`short`／`long`）・`stage`・`tempo`（話す速さ。尺の目安に使う。なくてもよい）・`speakers`（話者の一覧。例 `speakers: カセツ, 識`。なくてもよい）。ほかの項目を足してもよい（アプリはそのまま残す）
- **`stage`（段階）**：`構成` → `台本` → `推敲` → `確定`
- **行の種類**
  - `## 見出し`・`### 見出し`：章・節。台本アプリの「構成」に出る
  - `〔演出〕…`：画面・音の指示。読まれない
  - `〔メモ〕…`：自由なメモ。読まれない
  - `〔無音〕`：ナレーションのない場面（字幕だけ出すとき）
  - それ以外の行：**セリフ**（ナレーションで読む文）。1行に1つ
  - `字幕：…`：すぐ上のセリフの字幕。`／` で改行、`【】` で黄色。`字幕：（なし）` は字幕を出さない。字幕の行がなければ、セリフをそのまま字幕にする
  - `話者：…`：すぐ上のセリフを言う人。書かなければナレーション。**セリフの行に「カセツ：見てたの!?」と書かない**（名前まで読まれる。`check` が知らせる）
- **行末の `^xxxx` は行の番号**。メモ・提案・秒数・動画を作る道具は、この番号で行を指す
- セリフは**読ませる文**、字幕は**見せる文**。読み方を音声合成に合わせたいときは、セリフをかなにして字幕に漢字を残す（例：セリフ「えりすぐりの」・字幕「選りすぐりの」）

## メモと提案（`<id>.notes.json`）

```json
{
 "version": 1,
 "items": [
  {"id": "c3f9", "type": "comment", "line": "k5d6", "quote": "ある海の上",
   "body": "場所を先に言わない方が引きが強い", "tag": "構成", "status": "open", "by": "me", "at": "2026-12-06T10:00:00+09:00"},
  {"id": "p8x2", "type": "proposal", "op": "replace", "line": "k5d6",
   "before": "2015年、ある海の上。\n字幕：2015年／【ある海の上】",
   "after": "2015年。舞台は、ある海の上。\n字幕：2015年／【ある海の上】",
   "reason": "場所を後ろに回した", "for": "c3f9", "status": "pending", "by": "claude", "at": "2026-12-06T11:00:00+09:00"}
 ]
}
```

- **メモ**（`type: comment`）：オーナーがアプリで付ける。`quote` は行の中の選んだ部分。`tag` は 言い回し・構成・演出・字幕・事実・その他
  - `status`：`open`（AI の対応待ち）→ `answered`（AI が提案・返事をした）。AI の返事は `reply`
  - オーナーが「済み」にすると、ファイルから消え、直しの記録に残る
- **提案**（`type: proposal`）：AI が出す。`op` は `replace`（差し替え）・`insert`（`line` の行の後ろに足す）・`delete`（消す）
  - `before`・`after` は台本の書き方の断片（番号なし）。セリフの差し替えなら `字幕：` の行も含めてよい
  - 取り込まれる・断られると、アプリがファイルから消し、直しの記録に残す
- **手で書かない**。`daihon.py propose`・`daihon.py reply` を使う（形を間違えない）

## 直しの記録（`daihon/edits/YYYY-MM.jsonl`）

- 台本アプリが保存のたびに足す。**AI は書き換えない**
- `before → after` がオーナーの好み。`reject` は断られた案（こう書かない例）。新しく書く前に必ず読む（くわしくは `daihon/edits/README.md`）

## コマンド早見表

```bash
python3 daihon/daihon.py list                     # 台本の一覧と段階
python3 daihon/daihon.py new     <id> --title "…" # 新しい台本（構成の段階）
python3 daihon/daihon.py todo    <id>             # 対応待ちのメモと、答え待ちの提案
python3 daihon/daihon.py check   <id>             # 番号・NG・語尾の続き・長い行
python3 daihon/daihon.py ids     <id>             # 番号を振る
python3 daihon/daihon.py propose <id> --line <番号> --after "…" --reason "…" [--for <メモ>] [--op insert|delete] [--by codex]
python3 daihon/daihon.py reply   <id> --comment <番号> --text "…" [--by codex]
python3 daihon/daihon.py lines   <id>             # 台本を JSON で（動画を作る道具が読む）
python3 daihon/daihon.py timing  <id> <file>      # 書き出した秒数を <id>.timing.json に
```

このファイルと `daihon/daihon.py` は、台本帳の共通の部品（元は https://github.com/flan0495/daihon の `kit/`）。
このリポジトリだけの決まりは、ここではなく `AGENTS.md` の「台本（台本帳）」の節に書く。
