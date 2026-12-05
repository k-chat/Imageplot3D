# Scroll-Driven 3D Gallery Using a Blender Camera Path with Three.js and GSAP

Build an immersive 3D gallery where the camera travels along a Blender curve, with a dynamic focus effect on the images.

![Featured Image](https://tympanus.net/codrops/wp-content/uploads/2026/07/curvegallery_cover.png)

[Article on Codrops](https://tympanus.net/codrops/?p=117076)

[Demo](https://tympanus.net/Tutorials/CurveGallery/)

## Installation

```bash
npm install
npm run dev
```

## Introduction scene

The app opens on a loading screen and an endless, depth-layered field of Van
Gogh and Mondrian works before flowing into the scroll-driven journey.

- **Drag** to pan, **pinch / scroll** to zoom.
- **WASD** to move, **Q / E** to move up and down (zoom).
- Artwork sits at varied depths, adding perspective and parallax as you explore.
- Textures stream in on demand with a progress indicator; the same texture store
  is reused by the journey.
- Chunks are created around the viewport, cached, and distance-culled.
- Press **Enter** or use **Enter the journey** to watch the visible works form
  the opening chronological path, without an opaque screen cut.

## Credits

Inspiration : https://www.cosmos.so/e/780940495

## Misc

Follow Gaspard: [X](https://x.com/gasphedde), [LinkedIn](https://www.linkedin.com/in/gaspardhedde/), [GitHub](https://github.com/gaspoorf/)

Follow Codrops: [X](http://www.x.com/codrops), [LinkedIn](https://www.linkedin.com/company/codrops/), [Instagram](https://www.instagram.com/codropsss/), [Facebook](https://www.facebook.com/codrops), [GitHub](https://github.com/codrops)
