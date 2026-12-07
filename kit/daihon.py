#!/usr/bin/env python3
"""台本帳（daihon）の台本を読み書きする道具。どの動画のリポジトリにも置ける（Python 3.8 以上・追加の部品なし）。

  python3 daihon.py new     ID --title "題名"    # 新しい台本を「構成」の段階で作る
  python3 daihon.py todo    ID                   # 対応待ちのメモと、答え待ちの提案を、行の文と一緒に出す
  python3 daihon.py check   ID                   # 番号の重複・NG の言い回し・語尾の続き・長い行を点検
  python3 daihon.py ids     ID                   # 番号（行末の ^xxxx）がない行に番号を振る
  python3 daihon.py propose ID --line X --after "新しい文\\n字幕：…" --reason "…" [--for C] [--op replace|insert|delete] [--by codex]
  python3 daihon.py reply   ID --comment C --text "…" [--by codex]
  python3 daihon.py lines   ID                   # 台本を JSON で出す（音声・字幕・動画を作る道具が読む）
  python3 daihon.py timing  ID FILE              # 書き出した動画の秒数を <台本のフォルダ>/<ID>.timing.json に（台本アプリが使う）
  python3 daihon.py list                         # 台本の一覧と段階

ID は台本の番号（<台本のフォルダ>/<ID>.md の <ID>）か、台本のパス。
リポジトリの場所は、いまいるフォルダから上へ .git を探して決める（--root で指定もできる）。
台本のフォルダ・語り口のきまり・直しの記録の場所は、リポジトリの daihon.json に書く。
なければ scripts/・voice/guide.md・voice/edits/（台本帳の最初のリポジトリの形）。
形式と AI の取り決めは daihon/RULES.md（元は https://github.com/flan0495/daihon の kit/RULES.md）。
"""
import argparse
import datetime
import json
import os
import random
import re
import sys

ID_CHARS = "abcdefghijkmnpqrstuvwxyz23456789"  # 見間違えやすい l・o・0・1 は使わない
ID_RE = re.compile(r"\s\^([a-z0-9]{3,12})$")
HEAD_RE = re.compile(r"^(#{1,3})\s+(.*)$")
MARK_DIR, MARK_NOTE, MARK_SILENT = "〔演出〕", "〔メモ〕", "〔無音〕"
CAP_NONE = "（なし）"
STAGES = ["構成", "台本", "推敲", "確定"]
AI_EDITS_DIRECTLY = {"構成", "台本"}  # この段階までは AI が台本を直接書き換えてよい。推敲・確定は提案だけ
LONG_LINE = 60
NG_START, NG_END = "<!-- daihon:ng -->", "<!-- /daihon:ng -->"


# ---------------------------------------------------------------- 台本の形式（台本アプリの js/format.js と同じ規則）
def parse(text):
    """台本の文字列を {"front": {...}, "blocks": [...], "warnings": [...]} にする。

    blocks の要素：
      見出し {"id", "kind": "heading", "level": 1-3, "text"}
      演出   {"id", "kind": "direction", "text"}
      メモ   {"id", "kind": "note", "text"}
      セリフ {"id", "kind": "line", "text": 読ませる文（無音なら ""）, "cap": None=セリフと同じ／""=字幕なし／文字列,
             "speaker": 話者（あるときだけ）}
    """
    lines = text.replace("\r\n", "\n").split("\n")
    front, blocks, warnings = {}, [], []
    start = 0
    if lines and lines[0].strip() == "---":
        j = 1
        while j < len(lines) and lines[j].strip() != "---":
            key, sep, val = lines[j].partition(":")
            if sep and key.strip():
                front[key.strip()] = val.strip()
            j += 1
        start = j + 1
    for n in range(start, len(lines)):
        raw = lines[n].strip()
        if not raw:
            continue
        if raw.startswith("話者：") or raw.startswith("話者:"):
            val = raw[3:].strip()
            if blocks and blocks[-1]["kind"] == "line":
                if val:
                    blocks[-1]["speaker"] = val
                else:
                    blocks[-1].pop("speaker", None)
            else:
                warnings.append(f"{n + 1}行目：話者の前にセリフがない（メモとして残した）")
                blocks.append({"id": "", "kind": "note", "text": raw})
            continue
        if raw.startswith("字幕：") or raw.startswith("字幕:"):
            val = raw[3:].strip()
            if blocks and blocks[-1]["kind"] == "line":
                blocks[-1]["cap"] = "" if val == CAP_NONE else val.replace("／", "\n")
            else:
                warnings.append(f"{n + 1}行目：字幕の前にセリフがない（メモとして残した）")
                blocks.append({"id": "", "kind": "note", "text": raw})
            continue
        bid = ""
        m = ID_RE.search(raw)
        if m:
            bid, raw = m.group(1), raw[:m.start()].strip()
        h = HEAD_RE.match(raw)
        if h:
            blocks.append({"id": bid, "kind": "heading", "level": len(h.group(1)), "text": h.group(2).strip()})
        elif raw.startswith(MARK_DIR):
            blocks.append({"id": bid, "kind": "direction", "text": raw[len(MARK_DIR):].strip()})
        elif raw.startswith(MARK_NOTE):
            blocks.append({"id": bid, "kind": "note", "text": raw[len(MARK_NOTE):].strip()})
        elif raw.startswith(MARK_SILENT):
            if raw[len(MARK_SILENT):].strip():
                warnings.append(f"{n + 1}行目：〔無音〕の後ろの文は読まれない（消した）")
            blocks.append({"id": bid, "kind": "line", "text": "", "cap": None})
        else:
            blocks.append({"id": bid, "kind": "line", "text": raw, "cap": None})
    return {"front": front, "blocks": blocks, "warnings": warnings}


def block_lines(b, with_id=True):
    tail = f" ^{b['id']}" if with_id and b.get("id") else ""
    k = b["kind"]
    if k == "heading":
        return ["#" * b.get("level", 2) + " " + b["text"] + tail]
    if k == "direction":
        return [MARK_DIR + b["text"] + tail]
    if k == "note":
        return [MARK_NOTE + b["text"] + tail]
    out = [(b["text"] or MARK_SILENT) + tail]
    if b.get("speaker"):
        out.append("話者：" + b["speaker"])
    cap = b.get("cap")
    if cap is not None:
        out.append("字幕：" + (CAP_NONE if cap == "" else cap.replace("\n", "／")))
    return out


def serialize(doc):
    head = []
    if doc.get("front"):
        head = ["---"] + [f"{k}: {v}" for k, v in doc["front"].items()] + ["---", ""]
    body = []
    for i, b in enumerate(doc["blocks"]):
        if b["kind"] == "heading" and i > 0:
            body.append("")
        body.extend(block_lines(b))
    if not head and not body:
        return ""
    return "\n".join(head + body) + "\n"


def fragment(blocks):
    """提案などで使う、番号を付けない台本の断片。"""
    return "\n".join(l for b in blocks for l in block_lines(b, with_id=False))


def parse_fragment(text):
    return parse(text.strip("\n"))["blocks"]


def shown_caption(b):
    """字幕に実際に出る文（cap が None ならセリフ）。"""
    if b["kind"] != "line":
        return ""
    return b["text"] if b.get("cap") is None else b["cap"]


def new_id(used):
    while True:
        i = "".join(random.choice(ID_CHARS) for _ in range(4))
        if i not in used:
            used.add(i)
            return i


def assign_ids(doc):
    """番号のない行・重複した番号の2つ目以降に、新しい番号を振る。振った数を返す。"""
    used = {b["id"] for b in doc["blocks"] if b.get("id")}
    seen, n = set(), 0
    for b in doc["blocks"]:
        if not b.get("id") or b["id"] in seen:
            b["id"] = new_id(used)
            n += 1
        seen.add(b["id"])
    return n


# ---------------------------------------------------------------- ファイル
CONF_FILE = "daihon.json"
CONF_DEFAULTS = {"folder": "scripts", "guide": "voice/guide.md", "edits": "voice/edits"}


def load_conf(root):
    """daihon.json（台本アプリも同じものを読む）。書いていない所は CONF_DEFAULTS。"""
    conf = dict(CONF_DEFAULTS)
    path = os.path.join(root, CONF_FILE)
    if os.path.exists(path):
        try:
            data = json.loads(read(path))
        except ValueError as e:
            sys.exit(f"{CONF_FILE} が JSON として読めない：{e}")
        for k in CONF_DEFAULTS:
            v = data.get(k) if isinstance(data, dict) else None
            if isinstance(v, str) and v.strip().strip("/"):
                conf[k] = v.strip().strip("/")
    return conf


class Repo:
    def __init__(self, root):
        self.root = root
        self.conf = load_conf(root)
        at = lambda rel: os.path.join(root, *rel.split("/"))  # noqa: E731
        self.scripts = at(self.conf["folder"])
        self.guide = at(self.conf["guide"])
        self.edits = at(self.conf["edits"])

    def md(self, arg):
        if arg.endswith(".md"):
            p = os.path.abspath(arg)
            return os.path.basename(p)[:-3], p
        return arg, os.path.join(self.scripts, arg + ".md")


def find_root(start):
    d = os.path.abspath(start)
    while True:
        if os.path.exists(os.path.join(d, ".git")):
            return d
        up = os.path.dirname(d)
        if up == d:
            return os.path.abspath(start)
        d = up


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


def dump_json(obj):
    return json.dumps(obj, ensure_ascii=False, indent=1) + "\n"


def notes_path(md):
    return md[:-3] + ".notes.json"


def load_notes(md):
    p = notes_path(md)
    if not os.path.exists(p):
        return {"version": 1, "items": []}
    d = json.loads(read(p))
    d.setdefault("version", 1)
    d.setdefault("items", [])
    return d


def now():
    return datetime.datetime.now().astimezone().isoformat(timespec="seconds")


# ---------------------------------------------------------------- 点検
def ng_list(guide_path):
    """語り口のきまり（guide）の <!-- daihon:ng --> 〜 <!-- /daihon:ng --> の「- 語句」を読む。/…/ は正規表現。"""
    if not os.path.exists(guide_path):
        return []
    m = re.search(re.escape(NG_START) + r"(.*?)" + re.escape(NG_END), read(guide_path), re.S)
    out = []
    for line in (m.group(1) if m else "").split("\n"):
        line = line.strip()
        if line.startswith("- "):
            item = line[2:].split("：", 1)[0].strip()
            if item:
                out.append(item)
    return out


def ng_hits(text, ngs):
    hits = []
    for ng in ngs:
        if len(ng) > 2 and ng.startswith("/") and ng.endswith("/"):
            try:
                if re.search(ng[1:-1], text):
                    hits.append(ng)
            except re.error:
                pass
        elif ng in text:
            hits.append(ng)
    return hits


def ending(text):
    t = re.sub(r"[。、！？!?…」』）)\s]+$", "", text)
    return t[-3:] if len(t) >= 3 else ""


def check(doc, ngs):
    errors, warns = [], list(doc["warnings"])
    seen = set()
    for b in doc["blocks"]:
        if not b.get("id"):
            errors.append(f"番号のない行：{fragment([b])[:30]}（daihon.py ids で振る）")
        elif b["id"] in seen:
            errors.append(f"番号の重複 ^{b['id']}（daihon.py ids で振り直す）")
        seen.add(b.get("id"))
    stage = doc["front"].get("stage")
    if stage and stage not in STAGES:
        warns.append(f"stage「{stage}」は {'・'.join(STAGES)} のどれか")
    # 話者：front matter の speakers（「カセツ, 識」など）があれば、その中から
    listed = [s.strip() for s in re.split(r"[,、，]", doc["front"].get("speakers", "")) if s.strip()]
    known = set(listed) | {b["speaker"] for b in doc["blocks"] if b.get("speaker")}
    for b in doc["blocks"]:
        if b["kind"] != "line":
            continue
        if listed and b.get("speaker") and b["speaker"] not in listed:
            warns.append(f"話者「{b['speaker']}」は speakers（{'・'.join(listed)}）にない ^{b['id']}")
        m = re.match(r"^([^\s：:]{1,12})[：:]", b["text"])
        if m and m.group(1) in known:
            warns.append(f"セリフが「{m.group(1)}：」で始まっている（話者は次の行に「話者：{m.group(1)}」と書く。今のままだと名前も読まれる） ^{b['id']}")
    run = []
    for b in doc["blocks"]:
        if b["kind"] != "line" or not b["text"]:
            continue
        for hit in ng_hits(b["text"], ngs):
            warns.append(f"NG「{hit}」 ^{b['id']}  {b['text']}")
        if b["cap"]:
            for hit in ng_hits(b["cap"], ngs):
                warns.append(f"NG「{hit}」（字幕） ^{b['id']}  {b['cap']}")
        if len(b["text"]) > LONG_LINE:
            warns.append(f"長い（{len(b['text'])}字。2行に分けると読みやすい） ^{b['id']}  {b['text']}")
        e = ending(b["text"])
        run = run + [(e, b)] if run and e and run[-1][0] == e else [(e, b)]
        if len(run) == 3:
            warns.append(f"語尾「〜{e}」が3行続く ^{run[0][1]['id']}〜^{b['id']}")
    return errors, warns


def sections(doc):
    """行の番号 → 見出しの道すじ（「章 › 節」）。"""
    where, cur = {}, []
    for b in doc["blocks"]:
        if b["kind"] == "heading":
            cur = [x for x in cur if x["level"] < b["level"]] + [b]
        where[b["id"]] = " › ".join(x["text"] for x in cur)
    return where


# ---------------------------------------------------------------- コマンド
def need(md, sid):
    if not os.path.exists(md):
        sys.exit(f"台本がない：{md}（daihon.py list で一覧）")


def cmd_new(r, a):
    if not re.match(r"^[A-Za-z0-9][A-Za-z0-9_-]*$", a.id):
        sys.exit("ID は半角の英数字と _ - で")
    sid, md = r.md(a.id)
    if os.path.exists(md):
        sys.exit(f"もうあります：{os.path.relpath(md, r.root)}")
    used = set()
    doc = {"front": {"id": sid, "title": a.title or sid, "stage": "構成"},
           "blocks": [{"id": new_id(used), "kind": "heading", "level": 2, "text": "はじめに"},
                      {"id": new_id(used), "kind": "note", "text": "この動画で見せたいこと・流れ"}]}
    write(md, serialize(doc))
    print(f"作った：{os.path.relpath(md, r.root)}（段階：構成）")


def cmd_list(r, a):
    if not os.path.isdir(r.scripts):
        if os.path.exists(os.path.join(r.root, CONF_FILE)):
            print(f"台本はまだない（{os.path.relpath(r.scripts, r.root)}/）。daihon.py new ID で作る")
            return
        sys.exit(f"{os.path.relpath(r.scripts, r.root)}/ がない（まだ台本帳の形式になっていない。daihon/SETUP.md）")
    for name in sorted(os.listdir(r.scripts)):
        if not name.endswith(".md") or name.lower() == "readme.md":
            continue
        md = os.path.join(r.scripts, name)
        doc = parse(read(md))
        notes = load_notes(md)["items"]
        open_c = sum(n["type"] == "comment" and n.get("status") == "open" for n in notes)
        pend = sum(n["type"] == "proposal" and n.get("status") == "pending" for n in notes)
        lines = sum(b["kind"] == "line" for b in doc["blocks"])
        print(f"{name[:-3]:28} {doc['front'].get('stage', '?'):4} {lines:4}行  メモ待ち {open_c}・提案 {pend}  {doc['front'].get('title', '')}")


def cmd_ids(r, a):
    sid, md = r.md(a.id)
    need(md, sid)
    doc = parse(read(md))
    n = assign_ids(doc)
    if n:
        write(md, serialize(doc))
    print(f"{sid}: {n} 行に番号を振った")


def cmd_check(r, a):
    sid, md = r.md(a.id)
    need(md, sid)
    errors, warns = check(parse(read(md)), ng_list(r.guide))
    for e in errors:
        print("要修正 ", e)
    for w in warns:
        print("注意   ", w)
    print(f"{sid}: 要修正 {len(errors)}・注意 {len(warns)}")
    sys.exit(1 if errors else 0)


def cmd_todo(r, a):
    sid, md = r.md(a.id)
    need(md, sid)
    doc = parse(read(md))
    notes = load_notes(md)
    by_id = {b["id"]: b for b in doc["blocks"]}
    where = sections(doc)
    items = [n for n in notes["items"] if (n["type"] == "comment" and n.get("status") == "open")
             or (n["type"] == "proposal" and n.get("status") == "pending")]
    print(f"{sid}（{doc['front'].get('stage', '?')}）：対応待ちのメモ {sum(n['type'] == 'comment' for n in items)}・"
          f"答え待ちの提案 {sum(n['type'] == 'proposal' for n in items)}")
    for n in items:
        b = by_id.get(n.get("line"))
        place = (f"^{n.get('line')}" + (f"（{where.get(n.get('line'))}）" if where.get(n.get("line")) else "")) if n.get("line") else "台本全体"
        if n["type"] == "comment":
            print(f"\n[メモ {n['id']}] {place}" + (f"  分類：{n['tag']}" if n.get("tag") else ""))
            print("    行：" + (fragment([b]).replace("\n", "\n        ") if b else "（台本にない番号）"))
            if n.get("quote"):
                print(f"    「{n['quote']}」について")
            print("    " + n.get("body", "").replace("\n", "\n    "))
        else:
            print(f"\n[提案 {n['id']}・オーナーの答え待ち] {place} {n.get('op', 'replace')}：{n.get('after', '')[:40]}")
    stage = doc["front"].get("stage", "")
    if any(n["type"] == "comment" for n in items):
        print("\n→ " + ("この段階（" + stage + "）は台本を直接直してよい。直したらメモに reply する"
                        if stage in AI_EDITS_DIRECTLY else
                        "台本は直接書き換えず、daihon.py propose で提案を出す（--for にメモの番号）"))


def cmd_propose(r, a):
    sid, md = r.md(a.id)
    need(md, sid)
    doc = parse(read(md))
    by_id = {b["id"]: b for b in doc["blocks"]}
    if a.line not in by_id:
        sys.exit(f"台本に ^{a.line} がない")
    after = (a.after or "").replace("\\n", "\n")
    if a.op != "delete":
        blocks = parse_fragment(after)
        if not blocks:
            sys.exit("--after が空")
        if a.op == "replace" and len(blocks) != 1:
            sys.exit("replace の --after は1行分（セリフなら字幕の行を含めてよい）。行を足すときは --op insert")
        after = fragment(blocks)
    notes = load_notes(md)
    used = {n["id"] for n in notes["items"]}
    item = {"id": new_id(used), "type": "proposal", "op": a.op, "line": a.line}
    if a.op in ("replace", "delete"):
        item["before"] = fragment([by_id[a.line]])
    if a.op != "delete":
        item["after"] = after
    item.update({"reason": a.reason or "", "status": "pending", "by": a.by, "at": now()})
    if a.for_:
        item["for"] = a.for_
        for n in notes["items"]:
            if n["id"] == a.for_ and n["type"] == "comment" and n.get("status") == "open":
                n["status"] = "answered"
    notes["items"].append(item)
    write(notes_path(md), dump_json(notes))
    print(f"提案 {item['id']} を足した（{a.op} ^{a.line}）")


def cmd_reply(r, a):
    sid, md = r.md(a.id)
    need(md, sid)
    notes = load_notes(md)
    for n in notes["items"]:
        if n["id"] == a.comment and n["type"] == "comment":
            n["reply"] = a.text.replace("\\n", "\n")
            n["status"] = "answered"
            n["reply_by"] = a.by
            write(notes_path(md), dump_json(notes))
            print(f"メモ {a.comment} に返事をした")
            return
    sys.exit(f"メモ {a.comment} がない")


def cmd_lines(r, a):
    """音声・字幕・動画を作る道具のための出力。文は必ずここ（台本）から取る。"""
    sid, md = r.md(a.id)
    need(md, sid)
    doc = parse(read(md))
    where = sections(doc)
    out = []
    for b in doc["blocks"]:
        item = {"line": b["id"], "kind": b["kind"], "section": where.get(b["id"], "")}
        if b["kind"] == "line":
            item.update({"say": b["text"], "cap": shown_caption(b), "speaker": b.get("speaker", "")})
        else:
            item["text"] = b["text"]
            if b["kind"] == "heading":
                item["level"] = b["level"]
        out.append(item)
    print(json.dumps({"id": sid, "front": doc["front"], "blocks": out}, ensure_ascii=False, indent=1))


def cmd_timing(r, a):
    """FILE：[{"line": "k5d6", "start": 1.5, "end": 4.2}, …]（秒）。動画を作る道具が書き出しのあとに作る。"""
    sid, md = r.md(a.id)
    need(md, sid)
    by_id = {b["id"]: b for b in parse(read(md))["blocks"]}
    items = json.loads(read(a.file))
    if isinstance(items, dict):
        items = items.get("lines") or items.get("segments") or []
    lines, total = {}, 0.0
    for t in items:
        lid = t.get("line")
        if lid not in by_id:
            continue
        b = by_id[lid]
        lines[lid] = {"t": [round(float(t["start"]), 2), round(float(t["end"]), 2)],
                      "say": b["text"] if b["kind"] == "line" else ""}
        total = max(total, float(t["end"]))
    path = md[:-3] + ".timing.json"
    write(path, dump_json({"total": round(total, 2), "lines": lines}))
    print(f"書いた：{os.path.relpath(path, r.root)}（{len(lines)} 行）")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--root", help="リポジトリの場所（省くと .git を探す）")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("new"); p.add_argument("id"); p.add_argument("--title"); p.set_defaults(f=cmd_new)
    p = sub.add_parser("list"); p.set_defaults(f=cmd_list)
    for name, f in (("ids", cmd_ids), ("check", cmd_check), ("todo", cmd_todo), ("lines", cmd_lines)):
        p = sub.add_parser(name); p.add_argument("id"); p.set_defaults(f=f)
    p = sub.add_parser("propose"); p.add_argument("id"); p.add_argument("--line", required=True)
    p.add_argument("--op", choices=["replace", "insert", "delete"], default="replace")
    p.add_argument("--after"); p.add_argument("--reason"); p.add_argument("--for", dest="for_")
    p.add_argument("--by", default="claude"); p.set_defaults(f=cmd_propose)
    p = sub.add_parser("reply"); p.add_argument("id"); p.add_argument("--comment", required=True)
    p.add_argument("--text", required=True); p.add_argument("--by", default="claude"); p.set_defaults(f=cmd_reply)
    p = sub.add_parser("timing"); p.add_argument("id"); p.add_argument("file"); p.set_defaults(f=cmd_timing)
    a = ap.parse_args(argv)
    a.f(Repo(os.path.abspath(a.root) if a.root else find_root(os.getcwd())), a)


if __name__ == "__main__":
    main()
