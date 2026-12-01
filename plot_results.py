"""Render experiment charts from the WAV, cut table, and summary."""

import csv
import json
import sys
import wave
from array import array
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parent.parent
RESULTS = ROOT / "results"
WIDTH, HEIGHT = 1060, 550
LEFT, TOP, RIGHT, BOTTOM = 116, 108, 986, 458
INK, MUTED = "#21312b", "#4e6258"
GRID, FIXED, ADAPTIVE, CUT = "#d9e5db", "#226152", "#9c431c", "#efc7a6"


def font(size):
    try:
        return ImageFont.truetype("DejaVuSans.ttf", size)
    except OSError:
        try:
            return ImageFont.truetype("arial.ttf", size)
        except OSError:
            return ImageFont.load_default(size=size)


def chart(title, subtitle):
    img = Image.new("RGB", (WIDTH, HEIGHT), "#fbfdfb")
    draw = ImageDraw.Draw(img)
    draw.text((42, 24), title, fill=INK, font=font(29))
    draw.text((43, 66), subtitle, fill=MUTED, font=font(17))
    return img, draw


def axes(draw, values, y_max, x_values, x_labels, x_label, y_label, y_min=0, x_padding=0):
    def x(value):
        ratio = (value - x_values[0]) / (x_values[-1] - x_values[0])
        return LEFT + x_padding + ratio * (RIGHT - LEFT - 2 * x_padding)

    def y(value):
        return BOTTOM - (value - y_min) / (y_max - y_min) * (BOTTOM - TOP)

    for value in values:
        draw.line((LEFT, y(value), RIGHT, y(value)), fill=GRID, width=2)
        draw.text((LEFT - 10, y(value)), f"{value:g}", anchor="rm", fill=MUTED, font=font(15))
    draw.line((LEFT, TOP, LEFT, BOTTOM, RIGHT, BOTTOM), fill=MUTED, width=2)
    for value, label in zip(x_values, x_labels):
        draw.line((x(value), BOTTOM, x(value), BOTTOM + 7), fill=MUTED, width=2)
        draw.text((x(value), BOTTOM + 14), label, anchor="mt", fill=MUTED, font=font(15))
    draw.text(((LEFT + RIGHT) / 2, 511), x_label, anchor="mt", fill=INK, font=font(17))
    draw.text((LEFT, TOP - 23), y_label, fill=MUTED, font=font(15))
    return x, y


def legend(draw, entries, x0=590):
    x = x0
    for label, color in entries:
        draw.line((x, 77, x + 16, 77), fill=color, width=5)
        draw.text((x + 22, 70), label, fill=INK, font=font(15))
        x += 22 + draw.textlength(label, font=font(15)) + 25


def waveform():
    img, draw = chart("Waveform and removed pauses", "Clean synthetic sample")
    with wave.open(str(ROOT / "data" / "synthetic_clean.wav"), "rb") as wav:
        sample_rate = wav.getframerate()
        pcm = array("h", wav.readframes(wav.getnframes()))
    if sys.byteorder == "big":
        pcm.byteswap()
    duration = len(pcm) / sample_rate
    x_ticks = [0, 1, 2, 3, 4, 5, 6, duration]
    x, y = axes(draw, [-0.2, -0.1, 0, 0.1, 0.2], 0.2, x_ticks,
                [f"{v:g}" for v in x_ticks], "Original time (s)", "Normalized PCM amplitude", -0.2)
    with (RESULTS / "cuts_clean_fixed.csv").open(newline="", encoding="utf-8") as file:
        for cut in csv.DictReader(file):
            draw.rectangle((x(float(cut["cut_start_s"])), TOP, x(float(cut["cut_end_s"])), BOTTOM), fill=CUT)
    draw.line((LEFT, y(0), RIGHT, y(0)), fill="#a1b2a5", width=1)
    for column in range(RIGHT - LEFT):
        start = column * len(pcm) // (RIGHT - LEFT)
        end = (column + 1) * len(pcm) // (RIGHT - LEFT)
        samples = pcm[start:end]
        draw.line((LEFT + column, y(min(samples) / 32768),
                   LEFT + column, y(max(samples) / 32768)), fill=FIXED, width=1)
    legend(draw, [("Original PCM", FIXED), ("Removed samples", CUT)], 641)
    img.save(RESULTS / "01_waveform_cuts.png")


def error_chart(metrics):
    img, draw = chart("Editing errors under Gaussian noise", "Mean over 10 fixed seeds per condition")
    levels = sorted({row["sigma"] for row in metrics})
    x, y = axes(draw, [0, 25, 50, 75, 100], 100, list(range(len(levels))),
                [f"{v:.3f}" for v in levels], "Noise standard deviation (normalized amplitude)",
                "Error (%)", x_padding=43)
    for index, sigma in enumerate(levels):
        group = {row["mode"]: row for row in metrics if row["sigma"] == sigma}
        values = [
            (group["fixed"]["missedRemovalPct"], FIXED, False),
            (group["fixed"]["activeLostPct"], FIXED, True),
            (group["adaptive"]["missedRemovalPct"], ADAPTIVE, False),
            (group["adaptive"]["activeLostPct"], ADAPTIVE, True),
        ]
        for offset, (value, color, filled) in enumerate(values):
            if value:
                start = x(index) + (offset - 2) * 16 + 2
                draw.rectangle((start, y(value), start + 12, BOTTOM),
                               fill=color if filled else "#fbfdfb", outline=color, width=2)
    legend(draw, [("Fixed", FIXED), ("Adaptive", ADAPTIVE)], 767)
    draw.text((42, 520), "Outline: missed removal  •  Solid: active audio lost",
              fill=MUTED, font=font(14))
    img.save(RESULTS / "02_noise_errors.png")


def duration_chart(summary):
    img, draw = chart("Edited duration by noise level", "Shorter than 5.2 s indicates more samples were removed than intended")
    metrics = summary["metrics"]
    levels = sorted({row["sigma"] for row in metrics})
    x, y = axes(draw, [0, 1, 2, 3, 4, 5, 6, 7], 7, list(range(len(levels))),
                [f"{v:.3f}" for v in levels], "Noise standard deviation (normalized amplitude)", "Edited duration (s)")
    ideal_y = y(summary["idealOutputSeconds"])
    for start in range(LEFT, RIGHT, 14):
        draw.line((start, ideal_y, min(start + 8, RIGHT), ideal_y), fill=MUTED, width=2)
    for mode, color in [("fixed", FIXED), ("adaptive", ADAPTIVE)]:
        points = [(x(i), y(row["outputSeconds"]))
                  for i, row in enumerate(row for row in metrics if row["mode"] == mode)]
        draw.line(points, fill=color, width=3)
        for px, py in points:
            draw.ellipse((px - 4, py - 4, px + 4, py + 4), fill=color)
    legend(draw, [("Fixed", FIXED), ("Adaptive", ADAPTIVE), ("Target 5.2 s", MUTED)], 626)
    img.save(RESULTS / "03_edited_duration.png")


if __name__ == "__main__":
    summary = json.loads((RESULTS / "summary.json").read_text(encoding="utf-8"))
    waveform()
    error_chart(summary["metrics"])
    duration_chart(summary)
