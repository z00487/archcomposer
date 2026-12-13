"""几何 JSON 的离线审图：等轴测投影 + 画家算法，画成 PNG 供肉眼检查。

**用途**：在打开浏览器之前先确认几何形状对不对（屋面的举折有没有出来、翼角有没有翘、
栏杆有没有浮在半空）。它只读 `*.geometry.json`，不碰 three、不碰浏览器——因此它同时是
「生成器不依赖渲染」（规范 §8.4 约束 2）的一个可执行证据。

用法：
    python3 preview-geometry.py <geometry.json> <out.png> [--view front|iso|top]

与 `preview.py` 的关系：那个脚本是厅堂时代写的，只认 box/cylinder/prism 三种形状。
本脚本补上 `sphere` 与 `plate`，并把形状分派与投影解耦（新增形状只需加一个分支）。
厅堂与楼阁两个模型都能画。
"""
import argparse
import io
import json
import math
import sys

from PIL import Image, ImageDraw

# ── 与运行时的材质色保持一致（`runtime/generated-model.ts` 的 createMaterials）──
COLORS = {
    "stone": (185, 179, 167),
    "wood": (169, 105, 60),
    "woodDark": (122, 70, 42),
    "roofTile": (75, 85, 99),
    "wall": (216, 210, 198),
    "ridge": (58, 66, 77),
    "tileDark": (50, 58, 69),
    "lacquer": (142, 59, 50),
    "gold": (201, 162, 39),
}

VIEWS = {
    # 方位角、仰角（度）
    "iso": (38.0, 22.0),
    "front": (0.0, 12.0),
    "side": (90.0, 12.0),
    "top": (38.0, 78.0),
}


class Projector:
    def __init__(self, view: str):
        az, el = VIEWS[view]
        self.az = math.radians(az)
        self.el = math.radians(el)
        self.ca, self.sa = math.cos(self.az), math.sin(self.az)
        self.ce, self.se = math.cos(self.el), math.sin(self.el)

    def project(self, p):
        x, y, z = p
        rx = x * self.ca + z * self.sa
        rz = -x * self.sa + z * self.ca
        return rx, y * self.ce - rz * self.se

    def depth(self, p):
        x, y, z = p
        return (-x * self.sa + z * self.ca) * self.ce + y * self.se


# ── 形状 → (顶点表, 面表) ──────────────────────────────────────────
# 面表里的下标指向顶点表。**每个面都是多边形**，因此 plate 的面可以直接沿用
# （它本来就是多边形），不需要再三角化——画家算法按多边形排序即可。


def box_shape(cx, cy, cz, sx, sy, sz):
    hx, hy, hz = sx / 2, sy / 2, sz / 2
    vs = [
        (cx - hx, cy - hy, cz - hz), (cx + hx, cy - hy, cz - hz),
        (cx + hx, cy - hy, cz + hz), (cx - hx, cy - hy, cz + hz),
        (cx - hx, cy + hy, cz - hz), (cx + hx, cy + hy, cz - hz),
        (cx + hx, cy + hy, cz + hz), (cx - hx, cy + hy, cz + hz),
    ]
    faces = [
        (0, 1, 2, 3), (4, 5, 6, 7), (0, 1, 5, 4),
        (2, 3, 7, 6), (1, 2, 6, 5), (0, 3, 7, 4),
    ]
    return vs, faces


def cylinder_shape(cx, cy, cz, r, h, axis, seg=16):
    rings = []
    for k in (-0.5, 0.5):
        ring = []
        for i in range(seg):
            t = 2 * math.pi * i / seg
            a, b = r * math.cos(t), r * math.sin(t)
            if axis == "y":
                ring.append((cx + a, cy + k * h, cz + b))
            elif axis == "x":
                ring.append((cx + k * h, cy + a, cz + b))
            else:
                ring.append((cx + a, cy + b, cz + k * h))
        rings.append(ring)
    vs = rings[0] + rings[1]
    faces = [(i, (i + 1) % seg, seg + (i + 1) % seg, seg + i) for i in range(seg)]
    faces.append(tuple(range(seg - 1, -1, -1)))
    faces.append(tuple(range(seg, 2 * seg)))
    return vs, faces


def prism_shape(cx, cy, cz, base, height, thickness):
    hb, hh, ht = base / 2, height / 2, thickness / 2
    vs = [
        (cx - ht, cy - hh, cz - hb), (cx - ht, cy - hh, cz + hb), (cx - ht, cy + hh, cz),
        (cx + ht, cy - hh, cz - hb), (cx + ht, cy - hh, cz + hb), (cx + ht, cy + hh, cz),
    ]
    return vs, [(0, 1, 2), (3, 4, 5), (0, 2, 5, 3), (1, 2, 5, 4), (0, 1, 4, 3)]


def sphere_shape(cx, cy, cz, r, rings=8, seg=14):
    vs = []
    for i in range(1, rings):
        phi = math.pi * i / rings
        for j in range(seg):
            th = 2 * math.pi * j / seg
            vs.append((
                cx + r * math.sin(phi) * math.cos(th),
                cy + r * math.cos(phi),
                cz + r * math.sin(phi) * math.sin(th),
            ))
    top = len(vs)
    vs.append((cx, cy + r, cz))
    bot = len(vs)
    vs.append((cx, cy - r, cz))
    faces = []
    for i in range(rings - 2):
        for j in range(seg):
            a = i * seg + j
            b = i * seg + (j + 1) % seg
            c = (i + 1) * seg + (j + 1) % seg
            d = (i + 1) * seg + j
            faces.append((a, b, c, d))
    for j in range(seg):
        faces.append((top, (j + 1) % seg, j))
    base = (rings - 2) * seg
    for j in range(seg):
        faces.append((bot, base + j, base + (j + 1) % seg))
    return vs, faces


def plate_shape(cx, cy, cz, polygon, thickness, axis):
    """薄板：上下两片多边形 + 侧壁。顶点在世界坐标 = 质心 + 局部顶点 + 厚度偏移。"""
    half = thickness / 2
    up = (half, 0, 0) if axis == "x" else ((0, 0, half) if axis == "z" else (0, half, 0))
    n = len(polygon)
    vs = [(cx + p[0] + up[0], cy + p[1] + up[1], cz + p[2] + up[2]) for p in polygon]
    vs += [(cx + p[0] - up[0], cy + p[1] - up[1], cz + p[2] - up[2]) for p in polygon]
    faces = [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))]
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, j, n + j, n + i))
    return vs, faces


def shape_parts(shape):
    """按形状分派。**新增形状时只需在这里加一条** —— 与运行时那处 switch 一一对应。"""
    f = shape["form"]
    if f == "box":
        return box_shape(0, 0, 0, *shape["size"])
    if f == "cylinder":
        return cylinder_shape(0, 0, 0, shape["radius"], shape["height"], shape["axis"])
    if f == "prism":
        return prism_shape(0, 0, 0, shape["base"], shape["height"], shape["thickness"])
    if f == "sphere":
        return sphere_shape(0, 0, 0, shape["radius"])
    if f == "plate":
        return plate_shape(0, 0, 0, shape["polygon"], shape["thickness"], shape.get("thicknessAxis", "y"))
    raise ValueError(f"未知形状 {f}（运行时与审图脚本必须同时支持同一个形状集）")


def rot_x(rad):
    c, s = math.cos(rad), math.sin(rad)
    return lambda p: (p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("geometry")
    ap.add_argument("out")
    ap.add_argument("--view", default="iso", choices=sorted(VIEWS))
    ap.add_argument("--width", type=int, default=1100)
    ap.add_argument("--height", type=int, default=820)
    args = ap.parse_args()

    data = json.load(io.open(args.geometry, encoding="utf-8"))
    proj = Projector(args.view)

    polys = []
    for c in data["components"]:
        vs, faces = shape_parts(c["shape"])
        px, py, pz = c["position"]
        rx = c.get("rotX", 0.0)
        if rx:
            r = rot_x(rx)
            vs = [tuple(a + b for a, b in zip((px, py, pz), r(v))) for v in vs]
        else:
            vs = [(v[0] + px, v[1] + py, v[2] + pz) for v in vs]
        col = COLORS.get(c["materialKey"], (150, 150, 150))
        for f in faces:
            pts = [proj.project(vs[i]) for i in f]
            depth = sum(proj.depth(vs[i]) for i in f) / len(f)
            polys.append((depth, pts, col))

    polys.sort(key=lambda t: t[0])

    xs = [p[0] for _, pts, _ in polys for p in pts]
    ys = [p[1] for _, pts, _ in polys for p in pts]
    minx, maxx, miny, maxy = min(xs), max(xs), min(ys), max(ys)
    pad = 30
    scale = min(
        (args.width - 2 * pad) / max(maxx - minx, 1e-6),
        (args.height - 2 * pad) / max(maxy - miny, 1e-6),
    )
    W = int((maxx - minx) * scale) + 2 * pad
    H = int((maxy - miny) * scale) + 2 * pad
    img = Image.new("RGB", (W, H), (238, 243, 247))
    d = ImageDraw.Draw(img)

    for _, pts, col in polys:
        xy = [(pad + (x - minx) * scale, H - pad - (y - miny) * scale) for x, y in pts]
        # 极薄的板在缩略图上几乎没有面积，描边会让它们可见（屋面不该在图上消失）
        d.polygon(xy, fill=col, outline=(90, 90, 90))

    img.save(args.out)
    print(f"写出 {args.out}  {W}x{H}  多边形 {len(polys)}  构件 {len(data['components'])}")


if __name__ == "__main__":
    main()
