#!/usr/bin/env python3
"""Generate the synthetic demo datasets and an INDEPENDENT expected-metrics file.

Everything here is synthetic. The "digitized" columns simulate reading points off
a plotted demo curve (rounded to 3 decimals); the "simulation" columns come from
a slightly different model. No value is claimed to originate from a real paper.

The expected metrics are recomputed here with a separate implementation
(straight linear interpolation + the same residual convention) so the JS engine
can be checked against numbers it did not produce.
"""
from __future__ import annotations

import html
import json
import math
import pathlib

HERE = pathlib.Path(__file__).resolve().parent
SAMPLES = HERE
SAMPLES.mkdir(parents=True, exist_ok=True)

DEMO_NOTE = "演示合成数据（非真实论文提取）"


def frange(start: float, stop: float, step: float) -> list[float]:
    out = []
    n = int(round((stop - start) / step))
    for i in range(n + 1):
        out.append(round(start + i * step, 10))
    return out


def model_a(x: float) -> float:
    """Demo absorption dip (normalized)."""
    return 1.0 - 0.62 * math.exp(-((x - 0.42) ** 2) / (2 * 0.11 ** 2))


def model_a_sim(x: float) -> float:
    """Same demo system, slightly shifted centre / width / depth."""
    return 1.0 - 0.60 * math.exp(-((x - 0.425) ** 2) / (2 * 0.115 ** 2)) + 0.004 * math.sin(11 * x)


def model_b(x: float) -> float:
    """Demo saturation response (normalized)."""
    return 1.0 - math.exp(-3.1 * x)


def model_b_sim(x: float) -> float:
    return 1.0 - math.exp(-2.7 * x)


def write_figure_svg(path: pathlib.Path, fig_label: str, title: str, points: list[tuple[float, float]], curve, x_unit: str, y_unit: str) -> None:
    """A synthetic 'original figure' so the demo source file actually exists.

    It is watermarked and labelled as synthetic; it is not presented as a real
    paper figure. The digitized CSV is a coarse readout of this curve.
    """
    W, H = 640, 400
    L, R, T, B = 64, 26, 56, 54
    pw, ph = W - L - R, H - T - B
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    xmin, xmax = 0.0, max(xs) if max(xs) > 0 else 1.0
    ymin = min(min(ys), 0.0) - 0.05
    ymax = max(ys) + 0.08
    xr = xmax - xmin or 1.0
    yr = ymax - ymin or 1.0
    sx = lambda x: L + (x - xmin) / xr * pw
    sy = lambda y: T + (1 - (y - ymin) / yr) * ph
    curve_pts = []
    n = 220
    for i in range(n + 1):
        x = xmin + xr * i / n
        curve_pts.append(f"{sx(x):.2f},{sy(curve(x)):.2f}")
    dots = "".join(f'<circle cx="{sx(x):.2f}" cy="{sy(y):.2f}" r="3.4" fill="#a84e2a" stroke="#fcf8f0" stroke-width="1"/>' for x, y in points)
    # grid + ticks
    grid = []
    for i in range(7):
        gx = L + pw * i / 6
        gy = T + ph * i / 6
        grid.append(f'<line x1="{gx:.2f}" y1="{T}" x2="{gx:.2f}" y2="{H-B}" stroke="#d8c9b4" stroke-width="1" opacity=".65"/>')
        grid.append(f'<line x1="{L}" y1="{gy:.2f}" x2="{W-R}" y2="{gy:.2f}" stroke="#d8c9b4" stroke-width="1" opacity=".65"/>')
        grid.append(f'<text x="{gx:.2f}" y="{H-B+18}" text-anchor="middle" font-family="Consolas,monospace" font-size="10" fill="#6d6254">{xmin + xr*i/6:.2f}</text>')
        grid.append(f'<text x="{L-8}" y="{gy+3:.2f}" text-anchor="end" font-family="Consolas,monospace" font-size="10" fill="#6d6254">{ymax - yr*i/6:.2f}</text>')
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">
<rect width="100%" height="100%" fill="#fcf8f0"/>
<text x="{L}" y="26" font-family="Iowan Old Style, Palatino Linotype, Songti SC, serif" font-size="17" fill="#17233d">{html.escape(fig_label)} · {html.escape(title)}</text>
<text x="{L}" y="42" font-family="Consolas,monospace" font-size="9.5" fill="#a84e2a">SYNTHETIC DEMO · 非真实论文原图 / not a real paper figure</text>
<g>{''.join(grid)}</g>
<line x1="{L}" y1="{H-B}" x2="{W-R}" y2="{H-B}" stroke="#17233d" stroke-width="1.2"/>
<line x1="{L}" y1="{T}" x2="{L}" y2="{H-B}" stroke="#17233d" stroke-width="1.2"/>
<polyline points="{' '.join(curve_pts)}" fill="none" stroke="#17233d" stroke-width="2.2" stroke-linejoin="round"/>
{dots}
<text x="{L + pw/2:.2f}" y="{H-14}" text-anchor="middle" font-family="Segoe UI, Microsoft YaHei, sans-serif" font-size="10" fill="#3a4760">x / {html.escape(x_unit)}</text>
<text transform="translate(16 {T + ph/2:.2f}) rotate(-90)" text-anchor="middle" font-family="Segoe UI, Microsoft YaHei, sans-serif" font-size="10" fill="#3a4760">y / {html.escape(y_unit)}</text>
<text x="{W-R}" y="{H-B-6}" text-anchor="end" font-family="Consolas,monospace" font-size="9" fill="#877a69">synthetic curve + digitized samples</text>
</svg>
"""
    path.write_text(svg, encoding="utf-8")


def write_csv(path: pathlib.Path, header: str, rows: list[tuple[float, float]], comments: list[str]) -> None:
    lines = ["# " + c for c in comments]
    lines.append(header)
    for x, y in rows:
        lines.append(f"{x:.4f},{y:.3f}")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def build_a() -> tuple[pathlib.Path, pathlib.Path]:
    xs = frange(0.0, 1.0, 0.05)
    ref = []
    for x in xs:
        y = model_a(x)
        if abs(x - 0.60) < 1e-9:
            y += 0.030  # a deliberate digitization misread, so max deviation is informative
        ref.append((x, round(y, 3)))
    sim = [(x, round(model_a_sim(x), 3)) for x in frange(0.0, 1.0, 0.02)]
    rp = SAMPLES / "demo-A-digitized.csv"
    sp = SAMPLES / "demo-A-simulation.csv"
    write_csv(rp, "x (a.u.),y (a.u.)", ref, [
        DEMO_NOTE,
        "角色：从演示原图读出的数字化点（x 步长 0.05，y 取到 0.001）",
        "模型：归一化吸收峰 1 - 0.62*exp(-(x-0.42)^2/(2*0.11^2))",
        "备注：x=0.60 处刻意写高 +0.030，用于演示最大偏差定位",
    ])
    write_csv(sp, "x (a.u.),y (a.u.)", sim, [
        DEMO_NOTE,
        "角色：仿真输出（x 步长 0.02）",
        "模型：峰位 0.425、宽度 0.115、深度 0.60，并叠加 0.004*sin(11x)",
    ])
    write_figure_svg(SAMPLES / "demo-A-source-plot.svg", "图 2(b)", "吸收峰（合成演示原图）", ref, model_a, "a.u.", "a.u.")
    return rp, sp


def build_b() -> tuple[pathlib.Path, pathlib.Path]:
    ref = [(x, round(model_b(x), 3)) for x in frange(0.0, 1.2, 0.04)]
    sim = [(x, round(model_b_sim(x), 3)) for x in frange(0.0, 1.2, 0.10)]
    rp = SAMPLES / "demo-B-digitized.csv"
    sp = SAMPLES / "demo-B-simulation.csv"
    write_csv(rp, "x (a.u.),y (a.u.)", ref, [
        DEMO_NOTE,
        "角色：数字化点（x 步长 0.04）",
        "模型：归一化饱和响应 1 - exp(-3.1x)",
    ])
    write_csv(sp, "x (a.u.),y (a.u.)", sim, [
        DEMO_NOTE,
        "角色：仿真输出（x 步长 0.10，比数字化网格更粗）",
        "模型：1 - exp(-2.7x)",
        "用途：演示从较粗仿真网格做线性插值时的误差来源",
    ])
    write_figure_svg(SAMPLES / "demo-B-source-plot.svg", "图 5(a)", "饱和响应（合成演示原图）", ref, model_b, "a.u.", "a.u.")
    return rp, sp


def build_edges() -> dict[str, pathlib.Path]:
    out: dict[str, pathlib.Path] = {}
    out["no_overlap_ref"] = SAMPLES / "edge-no-overlap-digitized.csv"
    out["no_overlap_sim"] = SAMPLES / "edge-no-overlap-simulation.csv"
    write_csv(out["no_overlap_ref"], "x (a.u.),y (a.u.)", [(x, round(math.sin(x), 3)) for x in frange(1.50, 2.00, 0.05)], [
        DEMO_NOTE, "边界用例：与仿真区间完全不相交",
    ])
    write_csv(out["no_overlap_sim"], "x (a.u.),y (a.u.)", [(x, round(math.sin(x), 3)) for x in frange(0.00, 1.00, 0.05)], [
        DEMO_NOTE, "边界用例：与数字化区间完全不相交",
    ])

    out["bad_duplicate"] = SAMPLES / "edge-bad-duplicate-x.csv"
    rows = [(x / 10.0, round(math.cos(x / 10.0), 3)) for x in range(0, 11)]
    rows.insert(5, (0.5, 0.99))  # duplicate x
    write_csv(out["bad_duplicate"], "x (a.u.),y (a.u.)", rows, [DEMO_NOTE, "坏输入用例：重复 x"])

    out["bad_nan"] = SAMPLES / "edge-bad-nan.csv"
    p = out["bad_nan"]
    p.write_text("\n".join([
        "# " + DEMO_NOTE,
        "# 坏输入用例：第 7 行 y 不是数字",
        "x (a.u.),y (a.u.)",
        "0.0,1.000",
        "0.1,0.905",
        "0.2,0.819",
        "0.3,n/a",
        "0.4,0.670",
        "0.5,0.607",
    ]) + "\n", encoding="utf-8")

    out["too_few"] = SAMPLES / "edge-too-few-points.csv"
    write_csv(out["too_few"], "x (a.u.),y (a.u.)", [(0.0, 1.0), (0.1, 0.9)], [DEMO_NOTE, "坏输入用例：只有 2 个点"])
    return out


def read_points(path: pathlib.Path) -> list[tuple[float, float]]:
    pts = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.lower().startswith("x"):
            continue
        a, b = line.split(",")[:2]
        pts.append((float(a), float(b)))
    pts.sort(key=lambda p: p[0])
    return pts


def interp_linear(points: list[tuple[float, float]], x: float) -> float:
    xs = [p[0] for p in points]
    if x < xs[0] - 1e-12 or x > xs[-1] + 1e-12:
        raise ValueError("outside")
    for i in range(len(points) - 1):
        x0, y0 = points[i]
        x1, y1 = points[i + 1]
        if abs(x - x0) <= 1e-12:
            return y0
        if x0 < x < x1:
            return y0 + (x - x0) / (x1 - x0) * (y1 - y0)
    return points[-1][1]


def quantile(sorted_vals: list[float], p: float) -> float:
    if len(sorted_vals) == 1:
        return sorted_vals[0]
    h = (len(sorted_vals) - 1) * p
    lo = math.floor(h)
    hi = math.ceil(h)
    if lo == hi:
        return sorted_vals[lo]
    return sorted_vals[lo] + (h - lo) * (sorted_vals[hi] - sorted_vals[lo])


def expected_metrics(ref_path: pathlib.Path, sim_path: pathlib.Path) -> dict:
    ref = read_points(ref_path)
    sim = read_points(sim_path)
    lo = max(ref[0][0], sim[0][0])
    hi = min(ref[-1][0], sim[-1][0])
    rows = []
    for x, y in ref:
        if lo - 1e-12 <= x <= hi + 1e-12:
            ys = interp_linear(sim, x)
            rows.append((x, y, ys, ys - y))
    n = len(rows)
    res = [r[3] for r in rows]
    rmse = math.sqrt(sum(v * v for v in res) / n)
    mae = sum(abs(v) for v in res) / n
    bias = sum(res) / n
    max_abs = max(abs(v) for v in res)
    max_row = max(rows, key=lambda r: abs(r[3]))
    yvals = [r[1] for r in rows]
    y_range = max(yvals) - min(yvals)
    y_mean = sum(yvals) / n
    sse = sum(v * v for v in res)
    sst = sum((v - y_mean) ** 2 for v in yvals)
    abs_sorted = sorted(abs(v) for v in res)
    return {
        "interval": [round(lo, 12), round(hi, 12)],
        "n": n,
        "rmse": round(rmse, 12),
        "mae": round(mae, 12),
        "bias": round(bias, 12),
        "maxAbs": round(max_abs, 12),
        "maxAtX": round(max_row[0], 12),
        "maxResidual": round(max_row[3], 12),
        "p95Abs": round(quantile(abs_sorted, 0.95), 12),
        "nrmse": round(rmse / y_range, 12) if y_range > 0 else None,
        "r2": round(1 - sse / sst, 12) if sst > 0 else None,
        "rows": [{"x": round(r[0], 12), "yRef": round(r[1], 12), "ySim": round(r[2], 12), "residual": round(r[3], 12)} for r in rows],
    }


def main() -> None:
    a_ref, a_sim = build_a()
    b_ref, b_sim = build_b()
    edges = build_edges()
    expected = {
        "generator": "samples/generate_demo.py",
        "note": DEMO_NOTE,
        "residualDefinition": "simulated - digitized",
        "interpolation": "linear",
        "datasets": {
            "A": {
                "digitized": a_ref.name,
                "simulated": a_sim.name,
                "metrics": expected_metrics(a_ref, a_sim),
            },
            "B": {
                "digitized": b_ref.name,
                "simulated": b_sim.name,
                "metrics": expected_metrics(b_ref, b_sim),
            },
        },
        "edgeCases": {k: v.name for k, v in edges.items()},
    }
    (SAMPLES / "expected.json").write_text(json.dumps(expected, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("wrote", SAMPLES / "expected.json")
    for key in ("A", "B"):
        m = expected["datasets"][key]["metrics"]
        print(key, "n=", m["n"], "rmse=", m["rmse"], "maxAbs=", m["maxAbs"], "bias=", m["bias"], "nrmse=", m["nrmse"])


if __name__ == "__main__":
    main()
