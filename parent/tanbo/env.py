"""親機の地点の環境: 雨量(転倒ます型雨量計)と気温(DS18B20)。

- RainCounter: 計測のサイクルとは別のスレッドで、リードスイッチの立ち下がりをずっと待って数える。
  サイクルの終わり(health の行を作るとき)に take() で前回からの回数を受け取る
- TempReader: 1-Wire の DS18B20 を sysfs から読む。読むのに約 0.75 秒かかるので、子機の計測が終わったあとに読む

雨の強さは rain_mm / rain_window_s で出す。区間の区切りは health の行の時刻で、壁時計の 10 分境界から数秒ずれる。
転倒の時刻そのものは journal に 1 行ずつ出す(rain tip #N)。
"""
from __future__ import annotations

import glob
import logging
import os
import threading
import time
from datetime import timedelta
from typing import Optional

log = logging.getLogger(__name__)

REOPEN_S = 30.0        # GPIO を開けなかった・途中で失敗したときに開き直す間隔
WAIT_S = 1.0           # エッジを待つ 1 回の長さ(止めるときの応答の速さ)

T_MIN_C = -40.0        # これより低い値は読み失敗とみなす
T_MAX_C = 85.0         # 85.0 ℃は電源投入直後の値(変換していない)。これ以上は捨てる


class RainError(RuntimeError):
    pass


class RainCounter(threading.Thread):
    """転倒ます型雨量計のリードスイッチを数える。

    接点が閉じると GND に落ちる(プルアップ)ので、立ち下がりを 1 転倒とする。チャタリングは
    カーネルの debounce(libgpiod v2 の debounce_period)で消し、残ったものも min_gap_s より短い間隔なら捨てる。
    """

    def __init__(self, chip: str, pin: int, mm_per_tip: float, debounce_ms: int = 5,
                 min_gap_s: float = 0.5):
        super().__init__(name="rain", daemon=True)
        self.chip = chip
        self.pin = pin
        self.mm_per_tip = mm_per_tip
        self.debounce_ms = debounce_ms
        self.min_gap_ns = int(min_gap_s * 1e9)
        self.stop_event = threading.Event()
        self.error: Optional[str] = None
        self._req = None
        self._lock = threading.Lock()
        self._tips = 0                 # 前回の take() からの転倒
        self._total = 0                # 起動からの転倒(boot_id が変われば 0 から)
        self._gap = False              # この区間の途中で GPIO が使えなくなった(数え落としがありうる)
        self._since = time.monotonic()
        self._last_ns: Optional[int] = None
        self._warned: Optional[str] = None

    # ---- GPIO(テストではここを差し替える) ----------------------------------
    def open(self) -> None:
        try:
            import gpiod
            from gpiod.line import Bias, Clock, Direction, Edge
        except ImportError as e:
            raise RainError(f"gpiod (libgpiod v2 の Python バインディング) がない: {e}") from e
        self.close()
        try:
            self._req = gpiod.request_lines(self.chip, consumer="tanbo-rain", config={
                self.pin: gpiod.LineSettings(
                    direction=Direction.INPUT, edge_detection=Edge.FALLING, bias=Bias.PULL_UP,
                    debounce_period=timedelta(milliseconds=self.debounce_ms),
                    event_clock=Clock.MONOTONIC),
            })
        except Exception as e:
            self._req = None
            raise RainError(f"GPIO を開けない ({self.chip} pin={self.pin}): {e}") from e

    def close(self) -> None:
        if self._req is not None:
            try:
                self._req.release()
            except Exception as e:
                log.warning("rain gpio release error: %s", e)
        self._req = None

    @property
    def is_open(self) -> bool:
        return self._req is not None

    def read_events(self, timeout_s: float) -> list[int]:
        """timeout_s 秒までエッジを待ち、届いた立ち下がりの時刻(ns)を返す。"""
        try:
            if not self._req.wait_edge_events(timedelta(seconds=timeout_s)):
                return []
            return [ev.timestamp_ns for ev in self._req.read_edge_events()]
        except Exception as e:
            raise RainError(f"gpio error: {e}") from e

    # ---- 数える ------------------------------------------------------------
    def feed(self, ts_ns: int) -> bool:
        """立ち下がり 1 つ。数えたら True。"""
        with self._lock:
            if self._last_ns is not None and ts_ns - self._last_ns < self.min_gap_ns:
                return False
            self._last_ns = ts_ns
            self._tips += 1
            self._total += 1
            n = self._total
        log.info("rain tip #%d", n)
        return True

    def take(self) -> tuple[Optional[int], float, int]:
        """(前回からの転倒, 区間の秒数, 起動からの累計)。区間を 0 に戻す。

        いま GPIO を開けていない、または区間の途中で失敗したときは、回数は None(0 と区別する。数え落としがありうる)。
        """
        now = time.monotonic()
        with self._lock:
            tips = None if (self._gap or not self.is_open) else self._tips
            window = now - self._since
            self._tips = 0
            self._since = now
            self._gap = False
            return tips, window, self._total

    def _failed(self, err: str) -> None:
        self.close()
        with self._lock:
            self._gap = True
        if err != self._warned:
            log.warning("雨量計 (gpio pin=%d) が使えません: %s。%d 秒おきに開き直します",
                        self.pin, err, int(REOPEN_S))
            self._warned = err
        self.error = err

    def run(self) -> None:
        while not self.stop_event.is_set():
            if not self.is_open:
                try:
                    self.open()
                except RainError as e:
                    self._failed(str(e))
                    self.stop_event.wait(REOPEN_S)
                    continue
                log.info("rain gauge open: %s pin=%d (%.4f mm/tip)", self.chip, self.pin, self.mm_per_tip)
                self.error = None
                self._warned = None
            try:
                for ts in self.read_events(WAIT_S):
                    self.feed(ts)
            except RainError as e:
                self._failed(str(e))
                self.stop_event.wait(REOPEN_S)
        self.close()


def read_ds18b20(path: str) -> Optional[float]:
    """<w1_dir>/<id>/temperature(ミリ℃の整数)を読む。読めない・ありえない値は None。"""
    try:
        with open(path) as f:
            text = f.read().strip()
        c = int(text) / 1000.0
    except (OSError, ValueError):
        return None
    if not T_MIN_C <= c < T_MAX_C:   # 85.0 は電源投入直後、-127 は読み失敗
        return None
    return c


class TempReader:
    """気温(air)と箱の中(box)の DS18B20 を読む。WARNING は状態が変わったときだけ出す。"""

    def __init__(self, w1_dir: str, air: str = "", box: str = ""):
        self.w1_dir = w1_dir
        self.air = air
        self.box = box
        self._state: dict[str, bool] = {}

    def _find_air(self) -> Optional[str]:
        if self.air:
            return self.air
        for p in sorted(glob.glob(os.path.join(self.w1_dir, "28-*"))):
            name = os.path.basename(p)
            if name != self.box:
                return name
        return None

    def _read(self, role: str, dev: Optional[str]) -> Optional[float]:
        v = None if dev is None else read_ds18b20(os.path.join(self.w1_dir, dev, "temperature"))
        ok = v is not None
        if self._state.get(role) != ok:
            if ok:
                if role in self._state:
                    log.info("温度計 (%s, %s) が読めるようになりました", role, dev)
            else:
                log.warning("温度計 (%s, %s) が読めません", role, dev or f"{self.w1_dir}/28-* なし")
            self._state[role] = ok
        return v

    def read(self) -> tuple[Optional[float], Optional[float]]:
        """(気温, 箱の中)。box を設定していなければ箱の中は None。"""
        air = self._read("air", self._find_air())
        box = self._read("box", self.box) if self.box else None
        return air, box
