# 直しの記録

台本アプリが、保存のたびに `YYYY-MM.jsonl` に1行ずつ足す（**AI は書き換えない**）。

```json
{"at": "2026-12-06T10:00:00+09:00", "script": "s01_example", "line": "k5d6", "kind": "edit", "before": "…", "after": "…"}
```

| kind | 意味 |
|---|---|
| `edit` | オーナーが自分で直した |
| `insert`・`delete` | オーナーが行を足した・消した |
| `accept` | AI の提案をそのまま取り込んだ（`by` に AI の名前、`reason` に AI の理由） |
| `accept-edited` | AI の提案を直してから取り込んだ（`proposed` に提案の文） |
| `reject` | AI の提案を断った（`after` が断った文） |
| `comment-done` | メモを済みにした（`body` にメモ、`reply` に AI の返事） |

台本を書く前に最近の分を読む：`tail -n 80 daihon/edits/*.jsonl`。
`before → after` はオーナーの好み、`reject` は「こう書かない」例。
