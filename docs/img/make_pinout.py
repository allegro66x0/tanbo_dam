"""親機(Raspberry Pi 4)の 40 ピンと、つなぐセンサの配置図(pi_pinout.svg)を作る。

    py -3 docs/img/make_pinout.py

ピンの割り当てを変えたら USE を直して作り直す。割り当ての正は docs/plan_wiring.md の「1. ピンの割り当て」。
"""
from __future__ import annotations

from pathlib import Path
from xml.sax.saxutils import escape

# 物理ピン → (名前, 種類)
PINS = {
    1: ("3.3 V", "v33"), 2: ("5 V", "v5"), 3: ("BCM 2 · SDA", "gpio"), 4: ("5 V", "v5"),
    5: ("BCM 3 · SCL", "gpio"), 6: ("GND", "gnd"), 7: ("BCM 4", "gpio"), 8: ("BCM 14 · TXD", "gpio"),
    9: ("GND", "gnd"), 10: ("BCM 15 · RXD", "gpio"), 11: ("BCM 17", "gpio"), 12: ("BCM 18", "gpio"),
    13: ("BCM 27", "gpio"), 14: ("GND", "gnd"), 15: ("BCM 22", "gpio"), 16: ("BCM 23", "gpio"),
    17: ("3.3 V", "v33"), 18: ("BCM 24", "gpio"), 19: ("BCM 10", "gpio"), 20: ("GND", "gnd"),
    21: ("BCM 9", "gpio"), 22: ("BCM 25", "gpio"), 23: ("BCM 11", "gpio"), 24: ("BCM 8", "gpio"),
    25: ("GND", "gnd"), 26: ("BCM 7", "gpio"), 27: ("ID_SD", "id"), 28: ("ID_SC", "id"),
    29: ("BCM 5", "gpio"), 30: ("GND", "gnd"), 31: ("BCM 6", "gpio"), 32: ("BCM 12", "gpio"),
    33: ("BCM 13", "gpio"), 34: ("GND", "gnd"), 35: ("BCM 19", "gpio"), 36: ("BCM 16", "gpio"),
    37: ("BCM 26", "gpio"), 38: ("BCM 20", "gpio"), 39: ("GND", "gnd"), 40: ("BCM 21", "gpio"),
}

# 物理ピン → (何をつなぐか, 部品の種類)
USE = {
    1: ("DS18B20 の赤(VCC)", "temp"),
    2: ("HC-SR04 の VCC", "hc"),
    3: ("INA219・INA228 の SDA", "i2c"),
    5: ("INA219・INA228 の SCL", "i2c"),
    6: ("INA219・INA228 の GND", "i2c"),
    7: ("DS18B20 の黄(DQ)", "temp"),
    8: ("空ける(UART)", "keep"),
    9: ("DS18B20 の黒(GND)", "temp"),
    10: ("空ける(UART)", "keep"),
    11: ("予約: 堰の HC-SR04 2 組目 TRIG", "keep"),
    13: ("予約: 堰の HC-SR04 2 組目 ECHO", "keep"),
    14: ("雨量計の線 B(GND)", "rain"),
    15: ("雨量計の線 A(保護の部品を通す)", "rain"),
    16: ("HC-SR04 の TRIG", "hc"),
    17: ("INA の VCC・雨量計の 10 kΩ", "i2c"),
    18: ("HC-SR04 の ECHO(分圧)", "hc"),
    20: ("HC-SR04 の GND", "hc"),
    29: ("予約: 堰の HC-SR04 3 組目 TRIG", "keep"),
    31: ("予約: 堰の HC-SR04 3 組目 ECHO", "keep"),
}

PIN_FILL = {"v5": "#d32f2f", "v33": "#f29d0a", "gnd": "#263238", "gpio": "#2e7d32", "id": "#9e9e9e"}
USE_STYLE = {   # (塗り, 線, 文字)
    "hc": ("#eceff1", "#78909c", "#37474f"),
    "rain": ("#e3f2fd", "#1e88e5", "#0d47a1"),
    "temp": ("#fff3e0", "#f57c00", "#a84300"),
    "i2c": ("#f3e5f5", "#8e24aa", "#4a148c"),
    "keep": ("#ffffff", "#9e9e9e", "#616161"),
}
FONT = "'BIZ UDPGothic', 'Meiryo', 'Hiragino Sans', 'Noto Sans JP', sans-serif"

W = 880
ROW = 30
TOP = 185
CX_L, CX_R = 410, 470          # 奇数・偶数のピンの中心
R = 11
PILL_W, PILL_H = 250, 22


def text(x, y, s, size=13, anchor="start", fill="#212121", weight="normal"):
    return (f'<text x="{x}" y="{y}" font-size="{size}" text-anchor="{anchor}" fill="{fill}" '
            f'font-weight="{weight}" dominant-baseline="middle">{escape(s)}</text>')


def pill(x, y, label, kind):
    fill, stroke, color = USE_STYLE[kind]
    dash = ' stroke-dasharray="4 3"' if kind == "keep" else ""
    return (f'<rect x="{x}" y="{y - PILL_H / 2}" width="{PILL_W}" height="{PILL_H}" rx="11" '
            f'fill="{fill}" stroke="{stroke}" stroke-width="1.5"{dash}/>'
            + text(x + PILL_W / 2, y + 1, label, 12, "middle", color))


def build() -> str:
    out = []
    H = TOP + 20 * ROW + 300
    out.append(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" '
               f'font-family="{FONT}">')
    out.append(f'<rect width="{W}" height="{H}" fill="#ffffff"/>')
    out.append(text(W / 2, 30, "親機(Raspberry Pi 4)の 40 ピンと、つなぐもの", 20, "middle", weight="bold"))
    out.append(text(W / 2, 56, "基板を上から見た向き(下の図)。左の列が奇数番、右の列が偶数番", 13, "middle", "#555"))

    # 凡例
    lx = 40
    legend = [("hc", "既存の HC-SR04"), ("rain", "雨量計"), ("temp", "DS18B20(気温)"),
              ("i2c", "INA219・INA228(I2C)"), ("keep", "空ける・予約")]
    for kind, label in legend:
        fill, stroke, _ = USE_STYLE[kind]
        dash = ' stroke-dasharray="4 3"' if kind == "keep" else ""
        out.append(f'<rect x="{lx}" y="80" width="26" height="16" rx="8" fill="{fill}" stroke="{stroke}" '
                   f'stroke-width="1.5"{dash}/>')
        out.append(text(lx + 32, 89, label, 12))
        lx += 40 + len(label) * 12
    px = 40
    for kind, label in [("v5", "5 V"), ("v33", "3.3 V"), ("gnd", "GND"), ("gpio", "GPIO"), ("id", "使わない")]:
        out.append(f'<circle cx="{px + 8}" cy="117" r="8" fill="{PIN_FILL[kind]}"/>')
        out.append(text(px + 22, 118, label, 12))
        px += 40 + len(label) * 10

    # ヘッダーの枠
    out.append(f'<rect x="{CX_L - 22}" y="{TOP - 18}" width="{CX_R - CX_L + 44}" height="{20 * ROW + 6}" '
               f'rx="6" fill="#fafafa" stroke="#424242" stroke-width="1.5"/>')
    for i in range(20):
        y = TOP + i * ROW
        for pin, cx, side in ((2 * i + 1, CX_L, "L"), (2 * i + 2, CX_R, "R")):
            name, kind = PINS[pin]
            shape = (f'<rect x="{cx - R}" y="{y - R}" width="{2 * R}" height="{2 * R}" rx="2" fill="{PIN_FILL[kind]}"/>'
                     if pin == 1 else f'<circle cx="{cx}" cy="{y}" r="{R}" fill="{PIN_FILL[kind]}"/>')
            out.append(shape)
            out.append(text(cx, y + 1, str(pin), 10, "middle", "#ffffff", "bold"))
            used = pin in USE
            ncolor = "#212121" if used else "#9e9e9e"
            if side == "L":
                out.append(text(cx - 30, y + 1, name, 12, "end", ncolor, "bold" if used else "normal"))
                if used:
                    out.append(pill(cx - 125 - PILL_W, y, *USE[pin]))
            else:
                out.append(text(cx + 30, y + 1, name, 12, "start", ncolor, "bold" if used else "normal"))
                if used:
                    out.append(pill(cx + 125, y, *USE[pin]))
    out.append(text(CX_L - 22, TOP - 32, "奇数番", 12, "end", "#555"))
    out.append(text(CX_R + 22, TOP - 32, "偶数番", 12, "start", "#555"))

    # 向きの図(上から見た Pi 4)
    by = TOP + 20 * ROW + 40
    bx, bw, bh = 200, 480, 200
    out.append(text(W / 2, by, "基板の向き(上から見る。USB・LAN を右に置く)", 14, "middle", weight="bold"))
    y0 = by + 44
    out.append(f'<rect x="{bx}" y="{y0}" width="{bw}" height="{bh}" rx="10" fill="#e8f5e9" stroke="#2e7d32" stroke-width="2"/>')
    # ヘッダー(上の辺に沿って)
    hx, hy = bx + 40, y0 + 10
    for i in range(20):
        for pin, cy in ((2 * i + 2, hy + 6), (2 * i + 1, hy + 22)):
            cx = hx + i * 16
            fill = PIN_FILL[PINS[pin][1]]
            if pin in USE:   # つなぐピンは部品の色の輪で囲む
                stroke = USE_STYLE[USE[pin][1]][1]
                dash = ' stroke-dasharray="2 2"' if USE[pin][1] == "keep" else ""
                out.append(f'<circle cx="{cx}" cy="{cy}" r="7.5" fill="none" stroke="{stroke}" stroke-width="2"{dash}/>')
            if pin == 1:
                out.append(f'<rect x="{cx - 5}" y="{cy - 5}" width="10" height="10" fill="{fill}"/>')
            else:
                out.append(f'<circle cx="{cx}" cy="{cy}" r="5" fill="{fill}"/>')
    out.append(f'<line x1="{hx}" y1="{hy + 30}" x2="{hx + 30}" y2="{hy + 70}" stroke="#d50000" stroke-width="1.5"/>')
    out.append(text(hx + 34, hy + 76, "1 番(3.3 V):左端の内側の列。裏のはんだが四角", 12, "start", "#d50000", "bold"))
    out.append(f'<line x1="{hx}" y1="{hy - 2}" x2="{hx + 24}" y2="{y0 - 16}" stroke="#c62828" stroke-width="1.5"/>')
    out.append(text(hx + 28, y0 - 18, "2 番(5 V):左端の外側(基板の縁)の列", 12, "start", "#c62828", "bold"))
    out.append(text(hx, hy + 112, "輪で囲んだピンにつなぐ(色は上の凡例)", 12, "start", "#455a64"))
    # USB・LAN
    for j, (label, h) in enumerate([("LAN", 40), ("USB", 36), ("USB", 36)]):
        yy = y0 + 20 + j * 58
        out.append(f'<rect x="{bx + bw - 30}" y="{yy}" width="46" height="{h}" fill="#b0bec5" stroke="#546e7a"/>')
        out.append(text(bx + bw - 7, yy + h / 2 + 1, label, 11, "middle", "#263238"))
    out.append(f'<rect x="{bx - 8}" y="{y0 + 80}" width="16" height="40" fill="#b0bec5" stroke="#546e7a"/>')
    out.append(text(bx + 14, y0 + 100, "SD", 11, "start", "#263238"))
    out.append(text(bx + 150, y0 + bh - 20, "USB-C(電源)・micro HDMI は下の辺", 11, "start", "#455a64"))
    out.append('</svg>')
    return "\n".join(out) + "\n"


if __name__ == "__main__":
    p = Path(__file__).with_name("pi_pinout.svg")
    p.write_text(build(), encoding="utf-8")
    print(p)
