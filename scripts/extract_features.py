#!/usr/bin/env python3
"""Precompute ImagePlot feature columns from the artwork images.

The feature definitions mirror the extraction logic in ImagePlot_2.2.html:
basic HSL statistics, a 3x3 spatial grid, entropy, Sobel edge density,
line orientation, 16-bin histograms, local contrast, aspect ratio, and RGB means.

The generated TSV is merged into the catalog at runtime by filename, leaving the
original hand-curated columns untouched.
"""
from __future__ import annotations

import argparse
import csv
import math
import os
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent

BASIC_FEATURE_NAMES = [
    "brightness_median",
    "brightness_stdev",
    "saturation_median",
    "saturation_stdev",
    "hue_median",
    "hue_stdev",
]

GRID_LABELS = ["TL", "TC", "TR", "ML", "MC", "MR", "BL", "BC", "BR"]
GRID_FEATURE_NAMES = [
    f"grid_{label}_{channel}"
    for label in GRID_LABELS
    for channel in ("brightness", "saturation", "hue")
]

ALL_FEATURE_NAMES = [
    *BASIC_FEATURE_NAMES,
    *GRID_FEATURE_NAMES,
    "brightness_entropy",
    "hue_entropy",
    "edge_density",
    "pct_horizontal",
    "pct_vertical",
    "pct_diagonal",
    "dominant_angle",
    *[f"gray_hist_{index:02d}" for index in range(16)],
    *[f"sat_hist_{index:02d}" for index in range(16)],
    "local_contrast",
    "aspect_ratio",
    "red_mean",
    "green_mean",
    "blue_mean",
]

MAX_DIM = 256
EDGE_THRESHOLD = 0.15


def read_tsv(path: Path) -> list[dict[str, str]]:
    with path.open("r", encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle, delimiter="\t")
        return [{key.strip(): (value or "").strip() for key, value in row.items()} for row in reader]


def rgb_to_hsl(rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Return HSL lightness (0..1), saturation (0..1), and hue (0..360)."""
    values = rgb.astype(np.float32) / 255.0
    r, g, b = values[..., 0], values[..., 1], values[..., 2]
    maxc = values.max(axis=-1)
    minc = values.min(axis=-1)
    delta = maxc - minc
    lightness = (maxc + minc) / 2.0

    saturation = np.zeros_like(lightness)
    chroma = delta > 0
    saturation[chroma] = np.where(
        lightness[chroma] > 0.5,
        delta[chroma] / np.maximum(2.0 - maxc[chroma] - minc[chroma], 1e-9),
        delta[chroma] / np.maximum(maxc[chroma] + minc[chroma], 1e-9),
    )

    hue = np.zeros_like(lightness)
    red_max = chroma & (maxc == r)
    green_max = chroma & (maxc == g) & ~red_max
    blue_max = chroma & ~red_max & ~green_max
    hue[red_max] = ((g[red_max] - b[red_max]) / delta[red_max] + np.where(g[red_max] < b[red_max], 6.0, 0.0)) / 6.0
    hue[green_max] = ((b[green_max] - r[green_max]) / delta[green_max] + 2.0) / 6.0
    hue[blue_max] = ((r[blue_max] - g[blue_max]) / delta[blue_max] + 4.0) / 6.0
    return lightness, saturation, hue * 360.0


def shannon_entropy(values: np.ndarray, bins: int, minimum: float, maximum: float) -> float:
    span = maximum - minimum or 1.0
    indices = np.clip(np.floor((values - minimum) / span * bins).astype(np.int32), 0, bins - 1)
    counts = np.bincount(indices.ravel(), minlength=bins).astype(np.float64)
    total = counts.sum() or 1.0
    probabilities = counts[counts > 0] / total
    return float(-(probabilities * np.log2(probabilities)).sum())


def circular_mean(angles: np.ndarray) -> float:
    radians = np.deg2rad(angles)
    sine = np.sin(radians).mean()
    cosine = np.cos(radians).mean()
    mean = math.degrees(math.atan2(sine, cosine))
    return mean + 360.0 if mean < 0 else mean


def circular_std(angles: np.ndarray, mean_angle: float) -> float:
    cosine = np.cos(np.deg2rad(angles - mean_angle))
    resultant = float(cosine.mean())
    return math.sqrt(-2.0 * math.log(max(resultant, 1e-10))) * (180.0 / math.pi)


def extract_features(path: Path) -> dict[str, float]:
    with Image.open(path) as image:
        image = image.convert("RGB")
        width, height = image.size
        if width > MAX_DIM or height > MAX_DIM:
            scale = min(MAX_DIM / width, MAX_DIM / height)
            width, height = max(1, round(width * scale)), max(1, round(height * scale))
            image = image.resize((width, height), Image.Resampling.BILINEAR)
        pixels = np.asarray(image, dtype=np.uint8)

    brightness, saturation, hue = rgb_to_hsl(pixels)
    count = width * height
    brightness_flat = brightness.ravel()
    saturation_flat = saturation.ravel()
    hue_flat = hue.ravel()

    brightness_mean = float(brightness_flat.mean())
    saturation_mean = float(saturation_flat.mean())
    hue_mean = circular_mean(hue_flat)
    features: dict[str, float] = {
        "brightness_median": float(np.median(brightness_flat)),
        "brightness_stdev": float(brightness_flat.std()),
        "saturation_median": float(np.median(saturation_flat)),
        "saturation_stdev": float(saturation_flat.std()),
        "hue_median": hue_mean,
        "hue_stdev": circular_std(hue_flat, hue_mean),
    }

    cell_w = width // 3
    cell_h = height // 3
    for row in range(3):
        for column in range(3):
            label = GRID_LABELS[row * 3 + column]
            y0 = row * cell_h
            y1 = height if row == 2 else (row + 1) * cell_h
            x0 = column * cell_w
            x1 = width if column == 2 else (column + 1) * cell_w
            if x1 <= x0 or y1 <= y0:
                features[f"grid_{label}_brightness"] = 0.0
                features[f"grid_{label}_saturation"] = 0.0
                features[f"grid_{label}_hue"] = 0.0
                continue
            b_cell = brightness[y0:y1, x0:x1]
            s_cell = saturation[y0:y1, x0:x1]
            h_cell = hue[y0:y1, x0:x1]
            features[f"grid_{label}_brightness"] = float(b_cell.mean())
            features[f"grid_{label}_saturation"] = float(s_cell.mean())
            features[f"grid_{label}_hue"] = circular_mean(h_cell.ravel())

    features["brightness_entropy"] = shannon_entropy(brightness_flat, 32, 0.0, 1.0)
    features["hue_entropy"] = shannon_entropy(hue_flat, 36, 0.0, 360.0)

    gray = brightness
    grad_x = np.zeros_like(gray)
    grad_y = np.zeros_like(gray)
    if width >= 3 and height >= 3:
        grad_x[1:-1, 1:-1] = (
            -gray[:-2, :-2] - 2.0 * gray[1:-1, :-2] - gray[2:, :-2]
            + gray[:-2, 2:] + 2.0 * gray[1:-1, 2:] + gray[2:, 2:]
        )
        grad_y[1:-1, 1:-1] = (
            -gray[:-2, :-2] - 2.0 * gray[:-2, 1:-1] - gray[:-2, 2:]
            + gray[2:, :-2] + 2.0 * gray[2:, 1:-1] + gray[2:, 2:]
        )
    grad_magnitude = np.hypot(grad_x, grad_y)
    interior = max(1, (width - 2) * (height - 2))
    edge_mask = grad_magnitude[1:-1, 1:-1] > EDGE_THRESHOLD
    features["edge_density"] = float(edge_mask.sum() / interior)

    orientation_mask = grad_magnitude > EDGE_THRESHOLD
    gx = grad_x[orientation_mask]
    gy = grad_y[orientation_mask]
    orientation_total = max(1, gx.size)
    angle = np.degrees(np.arctan2(np.abs(gy), np.abs(gx)))
    full_angle = np.degrees(np.arctan2(gy, gx))
    full_angle = np.where(full_angle < 0, full_angle + 180.0, full_angle)
    bins = np.clip(np.floor(full_angle).astype(np.int32), 0, 179)
    angle_bins = np.bincount(bins, minlength=180)
    features["pct_horizontal"] = float((angle < 20).sum() / orientation_total)
    features["pct_vertical"] = float((angle > 70).sum() / orientation_total)
    features["pct_diagonal"] = float(((angle >= 20) & (angle <= 70)).sum() / orientation_total)
    features["dominant_angle"] = float(int(angle_bins.argmax()) if angle_bins.size else 0)

    gray_hist = np.bincount(
        np.clip(np.floor(brightness_flat * 16).astype(np.int32), 0, 15),
        minlength=16,
    )
    for index in range(16):
        features[f"gray_hist_{index:02d}"] = float(gray_hist[index] / max(1, count))

    sat_hist = np.bincount(
        np.clip(np.floor(saturation_flat * 16).astype(np.int32), 0, 15),
        minlength=16,
    )
    for index in range(16):
        features[f"sat_hist_{index:02d}"] = float(sat_hist[index] / max(1, count))

    if width > 1 and height > 1:
        local_sum = np.abs(brightness[:, :-1] - brightness[:, 1:]).sum()
        local_sum += np.abs(brightness[:-1, :] - brightness[1:, :]).sum()
        features["local_contrast"] = float(local_sum / (2.0 * (width - 1) * (height - 1)))
    else:
        features["local_contrast"] = 0.0

    features["aspect_ratio"] = float(width / max(1, height))
    features["red_mean"] = float(pixels[..., 0].mean() / 255.0)
    features["green_mean"] = float(pixels[..., 1].mean() / 255.0)
    features["blue_mean"] = float(pixels[..., 2].mean() / 255.0)

    return features


def process_row(task: tuple[str, Path]) -> tuple[str, dict[str, float] | None]:
    filename, image_path = task
    try:
        return filename, extract_features(image_path)
    except Exception as error:  # pragma: no cover - surfaced in the log
        print(f"  ! {filename}: {error}")
        return filename, None


def build(catalog: Path, image_dir: Path, output: Path, workers: int) -> None:
    rows = read_tsv(catalog)
    tasks = []
    missing = 0
    for row in rows:
        filename = row.get("Filename") or row.get("filename") or ""
        image_path = image_dir / filename
        if not filename or not image_path.exists():
            missing += 1
            continue
        tasks.append((filename, image_path))
    if missing:
        print(f"{catalog.name}: {missing} catalog rows have no matching image")

    results: dict[str, dict[str, float] | None] = {}
    with ProcessPoolExecutor(max_workers=workers) as executor:
        futures = [executor.submit(process_row, task) for task in tasks]
        for index, future in enumerate(as_completed(futures), start=1):
            filename, features = future.result()
            results[filename] = features
            if index % 50 == 0 or index == len(futures):
                print(f"  {index}/{len(futures)} images")

    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle, delimiter="\t", lineterminator="\n")
        writer.writerow(["filename", *ALL_FEATURE_NAMES])
        for row in rows:
            filename = row.get("Filename") or row.get("filename") or ""
            features = results.get(filename)
            if features is None:
                writer.writerow([filename, *([""] * len(ALL_FEATURE_NAMES))])
                continue
            writer.writerow([
                filename,
                *[f"{features[name]:.6g}" for name in ALL_FEATURE_NAMES],
            ])
    print(f"Wrote {output} ({len(rows)} rows, {len(ALL_FEATURE_NAMES)} features)")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workers", type=int, default=max(1, min(8, os.cpu_count() or 1)))
    args = parser.parse_args()

    jobs = [
        (
            ROOT / "public/data/van_gogh_data_2026.txt",
            ROOT / "public/img/vangogh",
            ROOT / "public/data/van_gogh_features_2026.txt",
        ),
        (
            ROOT / "public/data/mondrian_data_2026.txt",
            ROOT / "public/img/mondrian",
            ROOT / "public/data/mondrian_features_2026.txt",
        ),
    ]
    for catalog, image_dir, output in jobs:
        print(f"Extracting {catalog.name} → {output.name}")
        build(catalog, image_dir, output, args.workers)


if __name__ == "__main__":
    main()
