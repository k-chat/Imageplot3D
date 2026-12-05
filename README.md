# ImagePlot 3D — Van Gogh & Mondrian

An immersive 3D gallery for exploring Van Gogh and Mondrian collections in the browser. Browse 904 works in an endless, depth-layered field, follow a scroll-driven chronological journey, or rearrange the collection by visual features using PCA, t-SNE, and UMAP projections.

**Live demo:** https://k-chat.github.io/Imageplot3D/

## Features

- **Endless intro gallery** — a pannable/zoomable 3D field of artworks with depth, parallax, and on-demand texture streaming.
- **Journey mode** — a scroll-driven chronological path through the collection.
- **Projection views** — arrange works by image/data features using **PCA**, **t-SNE**, and **UMAP**.
- **Two collections** — Van Gogh (776 works) and Mondrian (128 works), with period/era grouping.
- **Built with** Three.js, GSAP, and Vite.

## Controls

- **Drag** to pan, **scroll / pinch** to zoom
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
