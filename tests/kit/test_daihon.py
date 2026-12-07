"""kit/daihon.py のテスト。python3 -m unittest discover -s tests/kit"""
import contextlib
import io
import json
import os
import shutil
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
FIX = os.path.join(HERE, "..", "fixtures")
sys.path.insert(0, os.path.join(HERE, "..", "..", "kit"))
import daihon  # noqa: E402


def rd(p):
    with open(p, encoding="utf-8") as f:
        return f.read()


class Format(unittest.TestCase):
    def test_parse_matches_shared_fixture(self):
        d = daihon.parse(rd(os.path.join(FIX, "sample.md")))
        want = json.loads(rd(os.path.join(FIX, "sample.json")))
        self.assertEqual(d["front"], want["front"])
        self.assertEqual(d["blocks"], want["blocks"])
        self.assertEqual(d["warnings"], [])

    def test_roundtrip(self):
        text = rd(os.path.join(FIX, "sample.md"))
        self.assertEqual(daihon.serialize(daihon.parse(text)), text)

    def test_ids(self):
        d = daihon.parse("A ^aaaa\nB\nC ^aaaa")
        self.assertEqual(daihon.assign_ids(d), 2)
        ids = [b["id"] for b in d["blocks"]]
        self.assertEqual(len(set(ids)), 3)
        self.assertEqual(ids[0], "aaaa")

    def test_speaker(self):
        d = daihon.parse("見てたの!? ^a111\n字幕：見てたの!?\n話者：識\nうん。 ^b111")
        self.assertEqual(d["blocks"][0]["speaker"], "識")  # 字幕の後ろに書いてもよい
        self.assertEqual(d["blocks"][0]["text"], "見てたの!?")  # 話者は読む文に入らない
        self.assertNotIn("speaker", d["blocks"][1])
        d = daihon.parse("見てたの!? ^a111\n話者：識\n字幕：見てたの!?")
        self.assertEqual(daihon.serialize(d), "見てたの!? ^a111\n話者：識\n字幕：見てたの!?\n")
        self.assertEqual(daihon.parse("## 見出し ^h111\n話者：識")["warnings"][0], "2行目：話者の前にセリフがない（メモとして残した）")

    def test_check_speaker(self):
        d = daihon.parse("---\nspeakers: カセツ, 識\n---\nカセツ：見てたの!? ^a111\nうん。 ^b111\n話者：ナレ")
        _, warns = daihon.check(d, [])
        self.assertTrue(any("「カセツ：」で始まっている" in w for w in warns))
        self.assertTrue(any("話者「ナレ」は speakers" in w for w in warns))

    def test_check(self):
        d = daihon.parse("一つ目はわかっていません。 ^a111\n二つ目もわかっていません。 ^b111\n三つ目もわかっていません。 ^c111\nいかがでしたか。 ^d111\nX ^d111")
        errors, warns = daihon.check(d, ["いかがでした"])
        self.assertEqual(len(errors), 1)
        self.assertTrue(any("NG「いかがでした」" in w for w in warns))
        self.assertTrue(any("3行続く" in w for w in warns))


class Commands(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()
        os.makedirs(os.path.join(self.root, ".git"))
        os.makedirs(os.path.join(self.root, "scripts"))
        os.makedirs(os.path.join(self.root, "voice"))
        shutil.copy(os.path.join(FIX, "sample.md"), os.path.join(self.root, "scripts", "sample01.md"))
        with open(os.path.join(self.root, "voice", "guide.md"), "w", encoding="utf-8") as f:
            f.write("# きまり\n\n<!-- daihon:ng -->\n- 消えなかった：テスト\n<!-- /daihon:ng -->\n")

    def tearDown(self):
        shutil.rmtree(self.root)

    def run_cmd(self, *args):
        out = io.StringIO()
        code = 0
        with contextlib.redirect_stdout(out):
            try:
                daihon.main(["--root", self.root, *args])
            except SystemExit as e:
                code = e.code if isinstance(e.code, int) else 1
        return code, out.getvalue()

    def notes(self):
        return json.loads(rd(os.path.join(self.root, "scripts", "sample01.notes.json")))["items"]

    def test_comment_to_proposal_to_reply(self):
        # 台本アプリが付けたメモ
        with open(os.path.join(self.root, "scripts", "sample01.notes.json"), "w", encoding="utf-8") as f:
            f.write(daihon.dump_json({"version": 1, "items": [
                {"id": "c111", "type": "comment", "line": "k6h7", "body": "言い切りが強い", "tag": "言い回し", "status": "open", "by": "me"}]}))
        code, out = self.run_cmd("todo", "sample01")
        self.assertIn("[メモ c111] ^k6h7（はじめに › 二つ目の記録）", out)
        self.assertIn("提案を出す", out)
        code, out = self.run_cmd("propose", "sample01", "--line", "k6h7", "--after", "それでも、光は消えませんでした。\\n字幕：（なし）",
                                 "--reason", "やわらかく", "--for", "c111", "--by", "codex")
        self.assertEqual(code, 0)
        items = self.notes()
        self.assertEqual(items[0]["status"], "answered")
        p = items[1]
        self.assertEqual((p["type"], p["op"], p["line"], p["by"], p["for"]), ("proposal", "replace", "k6h7", "codex", "c111"))
        self.assertEqual(p["before"], "それでも、光は消えなかった。")
        self.assertEqual(p["after"], "それでも、光は消えませんでした。\n字幕：（なし）")
        code, _ = self.run_cmd("reply", "sample01", "--comment", "c111", "--text", "案を出しました")
        self.assertEqual(self.notes()[0]["reply"], "案を出しました")
        # 2行の replace は断る
        code, _ = self.run_cmd("propose", "sample01", "--line", "k6h7", "--after", "A\\nB")
        self.assertNotEqual(code, 0)

    def test_check_uses_guide(self):
        code, out = self.run_cmd("check", "sample01")
        self.assertEqual(code, 0)
        self.assertIn("NG「消えなかった」", out)

    def test_new_list_ids(self):
        code, _ = self.run_cmd("new", "v02", "--title", "二本目")
        self.assertEqual(code, 0)
        md = rd(os.path.join(self.root, "scripts", "v02.md"))
        self.assertIn("stage: 構成", md)
        self.assertFalse(daihon.check(daihon.parse(md), [])[0])
        code, out = self.run_cmd("list")
        self.assertIn("v02", out)
        self.assertIn("sample01", out)
        with open(os.path.join(self.root, "scripts", "v02.md"), "a", encoding="utf-8") as f:
            f.write("番号のない行。\n")
        code, out = self.run_cmd("ids", "v02")
        self.assertIn("1 行に番号を振った", out)

    def test_lines_and_timing(self):
        code, out = self.run_cmd("lines", "sample01")
        d = json.loads(out)
        lines = [b for b in d["blocks"] if b["kind"] == "line"]
        self.assertEqual(lines[0], {"line": "k5c6", "kind": "line", "section": "はじめに", "say": "夜の海に、光がひとつ。", "cap": "夜の海に\n【光がひとつ】", "speaker": ""})
        self.assertEqual(lines[2]["speaker"], "記録係")
        self.assertEqual(lines[2]["cap"], "")
        self.assertEqual(lines[3]["cap"], "それでも、光は消えなかった。")
        tl = os.path.join(self.root, "tl.json")
        with open(tl, "w", encoding="utf-8") as f:
            json.dump([{"line": "k5c6", "start": 1.234, "end": 4.5}, {"line": "zzzz", "start": 0, "end": 1}], f)
        self.run_cmd("timing", "sample01", tl)
        t = json.loads(rd(os.path.join(self.root, "scripts", "sample01.timing.json")))
        self.assertEqual(t, {"total": 4.5, "lines": {"k5c6": {"t": [1.23, 4.5], "say": "夜の海に、光がひとつ。"}}})

    def test_root_found_from_subfolder(self):
        sub = os.path.join(self.root, "a", "b")
        os.makedirs(sub)
        self.assertEqual(daihon.find_root(sub), self.root)


class KitLayout(unittest.TestCase):
    """台本アプリの「台本帳の道具を入れる」と同じ形（daihon.json と daihon/）。"""

    def setUp(self):
        self.root = tempfile.mkdtemp()
        os.makedirs(os.path.join(self.root, ".git"))
        kit = os.path.join(HERE, "..", "..", "kit")
        os.makedirs(os.path.join(self.root, "daihon"))
        shutil.copy(os.path.join(kit, "templates", "daihon.json"), os.path.join(self.root, "daihon.json"))
        shutil.copy(os.path.join(kit, "templates", "guide.md"), os.path.join(self.root, "daihon", "guide.md"))

    def tearDown(self):
        shutil.rmtree(self.root)

    def run_cmd(self, *args):
        out = io.StringIO()
        code = 0
        with contextlib.redirect_stdout(out):
            try:
                daihon.main(["--root", self.root, *args])
            except SystemExit as e:
                code = e.code if isinstance(e.code, int) else 1
        return code, out.getvalue()

    def test_paths_come_from_daihon_json(self):
        r = daihon.Repo(self.root)
        self.assertEqual(r.scripts, os.path.join(self.root, "daihon", "scripts"))
        self.assertEqual(r.guide, os.path.join(self.root, "daihon", "guide.md"))
        self.assertEqual(r.edits, os.path.join(self.root, "daihon", "edits"))

    def test_no_scripts_yet_then_new(self):
        code, out = self.run_cmd("list")
        self.assertEqual(code, 0)
        self.assertIn("台本はまだない", out)
        self.run_cmd("new", "s01", "--title", "一本目")
        self.assertTrue(os.path.exists(os.path.join(self.root, "daihon", "scripts", "s01.md")))
        with open(os.path.join(self.root, "daihon", "scripts", "s01.md"), "a", encoding="utf-8") as f:
            f.write("これは、いかがでしたか。\n")
        self.run_cmd("ids", "s01")
        code, out = self.run_cmd("check", "s01")
        self.assertIn("NG「いかがでした」", out)  # 語り口のきまりは daihon/guide.md から

    def test_defaults_without_daihon_json(self):
        os.remove(os.path.join(self.root, "daihon.json"))
        r = daihon.Repo(self.root)
        self.assertEqual(r.scripts, os.path.join(self.root, "scripts"))
        self.assertEqual(r.guide, os.path.join(self.root, "voice", "guide.md"))
        code, _ = self.run_cmd("list")
        self.assertNotEqual(code, 0)  # 台本帳の形式になっていないと知らせる

    def test_partial_and_broken_json(self):
        with open(os.path.join(self.root, "daihon.json"), "w", encoding="utf-8") as f:
            f.write('{"folder": "/台本/"}')
        r = daihon.Repo(self.root)
        self.assertEqual(r.scripts, os.path.join(self.root, "台本"))
        self.assertEqual(r.guide, os.path.join(self.root, "voice", "guide.md"))
        with open(os.path.join(self.root, "daihon.json"), "w", encoding="utf-8") as f:
            f.write("{folder:")
        with self.assertRaises(SystemExit):
            daihon.Repo(self.root)


if __name__ == "__main__":
    unittest.main()
