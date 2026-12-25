"""scaffold bookkeeping (no browser): registry order — the first match wins, so a new style goes last and never takes an address from an older one"""
import json

from tools.glasslab import discover

REG = '{\r\n\t"supportedWebsites": [\r\n\t\t{\r\n\t\t\t"name": "Old",\r\n\t\t\t"matches": ["[^ ]*://[^ ]*.?example.com/[^ ]*"],\r\n\t\t\t"css": ["./styles/websites/example.css"]\r\n\t\t}\r\n\t]\r\n}\r\n'


def test_new_site_goes_last_and_keeps_crlf(tmp_path):
    p = tmp_path / "ContentScripts.json"
    p.write_bytes(REG.encode())
    assert discover.add_registry("Example", "example.com", "example.com.css", False, path=p)
    raw = p.read_bytes().decode()
    sites = json.loads(raw)["supportedWebsites"]
    assert [s["name"] for s in sites] == ["Old", "Example"]
    assert sites[1]["matches"] == ["^https?://(www\\.)?example\\.com/"]
    assert "\n" not in raw.replace("\r\n", "")


def test_registering_twice_is_a_no_op(tmp_path):
    p = tmp_path / "ContentScripts.json"
    p.write_bytes(REG.encode())
    discover.add_registry("Example", "example.com", "example.com.css", False, path=p)
    assert not discover.add_registry("Example", "example.com", "example.com.css", False, path=p)


def test_names_are_json_escaped(tmp_path):
    p = tmp_path / "ContentScripts.json"
    p.write_bytes(REG.encode())
    discover.add_registry('Say "hi"', "example.com", "example.com.css", False, path=p)
    assert json.loads(p.read_text())["supportedWebsites"][1]["name"] == 'Say "hi"'
