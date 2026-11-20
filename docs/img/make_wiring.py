"""親機の配線図(wiring.svg)を作る。

    py -3 docs/img/make_wiring.py

配線の正は docs/plan_wiring.md。ピンの位置は pi_pinout.svg(make_pinout.py)。
電源まわりは線を引き、Pi とセンサの間は「ピン番号の行」から右へ線を引く。
"""
from __future__ import annotations

from pathlib import Path
from xml.sax.saxutils import escape

W, H = 1180, 900
FONT = "'BIZ UDPGothic', 'Meiryo', 'Hiragino Sans', 'Noto Sans JP', sans-serif"

RED = "#d32f2f"      # 12 V の +
BLACK = "#37474f"    # − / GND
PV = "#e65100"       # パネルの線(大きな電流)
USB = "#78909c"
AMBER = "#f29d0a"    # 3.3 V
YEL = "#c8a400"
GREEN = "#2e7d32"
PURPLE = "#7b1fa2"   # I2C
BLUE = "#1e88e5"     # 雨量計

BOX = {   # 塗り, 線, 文字
    "power": ("#fff3e0", "#e65100", "#8a3a00"),
    "ctrl": ("#eceff1", "#607d8b", "#263238"),
    "ina": ("#f3e5f5", "#8e24aa", "#4a148c"),
    "pi": ("#e8f5e9", "#2e7d32", "#1b5e20"),
    "temp": ("#fff8e1", "#f57c00", "#8a3a00"),
    "rain": ("#e3f2fd", "#1e88e5", "#0d47a1"),
    "hc": ("#f5f5f5", "#9e9e9e", "#424242"),
    "lux": ("#e0f2f1", "#00897b", "#004d40"),
}

out: list[str] = []


def t(x, y, s, size=13, anchor="start", fill="#212121", weight="normal"):
    out.append(f'<text x="{x}" y="{y}" font-size="{size}" text-anchor="{anchor}" fill="{fill}" '
               f'font-weight="{weight}" dominant-baseline="middle">{escape(s)}</text>')


def box(x, y, w, h, kind, title, sub=None, ty=None):
    fill, stroke, color = BOX[kind]
    out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="8" fill="{fill}" stroke="{stroke}" stroke-width="1.5"/>')
    cy = ty if ty is not None else (y + h / 2 - (9 if sub else 0))
    t(x + w / 2, cy, title, 14, "middle", color, "bold")
    if sub:
        for i, line in enumerate(sub if isinstance(sub, list) else [sub]):
            t(x + w / 2, cy + 20 + i * 17, line, 12, "middle", color)


def wire(points, color, width=2.0, dash=None):
    d = " ".join(("M" if i == 0 else "L") + f"{x} {y}" for i, (x, y) in enumerate(points))
    da = f' stroke-dasharray="{dash}"' if dash else ""
    out.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{width}" '
               f'stroke-linejoin="round" stroke-linecap="round"{da}/>')


def dot(x, y, color):
    out.append(f'<circle cx="{x}" cy="{y}" r="3.5" fill="{color}"/>')


def fuse_h(x, y, label):   # 横向きのヒューズ(x〜x+30)
    out.append(f'<rect x="{x}" y="{y - 7}" width="30" height="14" rx="3" fill="#ffffff" stroke="{RED}" stroke-width="1.5"/>')
    out.append(f'<line x1="{x + 4}" y1="{y}" x2="{x + 26}" y2="{y}" stroke="{RED}" stroke-width="1"/>')
    t(x + 15, y - 16, label, 12, "middle", RED, "bold")


def fuse_v(x, y, label):   # 縦向きのヒューズ(y〜y+30)
    out.append(f'<rect x="{x - 7}" y="{y}" width="14" height="30" rx="3" fill="#ffffff" stroke="{RED}" stroke-width="1.5"/>')
    out.append(f'<line x1="{x}" y1="{y + 4}" x2="{x}" y2="{y + 26}" stroke="{RED}" stroke-width="1"/>')
    t(x + 14, y + 15, label, 12, "start", RED, "bold")


def build() -> str:
    out.append(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" font-family="{FONT}">')
    out.append(f'<rect width="{W}" height="{H}" fill="#ffffff"/>')
    t(40, 22, "親機の配線図(研究室の p3 で確かめてから par2 に入れる)", 18, "start", weight="bold")

    # ---------------- 電源 ----------------
    box(40, 60, 180, 56, "power", "ソーラーパネル", "100 W 級")
    t(214, 76, "+", 13, "end", "#8a3a00", "bold")
    t(214, 100, "−", 13, "end", "#8a3a00", "bold")
    box(270, 40, 170, 110, "ina", "INA228(0x41)", ["パネルの電圧・電流", "裏の A0・VBUS を閉じる"], ty=64)
    t(245, 66, "VIN+", 11, "middle", "#4a148c", "bold")
    t(352, 176, "VIN−", 11, "start", "#4a148c", "bold")
    t(352, 192, "(シャントを通ったパネルの電流)", 11, "start", "#4a148c")
    # パネル + → INA228 VIN+ → VIN− → PV+
    wire([(220, 76), (270, 76)], PV, 3)
    wire([(345, 150), (345, 220)], PV, 3)
    # パネル − → PV−
    wire([(220, 100), (240, 100), (240, 200), (300, 200), (300, 220)], BLACK, 3)

    box(270, 220, 170, 170, "ctrl", "充電コントローラー", "WANDERER 10A", ty=300)
    t(300, 234, "PV−", 11, "middle", "#263238")
    t(345, 234, "PV+", 11, "middle", "#263238")
    t(300, 376, "BAT+", 11, "middle", "#263238")
    t(345, 376, "BAT−", 11, "middle", "#263238")
    t(434, 250, "LOAD+", 11, "end", "#263238")
    t(434, 276, "LOAD−", 11, "end", "#263238")
    t(434, 350, "USB", 11, "end", "#263238")

    box(250, 460, 190, 60, "power", "鉛蓄電池 12 V", "56 Ah")
    wire([(300, 390), (300, 405)], RED, 2.5)
    fuse_v(300, 405, "10 A")
    wire([(300, 435), (300, 460)], RED, 2.5)
    wire([(345, 390), (345, 460)], BLACK, 2.5)
    t(40, 548, "電池 − = コントローラー・USB・Pi の GND", 12, "start", "#455a64")
    t(40, 566, "つなぐ前に、Pi の 6 番と電池 − の間が", 12, "start", "#455a64")
    t(40, 584, "0 V かをテスターで確かめる", 12, "start", "#455a64")

    # LOAD+ → ヒューズ 1 A → INA219 Vin+ / Vin−(短絡)
    wire([(440, 250), (465, 250)], RED, 2)
    fuse_h(465, 250, "1 A")
    wire([(495, 250), (520, 250)], RED, 2)
    wire([(520, 226), (520, 256)], RED, 2)
    wire([(520, 226), (560, 226)], RED, 2)
    wire([(520, 256), (560, 256)], RED, 2)
    dot(520, 250, RED)
    box(560, 200, 170, 110, "ina", "INA219(0x40)", ["LOAD+ の電圧を測る", "Vin+ と Vin− は短絡"], ty=232)
    t(540, 216, "Vin+", 11, "middle", "#4a148c", "bold")
    t(540, 268, "Vin−", 11, "middle", "#4a148c", "bold")
    t(446, 216, "細い線で可", 11, "start", "#455a64")
    t(560, 324, "注意: LOAD− は INA219 につながない", 12, "start", RED, "bold")
    t(560, 342, "(Vin+ と Vin− の間は 0.1 Ω。つなぐとショート)", 11, "start", RED)
    t(470, 290, "LOAD− は照度計へ(右下)", 11, "start", "#455a64")
    wire([(440, 276), (462, 276)], BLACK, 2)

    # USB → Pi
    wire([(440, 350), (530, 350), (530, 400), (560, 400)], USB, 3)
    t(452, 338, "USB 5 V(電源)", 11, "start", "#455a64")

    # I2C の 4 本(INA228・INA219 から Pi へ)。線を引かず行き先を書く
    for i, (name, pin) in enumerate([("VCC", "17 番 3.3 V"), ("GND", "6 番"), ("SDA", "3 番"), ("SCL", "5 番")]):
        y = 60 + i * 20
        wire([(440, y), (462, y)], PURPLE, 1.5)
        t(466, y, f"{name} → {pin}", 11, "start", PURPLE)
        y2 = 214 + i * 20
        wire([(730, y2), (752, y2)], PURPLE, 1.5)
        t(756, y2, f"{name} → {pin}", 11, "start", PURPLE)

    # ---------------- Raspberry Pi ----------------
    box(560, 360, 230, 360, "pi", "Raspberry Pi 4", ty=382)
    rows = [   # y, 物理ピン, 色
        (410, "1 番 3.3 V", RED), (436, "7 番 BCM 4", YEL), (462, "9 番 GND", BLACK),
        (500, "17 番 3.3 V", AMBER), (526, "3 番 SDA", PURPLE), (552, "5 番 SCL", PURPLE), (578, "6 番 GND", BLACK),
        (616, "15 番 BCM 22", BLUE), (642, "14 番 GND", BLACK),
        (680, "2・16・18・20 番", USB),
    ]
    for y, label, color in rows:
        t(574, y, label, 12, "start", "#1b5e20", "bold")
        out.append(f'<circle cx="790" cy="{y}" r="4" fill="{color}"/>')
    t(574, 704, "USB: XBee・通信端末・RS485 変換器", 11, "start", "#1b5e20")

    # ---------------- センサ ----------------
    # DS18B20
    for y, color, label in [(410, RED, "赤"), (436, YEL, "黄(DQ)"), (462, BLACK, "黒")]:
        wire([(794, y), (900, y)], color, 2)
        t(847, y - 9, label, 11, "middle", color)
    box(900, 396, 250, 80, "temp", "DS18B20(気温)", ["Grove。プルアップ内蔵", "日射よけの中に入れる"])
    # I2C
    for y, color, label in [(500, AMBER, "VCC"), (526, PURPLE, "SDA"), (552, PURPLE, "SCL"), (578, BLACK, "GND")]:
        wire([(794, y), (900, y)], color, 2)
        t(847, y - 9, label, 11, "middle", color)
    box(900, 488, 250, 104, "ina", "I2C の 4 本", ["INA219・INA228 の", "VCC・GND・SDA・SCL へ", "VCC は必ず 3.3 V。GND が測る基準"])
    # 雨量計
    for y, color, label in [(616, BLUE, "線 A(保護)"), (642, BLACK, "線 B")]:
        wire([(794, y), (900, y)], color, 2)
        t(847, y - 9, label, 11, "middle", color)
    box(900, 600, 250, 58, "rain", "雨量計 SEN0575", "1 kΩ 直列・10 kΩ を 17 番へ・0.1 µF")
    # HC-SR04
    wire([(794, 680), (900, 680)], USB, 2)
    t(847, 671, "4 本(既存)", 11, "middle", "#616161")
    box(900, 664, 250, 36, "hc", "HC-SR04(水位、既存)")

    # 照度計: Pi の USB → 変換器 → RS485
    wire([(640, 720), (640, 770)], USB, 3)
    box(580, 770, 160, 64, "lux", "USB-RS485 変換器", "A / PE / B(PE は空ける)")
    wire([(740, 792), (860, 792)], YEL, 2)
    t(800, 783, "A ― 黄", 11, "middle", YEL)
    wire([(740, 816), (860, 816)], GREEN, 2)
    t(800, 829, "B ― 緑", 11, "middle", GREEN)
    box(860, 770, 290, 64, "lux", "照度計 SEN0644", "赤 → LOAD+(ヒューズ 1 A)、青 → LOAD−")

    # 凡例
    lx, ly = 40, 860
    for color, label, w in [(PV, "パネル", 3), (RED, "+ 12 V", 2), (BLACK, "− / GND", 2), (USB, "USB", 3),
                            (AMBER, "3.3 V", 2), (PURPLE, "I2C", 2), (BLUE, "雨量計", 2), (YEL, "1-Wire・RS485 A", 2)]:
        out.append(f'<line x1="{lx}" y1="{ly}" x2="{lx + 26}" y2="{ly}" stroke="{color}" stroke-width="{w}"/>')
        t(lx + 32, ly, label, 12)
        lx += 46 + len(label) * 11
    out.append('</svg>')
    return "\n".join(out) + "\n"


if __name__ == "__main__":
    p = Path(__file__).with_name("wiring.svg")
    p.write_text(build(), encoding="utf-8")
    print(p)
