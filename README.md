# ImagePlot 3D — Van Gogh & Mondrian

An immersive 3D gallery for exploring Van Gogh and Mondrian collections in the browser. Browse 904 works in an endless, depth-layered field, follow a scroll-driven chronological journey, or rearrange the collection by visual features using PCA, t-SNE, and UMAP projections.

**Live demo:** https://k-chat.github.io/Imageplot3D/

## Screenshots

![Intro gallery](screenshots/intro.png)

![Journey view](screenshots/journey.png)

![Scatter projection view](screenshots/scatter.png)

## Features

- **Endless intro gallery** — a pannable/zoomable 3D field of artworks with depth, parallax, and on-demand texture streaming.
- **Journey mode** — a scroll-driven chronological path through the collection.
- **Projection views** — arrange works by any subset of the extracted image features using **PCA**, **t-SNE**, and **UMAP**.
- **Scatter view** — set the **X** and **Y** axes from any numeric column, including the full image-feature set and the catalog metadata (year, month, brightness, saturation, hue, and their spreads).
- **77 extracted image features** — basic HSL statistics, a 3×3 spatial grid, brightness/hue entropy, edge density, line orientation, 16-bin tone and saturation histograms, local contrast, aspect ratio, and RGB means. Precomputed by `scripts/extract_features.py` and merged into each catalog by filename at load time.
- **Feature panel** — open **Features** in any projection view to choose the columns that feed PCA, t-SNE, and UMAP, with All / None and tone, colour, structure, composition, histogram, and metadata groups.
- **Images / Spheres display** — switch between artwork thumbnails and studio-lit spheres coloured and sized by each work's place in the collection timeline; click a sphere to reveal the artwork it holds.
- **Artwork analysis** — arrange the full collection directly in the 3D gallery with PCA, t-SNE, or UMAP. Saturation-colored particle glows sit behind the artwork images; toggle the 3D axes and hover over a work for its title and projection values.
- **Two collections** — Van Gogh (776 works) and Mondrian (128 works), with period/era grouping.
- **Touch & mobile friendly** — tap-to-preview artwork, pinch zoom, safe-area spacing, and a loader that opens the gallery once 70% of images are cached while the rest stream in the background.
- **Built with** Three.js, GSAP, and Vite.

## Controls

- **Drag** to pan, **scroll** to zoom; on touch, **drag** to pan and **pinch** to zoom
- **Tap / click a work** for an in-scene preview; in projection views, hover over a work for its title and axis values
- In projection views, use **Show axes** to toggle the 3D grid and **Reset view** to restore the camera
- In **Scatter** view, choose the **X** and **Y** features with the selectors (every numeric column is available)
- In **PCA / t-SNE / UMAP**, open **Features** to select the columns used by the projection, then press **Apply**
- Use the **Images / Spheres** toggle to switch between thumbnails and timeline-coloured spheres (click one to reveal its artwork)
- **Escape** or the preview close button dismisses an artwork preview
- **W / A / S / D** to move, **Q / E** to move up/down
- **Enter** (or “Enter the journey”) to transition from the intro into the journey

## Getting started

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
npm run preview
```

## Deploy (GitHub Pages)

This repo includes a GitHub Actions workflow (`.github/workflows/deploy.yml`) that builds and deploys the site to GitHub Pages on pushes to `main`.

1. Push to `main`.
2. In **Settings → Pages → Build and deployment**, set **Source** to **GitHub Actions**.
3. The site will be published at your GitHub Pages URL.

## Credits

- Built on top of/ inspired by the Codrops tutorial: [Scroll-Driven 3D Gallery Using a Blender Camera Path with Three.js and GSAP](https://tympanus.net/codrops/?p=117076).
- 3D/gallery stack: [Three.js](https://threejs.org/) and [GSAP](https://gsap.com/).
