"""親機用シールド(秋月 AE-RasPi-Universal、65 × 56 mm)の配置図(shield.svg)を作る。

    py -3 docs/img/make_shield.py

上から見た図(Pi 4 の USB・LAN を右に置いた向き。40 ピンは上の辺、1 番は左端の下の列)。
穴は「列 1〜21(左→右)× 行 1〜17(上→下)」で呼ぶ。秋月の寸法図から読んだ位置なので、はんだ付けの前に現物の穴で確かめる。
**裏で配線するときは左右が逆になる**。正は docs/plan_shield.md の「部品の並べ方」。
"""
from __future__ import annotations

from pathlib import Path
from xml.sax.saxutils import escape

S = 10.0                    # 1 mm あたりの px
OX, OY = 70, 96             # 基板の左上
BW, BH = 65, 56
W, H = int(OX + BW * S + 470), int(OY + BH * S + 90)
FONT = "'BIZ UDPGothic', 'Meiryo', 'Hiragino Sans', 'Noto Sans JP', sans-serif"

C = {   # 塗り, 線, 文字
    "hc": ("#eceff1", "#607d8b", "#263238"),
    "i2c": ("#f3e5f5", "#8e24aa", "#4a148c"),
    "temp": ("#fff3e0", "#f57c00", "#8a3a00"),
    "rain": ("#e3f2fd", "#1e88e5", "#0d47a1"),
}
BUS = {"3V3": "#f29d0a", "5V": "#d32f2f", "GND": "#37474f"}
out: list[str] = []


def gx(col: float) -> float:    # 列(1〜21)→ mm
    return 10.4 + 2.54 * (col - 1)


def gy(row: float) -> float:    # 行(1〜17)→ mm
    return 12.2 + 2.54 * (row - 1)


def X(mm): return OX + mm * S
def Y(mm): return OY + mm * S


def t(x, y, s, size: float = 12, anchor="start", fill="#212121", weight="normal"):
    out.append(f'<text x="{x}" y="{y}" font-size="{size}" text-anchor="{anchor}" fill="{fill}" '
               f'font-weight="{weight}" dominant-baseline="middle">{escape(s)}</text>')


def hole(xmm, ymm, color="#a5d6a7", r=0.45):
    out.append(f'<circle cx="{X(xmm)}" cy="{Y(ymm)}" r="{r * S}" fill="none" stroke="{color}" stroke-width="1"/>')


def bus(row, c1, c2, kind, label=None):
    y = Y(gy(row))
    out.append(f'<line x1="{X(gx(c1))}" y1="{y}" x2="{X(gx(c2))}" y2="{y}" stroke="{BUS[kind]}" stroke-width="5" '
               f'stroke-linecap="round" opacity="0.45"/>')
    if label:
        t(X(BW) + 8, y, label, 10, "start", BUS[kind], "bold")


def vwire(col, r1, r2, color, width=3, dash=None):
    d = f' stroke-dasharray="{dash}"' if dash else ""
    out.append(f'<line x1="{X(gx(col))}" y1="{Y(gy(r1))}" x2="{X(gx(col))}" y2="{Y(gy(r2))}" stroke="{color}" '
               f'stroke-width="{width}" opacity="0.55" stroke-linecap="round"{d}/>')


def xh4(col, row, kind, name, pins, hdr):
    """XH 4 ピン。ピンは (col〜col+3, row)。本体は上下に約 6 mm。左が 1 番(▲)。hdr は各ピンの行き先。"""
    fill, stroke, color = C[kind]
    x0, y0 = X(gx(col) - 1.3), Y(gy(row) - 3.4)
    out.append(f'<rect x="{x0}" y="{y0}" width="{(2.54 * 3 + 2.6) * S}" height="{6.0 * S}" rx="3" '
               f'fill="{fill}" stroke="{stroke}" stroke-width="1.6" opacity="0.92"/>')
    for i, (p, h) in enumerate(zip(pins, hdr)):
        cx, cy = X(gx(col + i)), Y(gy(row))
        out.append(f'<circle cx="{cx}" cy="{cy}" r="{0.55 * S}" fill="{stroke}"/>')
        t(cx, Y(gy(row) - 1.9), p, 8.5, "middle", color, "bold")
        t(cx, Y(gy(row) + 1.6), h, 8, "middle", "#455a64")
    out.append(f'<path d="M{X(gx(col) - 1.1)} {Y(gy(row) + 2.6)} l{1.0 * S} 0 l{-0.5 * S} {-0.8 * S} Z" fill="{stroke}"/>')
    ny = gy(row) - 4.4 if row < 10 else gy(row) + 4.3
    t(X(gx(col) + 3.8), Y(ny), name, 10.5 if row >= 10 else 11, "middle", color, "bold")


def resistor(c1, r1, c2, r2, label, color="#5d4037"):
    x1, y1, x2, y2 = X(gx(c1)), Y(gy(r1)), X(gx(c2)), Y(gy(r2))
    out.append(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{color}" stroke-width="1.4"/>')
    for x, y in ((x1, y1), (x2, y2)):
        out.append(f'<circle cx="{x}" cy="{y}" r="3" fill="{color}"/>')
    mx, my = (x1 + x2) / 2, (y1 + y2) / 2
    vert = abs(y2 - y1) > abs(x2 - x1)
    w, h = (14, 30) if vert else (30, 14)
    out.append(f'<rect x="{mx - w / 2}" y="{my - h / 2}" width="{w}" height="{h}" rx="3" fill="#fff8e1" stroke="{color}" stroke-width="1.3"/>')
    if vert:
        t(mx + 10, my, label, 9, "start", color, "bold")
    else:
        t(mx, my - 13, label, 9, "middle", color, "bold")


def build() -> str:
    out.append(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" font-family="{FONT}">')
    out.append(f'<rect width="{W}" height="{H}" fill="#ffffff"/>')
    t(OX, 26, "親機用シールド 配置図 v2(秋月 AE-RasPi-Universal、上から見た図)", 17, "start", weight="bold")
    t(OX, 50, "穴は 列 1〜21(左→右)× 行 1〜17(上→下)。色の太い線は裏の母線(銅線)。裏で配線するときは左右が逆", 12, "start", "#555")
    t(OX, 70, "ピンの下の数字は 40 ピンの物理番号(写しの穴から配線する)。寸法図から読んだ位置なので、はんだ付けの前に現物で確かめる", 12, "start", "#555")

    out.append(f'<rect x="{X(0)}" y="{Y(0)}" width="{BW * S}" height="{BH * S}" rx="{3 * S}" fill="#e8f5e9" stroke="#2e7d32" stroke-width="2"/>')
    for mx, my in [(3.5, 3.5), (61.5, 3.5), (3.5, 52.5), (61.5, 52.5)]:
        out.append(f'<circle cx="{X(mx)}" cy="{Y(my)}" r="{1.3 * S}" fill="#ffffff" stroke="#2e7d32" stroke-width="1.5"/>')
    # 自由な穴(左下の DC ジャックのあたりは除く)
    for c in range(1, 22):
        for r in range(1, 18):
            if (r >= 14 and c <= 5) or (c == 21 and r >= 16):   # DC ジャックのあたりと右下の取付穴
                continue
            hole(gx(c), gy(r))
    for c in (1, 6, 11, 16, 21):
        t(X(gx(c)), Y(gy(1) - 1.6), str(c), 8, "middle", "#689f38")
    for r in (1, 5, 10, 15, 17):
        t(X(gx(21) + 2.0), Y(gy(r)), str(r), 8, "start", "#689f38")
    # 40 ピンと写しの穴
    for yy in (2.0, 4.5):
        for i in range(20):
            out.append(f'<circle cx="{X(7.9 + i * 2.54)}" cy="{Y(yy)}" r="{0.6 * S}" fill="#424242"/>')
    for yy in (7.0, 9.7):
        for i in range(20):
            hole(7.9 + i * 2.54, yy, "#757575", 0.5)
    t(X(7.9), Y(9.7) + 0, "", 8)
    t(X(7.9) - 12, Y(4.5), "1", 9, "end", "#c62828", "bold")
    t(X(7.9) - 12, Y(9.7), "1", 9, "end", "#757575", "bold")
    t(X(32.5), Y(0.2) - 14, "40 ピン(上の 2 列)と写しの穴(下の 2 列。各列とも左端が 1・2 番)", 10, "middle", "#424242")
    # 左の電源の列
    for xmm, lbl, kind in [(2.7, "GND", "GND"), (5.6, "+5V", "5V"), (8.2, "+3V3", "3V3")]:
        out.append(f'<line x1="{X(xmm)}" y1="{Y(gy(1))}" x2="{X(xmm)}" y2="{Y(47.8)}" stroke="{BUS[kind]}" stroke-width="7" stroke-linecap="round" opacity="0.4"/>')
        t(X(xmm), Y(50.0), lbl, 8, "middle", BUS[kind], "bold")
    out.append(f'<circle cx="{X(17.5)}" cy="{Y(45.5)}" r="{1.7 * S}" fill="none" stroke="#bdbdbd" stroke-width="1.2"/>')
    t(X(13.5), Y(51.5), "DC ジャック用の穴(使わない)", 8, "middle", "#9e9e9e")

    # 裏の母線
    bus(1, 1, 21, "3V3", "3V3 母線(行 1)")
    bus(7, 1, 21, "GND", "GND 母線(行 7)")
    bus(12, 1, 21, "5V", "5V 母線(行 12)")
    bus(17, 6, 20, "GND", "GND 母線(行 17)")
    vwire(21, 7, 15, BUS["GND"], 3, "5 3")           # 行 7 の GND → 列 21 → (20,15)= HC ③の GND → 行 17(5V 母線と交わるので被覆線)
    out.append(f'<line x1="{X(gx(21))}" y1="{Y(gy(15))}" x2="{X(gx(20))}" y2="{Y(gy(15))}" stroke="{BUS["GND"]}" stroke-width="3" opacity="0.55" stroke-dasharray="5 3"/>')

    # 上の段(3.3 V の口): I2C × 2、DS18B20、雨量計
    xh4(1, 4, "i2c", "I2C ①(INA219)", ["3V3", "SDA", "SCL", "GND"], ["母線", "3", "5", "母線"])
    xh4(6, 4, "i2c", "I2C ②(INA228)", ["3V3", "SDA", "SCL", "GND"], ["母線", "3", "5", "母線"])
    xh4(11, 4, "temp", "DS18B20", ["3V3", "DQ", "—", "GND"], ["母線", "7", "", "母線"])
    # 雨量計: 2 極の端子台(ピッチ 2.54 mm、秋月 114217)。A = 列 17、B = 列 18
    fill, stroke, color = C["rain"]
    out.append(f'<rect x="{X(gx(17) - 2.6)}" y="{Y(gy(4) - 3.6)}" width="{7.7 * S}" height="{7.2 * S}" rx="3" fill="{fill}" stroke="{stroke}" stroke-width="1.6" opacity="0.92"/>')
    for c, p in ((17, "A"), (18, "B")):
        out.append(f'<circle cx="{X(gx(c))}" cy="{Y(gy(4))}" r="{0.7 * S}" fill="{stroke}"/>')
        t(X(gx(c)), Y(gy(4) - 2.1), p, 9, "middle", color, "bold")
    t(X(gx(18)), Y(gy(4) + 1.8), "母線", 8, "middle", "#455a64")
    t(X(gx(17.5)), Y(gy(4) - 4.6), "雨量計(端子台)", 11, "middle", color, "bold")
    # 雨量計の保護: A(17,4)→(17,6)。1 kΩ 列 17 行 6→9(G = 17,9)、10 kΩ 行 6 列 17→20(→ 3V3)、
    # G(17,9)→(18,9)、0.1 µF 列 18 行 9→7(下の足が GND 母線)、G → 物理 15
    vwire(17, 4, 6, C["rain"][1])
    resistor(17, 6, 17, 9, "1k", C["rain"][1])
    resistor(17, 6, 20, 6, "10k", C["rain"][1])
    vwire(20, 1, 6, BUS["3V3"])
    xc = X(gx(18))
    out.append(f'<line x1="{X(gx(17))}" y1="{Y(gy(9))}" x2="{xc}" y2="{Y(gy(9))}" stroke="{C["rain"][1]}" stroke-width="2"/>')
    out.append(f'<line x1="{xc}" y1="{Y(gy(9))}" x2="{xc}" y2="{Y(gy(7))}" stroke="{C["rain"][1]}" stroke-width="1.4"/>')
    out.append(f'<rect x="{xc - 6}" y="{Y(gy(8)) - 9}" width="12" height="18" rx="3" fill="#e3f2fd" stroke="{C["rain"][1]}" stroke-width="1.3"/>')
    t(xc + 9, Y(gy(8)), "0.1µF", 8.5, "start", C["rain"][2], "bold")
    t(xc + 9, Y(gy(9)) + 3, "→ 15", 9, "start", C["rain"][2], "bold")
    vwire(18, 4, 7, BUS["GND"])

    # 下の段(5 V の口): HC-SR04 × 3。ピンは行 15(本体が行 14・16 にかかるので、その穴は使わない)
    # 分圧: ECH(列 c+2, 行 15)→ 行 13 → 10 kΩ(列 c+2、行 13→10)→ E(行 10)→ 20 kΩ(列 c+3、行 10→7 = GND 母線)
    # 1 番 5V(列 c)→ 行 12 の 5V 母線、4 番 GND(列 c+3)→ 行 17 の GND 母線
    for c, name, trg, ech in [(7, "HC-SR04 ①(既存)", "16", "18"), (12, "HC-SR04 ②(堰)", "11", "13"), (17, "HC-SR04 ③(堰)", "29", "31")]:
        xh4(c, 15, "hc", name, ["5V", "TRG", "ECH", "GND"], ["母線", trg, "分圧", "母線"])
        vwire(c + 2, 13, 15, "#5d4037", 2)
        resistor(c + 2, 13, c + 2, 10, "10k")
        resistor(c + 3, 10, c + 3, 7, "20k")
        out.append(f'<line x1="{X(gx(c + 2))}" y1="{Y(gy(10))}" x2="{X(gx(c + 3))}" y2="{Y(gy(10))}" stroke="#5d4037" stroke-width="2"/>')
        t(X(gx(c + 2)) - 6, Y(gy(10)), f"→ {ech}", 9, "end", "#263238", "bold")
        vwire(c, 12, 15, BUS["5V"])
        vwire(c + 3, 15, 17, BUS["GND"])

    # 右の説明
    lx = OX + BW * S + 130
    lines = [
        ("ネット(つなぐ線)", None, True),
        ("3V3 母線(行 1)← +3V3 の列(物理 1・17)", "3V3", False),
        ("5V 母線(行 12)← +5V の列(物理 2・4)", "5V", False),
        ("GND 母線(行 7・17)← GND の列", "GND", False),
        ("SDA: 物理 3 → I2C ①②の 2 番", "i2c", False),
        ("SCL: 物理 5 → I2C ①②の 3 番", "i2c", False),
        ("DQ: 物理 7 → DS18B20 の 2 番", "temp", False),
        ("雨量計 A → 1kΩ → 物理 15(BCM 22)", "rain", False),
        ("   A → 10kΩ → 3V3、15 → 0.1µF → GND", "rain", False),
        ("   B → GND", "rain", False),
        ("HC ①: TRG 16、ECH → 10k → 18、18 → 20k → GND", "hc", False),
        ("HC ②: TRG 11、ECH → 10k → 13、13 → 20k → GND", "hc", False),
        ("HC ③: TRG 29、ECH → 10k → 31、31 → 20k → GND", "hc", False),
        ("", None, False),
        ("並べ方の考え", None, True),
        ("上の段 = 3.3 V の口(40 ピンに近い)", None, False),
        ("下の段 = 5 V の口(HC-SR04)", None, False),
        ("→ 5 V の線が 3.3 V の信号の近くを通らない", None, False),
        ("口はすべて 1 番 = 電源、4 番 = GND", None, False),
        ("12 V はこの基板に来ない", None, False),
        ("", None, False),
        ("凡例", None, True),
        ("太い色線 = 裏の母線(すずめっき線)", None, False),
        ("細い色線 = ジャンパ、点線 = 被覆線", None, False),
    ]
    y = OY + 4
    for text, kind, head in lines:
        if text:
            if kind in BUS:
                color = BUS[kind]
            elif kind:
                color = C[kind][2]
            else:
                color = "#212121" if head else "#455a64"
            t(lx, y, text, 13 if head else 11, "start", color, "bold" if head else "normal")
        y += 23 if head else 19
    out.append('</svg>')
    return "\n".join(out) + "\n"


if __name__ == "__main__":
    p = Path(__file__).with_name("shield.svg")
    p.write_text(build(), encoding="utf-8")
    print(p)
