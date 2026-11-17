"""雨量計(RainCounter)と温度計(DS18B20)のテスト。pty を使わないので Windows でも動く(App を使う 2 件は Linux だけ)。"""
from __future__ import annotations

import logging
import os
import sqlite3
import sys
import time

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from tanbo import config as config_mod  # noqa: E402
from tanbo import env as env_mod  # noqa: E402
from tanbo import store as store_mod  # noqa: E402

S = 1_000_000_000   # ns


# ---------------------------------------------------------------- helpers
def load_cfg(tmp_path, extra=""):
    p = tmp_path / "parent.toml"
    p.write_text(f"""
[xbee]
port = "/x"
[upload]
url = "http://127.0.0.1:9/exec"
token = "t"
[storage]
db_path = "{(tmp_path / 'tanbo.db').as_posix()}"
[control]
socket = "{(tmp_path / 'ctl.sock').as_posix()}"
{extra}
[nodes]
0 = "0013A200423ECC65"
""", encoding="utf-8")
    return config_mod.load(p)


class FakeRain(env_mod.RainCounter):
    """GPIO の代わりに、決めた立ち下がりの時刻(ns)を返す。"""

    def __init__(self, events=(), fail_open=0, **kw):
        super().__init__("/dev/null", 22, kw.pop("mm_per_tip", 0.5), **kw)
        self.events = list(events)
        self.fail_open = fail_open   # この回数だけ open に失敗する
        self.fail_read = False
        self.opened = 0

    def open(self):
        if self.fail_open:
            self.fail_open -= 1
            raise env_mod.RainError("GPIO を開けない (テスト)")
        self.opened += 1
        self._req = object()

    def close(self):
        self._req = None

    def read_events(self, timeout_s):
        if self.fail_read:
            self.fail_read = False
            raise env_mod.RainError("gpio error (テスト)")
        if not self.events:
            time.sleep(0.005)
            return []
        out, self.events = self.events[:2], self.events[2:]
        return out


def write_w1(root, dev, text):
    d = root / dev
    d.mkdir(parents=True, exist_ok=True)
    (d / "temperature").write_text(text)


# ---------------------------------------------------------------- 設定
def test_config_without_sections(tmp_path):
    cfg = load_cfg(tmp_path)
    assert cfg.rain is None and cfg.temp is None


def test_config_defaults(tmp_path):
    cfg = load_cfg(tmp_path, "[rain]\n[temp]\n")
    r, t = cfg.rain, cfg.temp
    assert (r.pin, r.chip, r.mm_per_tip, r.debounce_ms, r.min_gap_s) == (22, "/dev/gpiochip0", 0.2796, 5, 0.5)
    assert (t.w1_dir, t.air, t.box) == ("/sys/bus/w1/devices", "", "")


@pytest.mark.parametrize("extra, msg", [
    ('[local]\ntype = "gpio"\nnode = 10\n[rain]\npin = 24\n', "local.trig / echo"),
    ("[rain]\npin = 30\n", "rain.pin"),
    ("[rain]\nmm_per_tip = 0\n", "mm_per_tip"),
    ("[rain]\nmin_gap_s = 9\n", "min_gap_s"),
    ("[rain]\ndebounce_ms = 500\n", "debounce_ms"),
    ("[rain]\nport = 1\n", r"\[rain\]"),
    ('[temp]\nair = "28-a"\nbox = "28-a"\n', "同じ ID"),
])
def test_config_validation(tmp_path, extra, msg):
    with pytest.raises(config_mod.ConfigError, match=msg):
        load_cfg(tmp_path, extra)


def test_rain_pin_may_share_chip_with_local_gpio(tmp_path):
    cfg = load_cfg(tmp_path, '[local]\ntype = "gpio"\nnode = 10\n[rain]\npin = 22\n')
    assert cfg.rain.pin == 22 and cfg.local.trig == 23


# ---------------------------------------------------------------- 雨量計
def test_rain_counts_and_take_resets_window():
    r = FakeRain(min_gap_s=0.5)
    r.open()
    assert r.feed(1 * S) and r.feed(3 * S) and r.feed(10 * S)
    tips, window, total = r.take()
    assert (tips, total) == (3, 3) and window >= 0
    assert r.feed(20 * S)
    assert r.take()[0::2] == (1, 4)       # 区間は 0 に戻る、累計は戻らない
    assert r.take()[0::2] == (0, 4)       # 雨がなければ 0(None ではない)


def test_rain_ignores_too_short_gaps():
    r = FakeRain(min_gap_s=0.5)
    r.open()
    assert r.feed(1 * S)
    assert not r.feed(1 * S + S // 10)    # 0.1 秒後: チャタリング・ノイズとして捨てる
    assert r.feed(2 * S)                  # 捨てたものから 0.9 秒、数えたものから 1 秒
    assert r.take()[0] == 2


def test_rain_is_none_while_not_open():
    r = FakeRain()
    assert r.take()[0] is None            # まだ開けていない
    r.open()
    r.feed(1 * S)
    r._failed("gpio error (テスト)")      # 区間の途中で失敗
    r.open()                              # 開き直した
    r.feed(5 * S)
    tips, _, total = r.take()
    assert tips is None and total == 2   # 区間に欠けがあるので None。累計は数えたぶんだけ
    assert r.take()[0] == 0               # 次の区間からは数える


def test_rain_thread_reopens_and_counts(monkeypatch, caplog):
    monkeypatch.setattr(env_mod, "REOPEN_S", 0.01)
    r = FakeRain(events=[1 * S, 2 * S, 2 * S + 1000, 4 * S], fail_open=2)
    with caplog.at_level(logging.WARNING, logger="tanbo.env"):
        r.start()
        deadline = time.monotonic() + 5
        while r.take()[2] < 3 and time.monotonic() < deadline:
            time.sleep(0.01)
        r.stop_event.set()
        r.join(5)
    assert not r.is_alive()
    assert r._total == 3                  # 2*S+1000 はチャタリング
    assert r.opened == 1 and r.error is None
    # 同じエラーが続く間の WARNING は 1 回だけ
    assert sum("雨量計" in m for m in caplog.messages) == 1


def test_rain_thread_survives_read_error(monkeypatch):
    monkeypatch.setattr(env_mod, "REOPEN_S", 0.01)
    r = FakeRain(events=[1 * S])
    r.fail_read = True
    r.start()
    deadline = time.monotonic() + 5
    while r._total < 1 and time.monotonic() < deadline:
        time.sleep(0.01)
    r.stop_event.set()
    r.join(5)
    assert r._total == 1 and r.opened == 2   # 失敗のあと開き直して数えた


def test_rain_counter_without_device_fails_softly():
    # gpiod がない・チップがない環境では RainError(スレッドは落ちずに開き直しを待つ)
    r = env_mod.RainCounter("/dev/no-such-gpiochip", 22, 0.2796)
    with pytest.raises(env_mod.RainError):
        r.open()
    assert not r.is_open and r.take()[0] is None


# ---------------------------------------------------------------- DS18B20
@pytest.mark.parametrize("text, expect", [
    ("23125\n", 23.125),
    ("-1500", -1.5),
    ("0", 0.0),
    ("85000", None),     # 電源投入直後の値
    ("-127000", None),   # 読み失敗
    ("-45000", None),    # 範囲外
    ("abc", None),
    ("", None),
])
def test_read_ds18b20(tmp_path, text, expect):
    write_w1(tmp_path, "28-test", text)
    assert env_mod.read_ds18b20(str(tmp_path / "28-test" / "temperature")) == expect


def test_read_ds18b20_missing_file(tmp_path):
    assert env_mod.read_ds18b20(str(tmp_path / "28-none" / "temperature")) is None


def test_temp_reader_auto_detect_and_box(tmp_path):
    write_w1(tmp_path, "28-bbbb", "30000")
    write_w1(tmp_path, "28-aaaa", "12500")
    (tmp_path / "w1_bus_master1").mkdir()
    assert env_mod.TempReader(str(tmp_path)).read() == (12.5, None)                   # 最初の 1 本
    assert env_mod.TempReader(str(tmp_path), box="28-aaaa").read() == (30.0, 12.5)   # box 以外を気温に
    assert env_mod.TempReader(str(tmp_path), air="28-bbbb").read() == (30.0, None)


def test_temp_reader_warns_only_on_change(tmp_path, caplog):
    t = env_mod.TempReader(str(tmp_path), air="28-aaaa")
    with caplog.at_level(logging.INFO, logger="tanbo.env"):
        assert t.read() == (None, None)
        assert t.read() == (None, None)
        write_w1(tmp_path, "28-aaaa", "15000")
        assert t.read() == (15.0, None)
        assert t.read() == (15.0, None)
    assert sum("読めません" in m for m in caplog.messages) == 1
    assert sum("読めるようになりました" in m for m in caplog.messages) == 1


def test_temp_reader_no_probe(tmp_path):
    assert env_mod.TempReader(str(tmp_path / "nothing")).read() == (None, None)


# ---------------------------------------------------------------- 記録(health の列)
def test_store_adds_env_columns_to_old_db(tmp_path):
    path = str(tmp_path / "old.db")
    old_cols = [c for c in store_mod.HEALTH_COLS if c not in store_mod.HEALTH_ADDED]
    db = sqlite3.connect(path)
    db.executescript(store_mod.SCHEMA.split("CREATE TABLE IF NOT EXISTS health")[0])
    db.execute("CREATE TABLE health (id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL, "
               + ", ".join(f"{c}" for c in old_cols[1:]) + ", sent INTEGER NOT NULL DEFAULT 0)")
    db.execute("INSERT INTO health (ts, n_ok) VALUES (1.0, 3)")
    db.commit()
    db.close()

    st = store_mod.Store(path)
    st.add_health({"ts": 2.0, "rain_tips": 4, "rain_mm": 1.1184, "rain_window_s": 600.0,
                   "rain_total": 9, "air_c": 12.5, "box_c": None})
    rows = st.fetch_unsent("h", 10)
    assert [r["ts"] for r in rows] == [1.0, 2.0]      # 未送信の古い行も残る
    assert rows[0]["rain_tips"] is None and rows[0]["n_ok"] == 3
    assert (rows[1]["rain_tips"], rows[1]["rain_mm"], rows[1]["air_c"]) == (4, 1.1184, 12.5)
    st.close()


def _app_cls():
    pytest.importorskip("fcntl")   # sysinfo が Linux 専用
    from tanbo.main import App
    return App


def test_app_health_has_env_columns(tmp_path):
    App = _app_cls()
    w1 = tmp_path / "w1"
    write_w1(w1, "28-aaaa", "18250")
    cfg = load_cfg(tmp_path, f'[rain]\nmm_per_tip = 0.2796\n[temp]\nw1_dir = "{w1.as_posix()}"\n')
    app = App(cfg, radio=object())
    assert isinstance(app.rain, env_mod.RainCounter) and isinstance(app.temp, env_mod.TempReader)
    fake = FakeRain(mm_per_tip=0.2796)
    fake.open()
    app.rain = fake
    for t in (1, 2, 3):
        fake.feed(t * S)
    h = app._health_extra()
    assert (h["rain_tips"], h["rain_mm"], h["rain_total"], h["air_c"], h["box_c"]) == \
        (3, 0.8388, 3, 18.25, None)
    assert h["rain_window_s"] >= 0
    h2 = app._health_extra()
    assert (h2["rain_tips"], h2["rain_mm"], h2["rain_total"]) == (0, 0.0, 3)
    fake.close()
    h3 = app._health_extra()
    assert (h3["rain_tips"], h3["rain_mm"]) == (None, None)   # 雨量計が使えない区間は空
    assert app.last_env["air_c"] == 18.25
    app.store.close()


def test_app_without_env_sections(tmp_path):
    App = _app_cls()
    app = App(load_cfg(tmp_path), radio=object())
    assert app.rain is None and app.temp is None
    h = app._health_extra()
    assert not any(k in h for k in store_mod.HEALTH_ADDED)
    app.store.close()
