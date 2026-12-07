# 台本帳（daihon）

動画の台本を、PC・iPad・スマホの同じ画面で読み、直し、メモを付けるためのアプリです。
台本は GitHub のリポジトリの Markdown にあり、アプリはそれを直接読み書きします。
同じファイルを Claude Code・Codex など、どの AI も読み書きできるので、人と AI の間の受け渡しが GitHub だけで済みます。

- **動画のリポジトリをいくつでも**登録でき、一覧にまとめて出します（鍵は1つ）
- サーバーはいりません（GitHub Pages に置いた画面が、ブラウザから GitHub の API に直接つながります）
- 鍵（GitHub のアクセストークン）は端末の中だけに保存し、`api.github.com` 以外には送りません
- ホーム画面に置くと、アプリのように開けます

## できること

- 台本を、セリフ・字幕・演出・メモ・見出しに分けて見る。字幕は動画に近い見た目で出す（【 】は黄色）
- 行をタップして直す。字幕を「セリフと同じ／別に書く／なし」から選ぶ。行を足す・消す・動かす。節ごと並べ替える
- 行や、行の一部を選んで **メモ**（AI への頼みごと）を付ける
- AI が出した **提案** を、違いに色を付けて見せる。「取り込む」「直して取り込む」「却下」
- 取り込み・却下・自分の直しを **直しの記録** に残す（AI が語り口の手本として読む）
- **NG の言い回し**（決まり文句など）に印。セリフの一部を選んで NG に足せる
- 同じ語尾が3行続く・長すぎる行に印。尺の目安（書き出した秒数があれば、その秒数）
- 動画の秒数（例：1:23。iPhone では 1.23 でもよい）から、その行へ飛ぶ
- 保存する前の直しは端末に残る（電波が切れても、画面を閉じても消えない）
- AI か別の端末が同じ時に直していたら、こちらの文を残し、相手の文を提案として残す（どちらも消えない）
- AI が新しい枝（ブランチ）に記録したら、そのリポジトリの所で知らせる
- 台本のないリポジトリには **台本帳の道具を入れる**（下の「ほかのリポジトリを台本帳にする」）

## リポジトリの中のファイル

| ファイル | 中身 |
|---|---|
| `daihon.json` | 下の場所（`folder`・`guide`・`edits`）。なければ `scripts`・`voice/guide.md`・`voice/edits` |
| `<folder>/<id>.md` | 台本（下の書き方） |
| `<folder>/<id>.notes.json` | メモと提案 |
| `<folder>/<id>.timing.json` | 行ごとの秒数（動画を書き出す道具が作る。アプリは読むだけ） |
| `<guide>` | 語り口のきまり。`<!-- daihon:ng -->` と `<!-- /daihon:ng -->` の間の「- 語句：理由」が NG の一覧 |
| `<edits>/YYYY-MM.jsonl` | 直しの記録（1行に1件） |

場所はリポジトリの `daihon.json` に書くので、どの端末・どの AI も同じ場所を使います（端末ごとの設定はいりません）。

### 台本の書き方（`<id>.md`）

```
---
id: demo01
title: 見本：山の上の三つの光
stage: 推敲
---

## はじめに ^h001
〔演出〕暗転から、低い音（1.5秒） ^d001
ある夜、山の上に三つの光が並びました。 ^l001
字幕：山の上に【三つの光】
〔無音〕 ^l004
字幕：【問題の映像】
〔メモ〕ここで地図を出す ^n001
```

- 行の終わりの ` ^xxxx` は行の番号。直し・メモ・提案は、この番号で行を指します。消したり変えたりしないこと
- `#`〜`###` は見出し、`〔演出〕` は演出、`〔メモ〕` はメモ、`〔無音〕` は読まない行。それ以外はセリフ
- `字幕：` は直前のセリフの字幕（`／` で改行、`（なし）` で字幕なし）。書かなければセリフと同じ
- `stage`（段階）は `構成`・`台本`・`推敲`・`確定`。`推敲` と `確定` では、AI は台本を直接変えず、`notes.json` に提案を出す

くわしい取り決め（AI 向け）は [`kit/RULES.md`](kit/RULES.md)。

## ほかのリポジトリを台本帳にする（キット）

`kit/` は、どの動画のリポジトリにも入れられる共通の部品です。

| ファイル | 入る場所 | 中身 |
|---|---|---|
| `kit/templates/daihon.json` | `daihon.json` | 台本などの場所（`daihon/scripts` など） |
| `kit/daihon.py` | `daihon/daihon.py` | AI が使う道具（Python 3.8 以上・追加の部品なし）：`new`・`todo`・`check`・`ids`・`propose`・`reply`・`lines`・`timing`・`list` |
| `kit/RULES.md` | `daihon/RULES.md` | AI の取り決め（段階ごとに何をしてよいか・頼まれ方ごとの手順・形式） |
| `kit/SETUP.md` | `daihon/SETUP.md` | 最初の1回の手順（AI 向け）：取り決めを AGENTS.md・CLAUDE.md につなぐ・今ある台本を移す・動画を作る道具とつなぐ |
| `kit/templates/guide.md` | `daihon/guide.md` | 語り口のきまり（NG の一覧）のひな形 |
| `kit/templates/edits-README.md` | `daihon/edits/README.md` | 直しの記録の説明 |

入れ方は2つ。どちらも、すでにあるファイルは変えません。

1. **アプリで入れる**（おすすめ）：一覧で、台本のないリポジトリの「台本帳の道具を入れる」。
   そのあと、そのリポジトリで作業している AI に、画面に出る文（「コピー」で写せる）を貼る：
   `最新を取り込んでから（git pull）、daihon/SETUP.md の手順で、このリポジトリを台本帳に対応させて。`
2. **AI に頼む**（AI がネットにつながるとき）：
   `このリポジトリを台本帳に対応させて。手順は https://raw.githubusercontent.com/flan0495/daihon/main/kit/SETUP.md`

AI の作業場所はネットにつながらないことがあるので、1. をおすすめします。

## 使い始める

1. この画面を開く（GitHub Pages の URL）。**iPhone・iPad は、先に共有ボタンから「ホーム画面に追加」して、そのアイコンから開く**（Safari で入れた鍵は、ホーム画面のアプリには引き継がれないことがある）
2. GitHub で鍵を作る：右上のアイコン →「Settings」→「Developer settings」→「Personal access tokens」→「Fine-grained tokens」→「Generate new token」
   - Expiration：1年くらい（Custom）
   - Repository access：「Only select repositories」で、台本を置く動画のリポジトリを全部
   - Permissions：「Contents」を「Read and write」（「Add permissions」ボタンがある画面なら、それで「Contents」を選ぶ）
3. 画面の設定に鍵を貼り、リポジトリ（「持ち主/名前」か URL）を1つずつ「足す」→「保存」

鍵は端末ごとに1つ作ると、端末をなくしたときにその鍵だけ消せます。
動画のリポジトリが増えたら、GitHub の鍵の画面でその鍵を開いて「Edit」でリポジトリを足し、アプリの設定でも足します（「Edit」が見当たらなければ、鍵を作り直して貼り直す）。

## 開発

```bash
npm test
```

```bash
npm run test:kit
```

```bash
npm run e2e
```

- `npm test`：形式・直しの操作・点検の単体テスト
- `npm run test:kit`：`kit/daihon.py` のテスト（`python3 -m unittest discover -s tests/kit`）
- `npm run e2e`：Chromium でアプリを開き、メモリの中の偽の GitHub（リポジトリ2つ）を相手に、設定・複数のリポジトリ・道具を入れる・直し・保存・メモ・提案・重なった保存などを確かめます（Playwright が必要）。
  `SHOTS=フォルダ npm run e2e` で、スマホ・PC・iPad の画面の写真も撮ります

台本の形式は、アプリ（`js/format.js`）と Python（`kit/daihon.py`）の2か所で同じ規則にしています。
形式を変えるときは両方を変え、`tests/fixtures/sample.md` と `sample.json` を両方のテストで通してください。

手元で画面を見るとき：

```bash
npm run serve
```

ブラウザで http://localhost:8080 を開きます。

作りは素の HTML・CSS・JavaScript（ES modules）で、ビルドはいりません。

| ファイル | 役目 |
|---|---|
| `js/format.js` | 台本の読み書き |
| `js/ops.js` | 直しを「操作」として持ち、最新の台本にかけ直す。メモと直しの記録 |
| `js/check.js` | NG・語尾・尺・秒数 |
| `js/diff.js` | 提案の文字ごとの違い |
| `js/github.js` | GitHub の API（ファイルを読む・まとめて1つの commit にする） |
| `js/store.js` | 端末の中に置くもの（設定・鍵・下書き・ファイルの写し） |
| `js/app.js` | 画面 |
| `kit/` | ほかのリポジトリに入れる部品（上の「キット」） |
