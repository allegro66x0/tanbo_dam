"""欄干に付ける L 字の台の図(mount.png / mount.svg)を作る。

    python docs/img/make_mount.py      (matplotlib が要る)

左: 欄干に沿って横から見た断面。右: 外側(XBee のケースの側)から見た図。寸法は目安(mm)で、現物に合わせて決める。
計画の正は docs/plan_shield.md の「欄干への取り付け」。
"""
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch, Rectangle

plt.rcParams["font.family"] = ["Yu Gothic", "Meiryo", "BIZ UDGothic", "sans-serif"]

RAIL = "#9e9e9e"      # 欄干
PLATE = "#90caf9"     # ポリカーボネート板
GAUGE = "#1e88e5"     # 雨量計
BOX = "#ce93d8"       # XBee のケース
BAND = "#e65100"      # バンド
BRACKET = "#455a64"   # L 字金具
T = 3                 # 板の厚さ

fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(13, 7.2), gridspec_kw={"width_ratios": [1, 1.15]})
fig.suptitle("欄干に付ける L 字の台(雨量計 + XBee のケース)", fontsize=17, fontweight="bold")


def rect(ax, x, y, w, h, color, alpha=1.0, **kw):
    ax.add_patch(Rectangle((x, y), w, h, facecolor=color, edgecolor="#263238", linewidth=1.2, alpha=alpha, **kw))


def label(ax, x, y, s, tx, ty, **kw):
    ax.annotate(s, xy=(x, y), xytext=(tx, ty), fontsize=11,
                arrowprops=dict(arrowstyle="-", color="#607d8b", lw=0.8), **kw)


# ---------------- 左: 横から見た断面 ----------------
R = 60                         # 欄干(図は □60)
rect(ax1, 0, 0, R, R, RAIL)
ax1.text(R / 2, R / 2, "欄干\n(断面)", ha="center", va="center", fontsize=11)
rect(ax1, -87, R, 150, T, PLATE)                 # 上の板(内側へはみ出す)
rect(ax1, R, -137, T, 200, PLATE)                # 縦の板(欄干の外の面に当てる)
ax1.add_patch(FancyBboxPatch((-48, R + T), 59, 80, boxstyle="round,pad=0,rounding_size=4",
                             facecolor=GAUGE, edgecolor="#0d47a1", alpha=0.85))
ax1.text(-18.5, R + T + 40, "雨量計", ha="center", va="center", color="white", fontsize=11, fontweight="bold")
rect(ax1, R + T, -127, 70, 120, BOX, alpha=0.9)
ax1.text(R + T + 35, -67, "XBee の\nケース", ha="center", va="center", fontsize=11)
# L 字金具(外側の角)
ax1.plot([R + T - 40, R + T, R + T], [R + T + 1.5, R + T + 1.5, R + T - 40], color=BRACKET, lw=3, solid_capstyle="butt")
# バンドの通り道(上の板の上 → 内側の穴 → 欄干の内の面 → 欄干の下 → 縦の板の穴 → 縦の板の外の面 → 上へ)
bx = [-3, -3, -3, R + T + 2, R + T + 2, -3]
by = [R + T + 2, R + T + 2, -3, -3, R + T + 2, R + T + 2]
ax1.plot([-3, R + T + 2, R + T + 2, -3, -3], [R + T + 2, R + T + 2, -3, -3, R + T + 2],
         color=BAND, lw=2.4, ls="--")
for (x, y, w, h) in [(-6, R - 1, 6, T + 2), (R - 1, -6, T + 2, 6)]:
    rect(ax1, x, y, w, h, "white")
label(ax1, -70, R + 1.5, "上の板(PC 3 mm)\n欄干の上面で水平が決まる", -195, 105)
label(ax1, R + 1.5, -110, "縦の板(PC 3 mm)\n欄干の外の面に当てる", -80, -150)
label(ax1, R + T + 2, 20, "バンド(セフター)\n欄干・上の板・縦の板を\nまとめて巻いて締める", 150, 30)
label(ax1, -3, R + 1, "バンドを通す細長い穴\n(上の板の内側の端)", -195, 15)
label(ax1, R + 1, -4, "バンドを通す細長い穴\n(縦の板、欄干の下の高さ)", 150, -40)
label(ax1, R + T - 20, R + T + 1.5, "L 字金具(外側の角)", 90, 115)
ax1.set_title("横から見た断面", fontsize=13, pad=10)
ax1.set_xlim(-190, 230)
ax1.set_ylim(-170, 170)
ax1.set_aspect("equal")
ax1.axis("off")

# ---------------- 右: 外側から見た図 ----------------
L = 200
rect(ax2, 0, -137, L, 200, PLATE, alpha=0.55)    # 縦の板
rect(ax2, 0, R, L, T, PLATE)                     # 上の板(縁)
ax2.add_patch(Rectangle((-20, 0), L + 40, R, facecolor="none", edgecolor=RAIL, lw=1.4, ls=":"))
ax2.text(L + 22, R / 2, "欄干\n(板の裏)", ha="left", va="center", fontsize=10, color="#616161")
ax2.add_patch(FancyBboxPatch((41, R + T), 118, 80, boxstyle="round,pad=0,rounding_size=4",
                             facecolor=GAUGE, edgecolor="#0d47a1", alpha=0.85))
ax2.text(100, R + T + 40, "雨量計", ha="center", va="center", color="white", fontsize=11, fontweight="bold")
ax2.text(100, R + T + 92, "長い向きを欄干に沿わせる", ha="center", va="bottom", fontsize=10)
rect(ax2, 55, -127, 90, 120, BOX, alpha=0.9)
ax2.text(100, -67, "XBee のケース\n(蓋は横に開く向き)\nケーブルは下面から", ha="center", va="center", fontsize=10.5)
for x in (28, 162):                              # バンド 2 本
    rect(ax2, x, -6, 10, R + T + 8, BAND, alpha=0.9)
    rect(ax2, x - 2, -8, 14, 5, "white")         # 縦の板の細長い穴
for x in (2, L - 21):                            # L 字金具(左右の端)
    rect(ax2, x, R + T - 40, 19, 40, BRACKET, alpha=0.85)
label(ax2, 167, 40, "バンド × 2", 225, 120)
label(ax2, 11, 40, "L 字金具 × 2\n(左右の端)", -80, 100)
label(ax2, 28, -5, "バンドの穴", -80, -105)
ax2.annotate("", xy=(0, -150), xytext=(L, -150), arrowprops=dict(arrowstyle="<->", color="#455a64"))
ax2.text(L / 2, -160, "約 200 mm(欄干に沿う向き)", ha="center", va="top", fontsize=10)
ax2.set_title("外側(ケースの側)から見た図", fontsize=13, pad=10)
ax2.set_xlim(-80, 290)
ax2.set_ylim(-185, 170)
ax2.set_aspect("equal")
ax2.axis("off")

fig.text(0.5, 0.02, "板はポリカーボネート 3 mm(上 約 150 × 200、縦 約 200 × 200)。ねじ・バンドはすべてステンレス。"
         "欄干は太いところで 10 cm 未満(目測、図は □60)。寸法は目安で、現物に合わせて決める",
         ha="center", fontsize=10.5, color="#37474f")
plt.subplots_adjust(left=0.01, right=0.99, top=0.88, bottom=0.07, wspace=0.05)
out = Path(__file__).with_name("mount.png")
fig.savefig(out, dpi=170)
fig.savefig(out.with_suffix(".svg"))
print(out)
