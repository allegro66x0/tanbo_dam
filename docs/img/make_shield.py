"""親機用シールド(秋月 AE-RasPi-Universal、65 × 56 mm)の部品の並べ方(shield.svg)を作る。

    py -3 docs/img/make_shield.py

上から見た図(Pi 4 の USB・LAN を右に置いた向き。40 ピンは上の辺、1 番は左端の内側の列)。
位置は計画で、はんだ付けのときに現物の穴に合わせて決める。正は docs/plan_shield.md。
"""
from __future__ import annotations

from pathlib import Path
from xml.sax.saxutils import escape

S = 10.0                # 1 mm あたりの px
OX, OY = 60, 84         # 基板の左上
BW, BH = 65, 56
W, H = int(OX + BW * S + 330), int(OY + BH * S + 70)
FONT = "'BIZ UDPGothic', 'Meiryo', 'Hiragino Sans', 'Noto Sans JP', sans-serif"

C = {
    "hc": ("#eceff1", "#607d8b", "#263238"),
    "i2c": ("#f3e5f5", "#8e24aa", "#4a148c"),
    "temp": ("#fff3e0", "#f57c00", "#8a3a00"),
    "rain": ("#e3f2fd", "#1e88e5", "#0d47a1"),
}
out: list[str] = []


def X(mm): return OX + mm * S
def Y(mm): return OY + mm * S


def t(x, y, s, size: float = 12, anchor="start", fill="#212121", weight="normal"):
    out.append(f'<text x="{x}" y="{y}" font-size="{size}" text-anchor="{anchor}" fill="{fill}" '
               f'font-weight="{weight}" dominant-baseline="middle">{escape(s)}</text>')


def rect(x, y, w, h, fill, stroke, rx=2, sw=1.5, dash=None):
    d = f' stroke-dasharray="{dash}"' if dash else ""
    out.append(f'<rect x="{X(x)}" y="{Y(y)}" width="{w * S}" height="{h * S}" rx="{rx}" fill="{fill}" '
               f'stroke="{stroke}" stroke-width="{sw}"{d}/>')


def xh4(x, y, kind, name, pins):
    """XH 4 ピン(本体 12.4 × 6 mm 程度)。左が 1 番(▲)。"""
    fill, stroke, color = C[kind]
    rect(x, y, 12.4, 6, fill, stroke)
    for i, p in enumerate(pins):
        cx = x + 2.45 + i * 2.5
        out.append(f'<circle cx="{X(cx)}" cy="{Y(y + 4.2)}" r="{0.55 * S}" fill="{stroke}"/>')
        t(X(cx), Y(y + 1.8), p, 9, "middle", color, "bold")
    out.append(f'<path d="M{X(x + 0.6)} {Y(y + 6.0)} L{X(x + 1.6)} {Y(y + 6.0)} L{X(x + 1.1)} {Y(y + 5.2)} Z" fill="{stroke}"/>')
    t(X(x + 6.2), Y(y + 7.6), name, 11, "middle", color, "bold")


def resistor(x, y, label, color="#5d4037"):   # 横向き、長さ 7.6 mm(3 穴)
    out.append(f'<line x1="{X(x)}" y1="{Y(y)}" x2="{X(x + 7.62)}" y2="{Y(y)}" stroke="{color}" stroke-width="1.2"/>')
    out.append(f'<rect x="{X(x + 1.8)}" y="{Y(y - 0.9)}" width="{4.0 * S}" height="{1.8 * S}" rx="3" fill="#fff8e1" stroke="{color}" stroke-width="1.2"/>')
    t(X(x + 3.8), Y(y + 0.05), label, 9, "middle", color, "bold")


def build() -> str:
    out.append(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" font-family="{FONT}">')
    out.append(f'<rect width="{W}" height="{H}" fill="#ffffff"/>')
    t(OX, 26, "親機用シールドの部品の並べ方(秋月 AE-RasPi-Universal、上から見た図)", 17, "start", weight="bold")
    t(OX, 48, "Pi 4 の USB・LAN を右に置いた向き。位置は計画で、現物の穴に合わせて決める", 12, "start", "#555")

    # 基板と穴のある範囲
    out.append(f'<rect x="{X(0)}" y="{Y(0)}" width="{BW * S}" height="{BH * S}" rx="{3 * S}" fill="#e8f5e9" stroke="#2e7d32" stroke-width="2"/>')
    for mx, my in [(3.5, 3.5), (61.5, 3.5), (3.5, 52.5), (61.5, 52.5)]:
        out.append(f'<circle cx="{X(mx)}" cy="{Y(my)}" r="{1.3 * S}" fill="#ffffff" stroke="#2e7d32" stroke-width="1.5"/>')
    rect(10.0, 11.5, 51.8, 42.2, "none", "#a5d6a7", rx=3, sw=1, dash="4 3")
    t(X(65.0), Y(58.2), "点線の中が穴のある範囲(約 21 × 17 穴)", 10, "end", "#558b2f")

    # 40 ピン(上の辺)と、その写しの穴
    for yy in (2.0, 4.5):   # 上 = 偶数番(基板の縁)、下 = 奇数番
        for i in range(20):
            out.append(f'<circle cx="{X(7.9 + i * 2.54)}" cy="{Y(yy)}" r="{0.6 * S}" fill="#424242"/>')
    out.append(f'<rect x="{X(6.6)}" y="{Y(0.8)}" width="{50.9 * S}" height="{4.9 * S}" rx="2" fill="none" stroke="#424242" stroke-width="1.2"/>')
    t(X(7.9), Y(6.6), "1 番", 9, "middle", "#c62828", "bold")
    t(X(32.5), Y(-0.9), "40 ピン(上の列が偶数番、下の列が奇数番。左端の下が 1 番)", 10, "middle", "#424242")
    out.append(f'<rect x="{X(6.6)}" y="{Y(5.9)}" width="{50.9 * S}" height="{4.6 * S}" rx="2" fill="none" stroke="#9e9e9e" stroke-width="1" stroke-dasharray="3 2"/>')
    t(X(32.5), Y(8.3), "40 ピンの写しの穴(ここから配線する)", 10, "middle", "#616161")

    # 左の電源の列
    for i, (lbl, color) in enumerate([("GND", "#37474f"), ("+5V", "#d32f2f"), ("+3V3", "#f29d0a")]):
        x = 2.7 + i * 2.6
        out.append(f'<line x1="{X(x)}" y1="{Y(12.2)}" x2="{X(x)}" y2="{Y(47.8)}" stroke="{color}" stroke-width="{0.9 * S}" stroke-linecap="round" opacity="0.55"/>')
        t(X(x), Y(50.2), lbl, 8, "middle", color, "bold")
    t(X(5.3), Y(10.6), "電源の列", 9, "middle", "#455a64")
    out.append(f'<circle cx="{X(17.5)}" cy="{Y(45.0)}" r="{1.6 * S}" fill="none" stroke="#bdbdbd" stroke-width="1.2"/>')
    t(X(17.5), Y(48.6), "DC ジャック用(使わない)", 8, "middle", "#9e9e9e")

    # 抵抗(分圧 3 組 + 雨量計)
    for i, x in enumerate([11.5, 27.5, 43.5]):
        resistor(x, 14.2, "10k")
        resistor(x, 17.2, "20k")
    t(X(36.0), Y(20.3), "ECHO の分圧(10 kΩ / 20 kΩ)× 3 組", 10, "middle", "#5d4037")

    # XH コネクタ: HC-SR04 × 3
    for x, name in [(11.0, "HC-SR04 ①(既存)"), (27.0, "HC-SR04 ②(堰)"), (43.0, "HC-SR04 ③(堰)")]:
        xh4(x, 22.0, "hc", name, ["5V", "TRG", "ECH", "GND"])
    # I2C × 2、DS18B20
    xh4(11.0, 33.0, "i2c", "I2C(INA219)", ["3V3", "SDA", "SCL", "GND"])
    xh4(27.0, 33.0, "i2c", "I2C(INA228)", ["3V3", "SDA", "SCL", "GND"])
    xh4(43.0, 33.0, "temp", "DS18B20", ["3V3", "DQ", "—", "GND"])

    # 雨量計: 2 極の端子台 + 保護の部品
    rect(24.0, 44.5, 10.2, 7.0, C["rain"][0], C["rain"][1])
    for i, p in enumerate(["A", "B"]):
        out.append(f'<circle cx="{X(26.5 + i * 5.08)}" cy="{Y(48.0)}" r="{1.0 * S}" fill="{C["rain"][1]}"/>')
        t(X(26.5 + i * 5.08), Y(46.0), p, 9, "middle", "#0d47a1", "bold")
    t(X(29.1), Y(52.8), "雨量計(端子台)", 11, "middle", "#0d47a1", "bold")
    resistor(37.0, 45.6, "10k", "#1e88e5")
    resistor(37.0, 48.6, "1k", "#1e88e5")
    out.append(f'<rect x="{X(46.5)}" y="{Y(47.3)}" width="{2.6 * S}" height="{2.6 * S}" rx="3" fill="#e3f2fd" stroke="#1e88e5" stroke-width="1.2"/>')
    t(X(47.8), Y(48.65), "C", 9, "middle", "#0d47a1", "bold")
    t(X(51.0), Y(48.6), "0.1 µF", 9, "start", "#0d47a1")

    # 右の説明
    lx = OX + BW * S + 26
    lines = [
        ("つなぐピン(物理番号)", None, True),
        ("HC-SR04 ①: 5V=2、TRG=16、ECH=18、GND=20", "hc", False),
        ("HC-SR04 ②: TRG=11、ECH=13(堰、予定)", "hc", False),
        ("HC-SR04 ③: TRG=29、ECH=31(堰、予定)", "hc", False),
        ("  ECH はセンサ → 10 kΩ → ピン、ピン → 20 kΩ → GND", None, False),
        ("I2C ×2: 3V3=17、SDA=3、SCL=5、GND=6", "i2c", False),
        ("  2 つの口は並列(INA219 0x40、INA228 0x41)", None, False),
        ("DS18B20: 3V3=1、DQ=7、GND=9", "temp", False),
        ("  プルアップは Grove の基板にある", None, False),
        ("雨量計: A → 1 kΩ → 15(BCM 22)", "rain", False),
        ("  A と 3V3(17)の間に 10 kΩ", None, False),
        ("  15 番と GND の間に 0.1 µF", None, False),
        ("  B → GND(14)", None, False),
        ("", None, False),
        ("コネクタの並びの決まり", None, True),
        ("1 番(▲)= その口の電源、4 番 = GND", None, False),
        ("信号は真ん中の 2 本", None, False),
        ("→ 挿し間違えても 5 V が I2C や", None, False),
        ("   1-Wire の信号線に直接乗らない", None, False),
        ("口とケーブルに名前のシールを貼る", None, False),
    ]
    y = OY + 6
    for text, kind, head in lines:
        if text:
            color = C[kind][2] if kind else ("#212121" if head else "#455a64")
            t(lx, y, text, 13 if head else 11.5, "start", color, "bold" if head else "normal")
        y += 22 if head else 19
    out.append('</svg>')
    return "\n".join(out) + "\n"


if __name__ == "__main__":
    p = Path(__file__).with_name("shield.svg")
    p.write_text(build(), encoding="utf-8")
    print(p)
