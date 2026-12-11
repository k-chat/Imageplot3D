import * as THREE from 'three'
import { gsap } from 'gsap'

const PAPER = 0xf6f3ee
const FOV = 50
const TILE = 2.08
const CHUNK_SIZE = 9.6
const PLANES_PER_CHUNK = 6
const START_ZOOM = 21
const MIN_ZOOM = 6.5
const MAX_ZOOM = 34
const LOAD_RADIUS = 20
const MAX_CACHED_CHUNKS = 96
const CHUNK_RADIUS_XY = 2
const CHUNK_RADIUS_Z = 1
const PRELOAD_GATE = 0.7
const TAP_MAX_DISTANCE = 9
const TAP_MAX_DURATION = 520

const clamp = THREE.MathUtils.clamp
const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(FOV / 2))
const HANDOFF_ZOOM = 10 * Math.tan(Math.PI / 6) / tanHalfFov

function hash(x, y, z, w, salt = 0) {
  let h =
    Math.imul(x | 0, 374761393) +
    Math.imul(y | 0, 668265263) +
    Math.imul(z | 0, 1440662683) +
    Math.imul(w | 0, 1013904223) +
    Math.imul(salt | 0, 2654435761)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function seededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function readPointers(pointers) {
  const list = [...pointers.values()]
  if (list.length === 0) return null
  if (list.length === 1) return { x: list[0].x, y: list[0].y, spread: 0 }
  const x = (list[0].x + list[1].x) / 2
  const y = (list[0].y + list[1].y) / 2
  return {
    x,
    y,
    spread: Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y),
  }
}

/**
 * An endless, chunked 3D field of artwork that rearranges into the journey path.
 * Grid arrangement cues: deterministic 3D chunks around the camera, with planes
 * placed at seeded-random positions within each chunk (see Introduction.md).
 */
export function createIntro({ renderer, items, textureStore, journeyTargets = [], defaultCollection = 'vangogh', onCollectionChange, onArtworkClick, onArtworkAnchor }) {
  let activeJourneyTargets = journeyTargets

  // Mobile GPUs have far less memory and bandwidth. Shrink the working set:
  // fewer chunk layers, fewer planes per chunk, a tighter load radius, and a
  // smaller cache cap so the intro stays smooth instead of stalling/OOM-ing.
  const isMobile = window.matchMedia('(max-width: 900px), (pointer: coarse)').matches
  const chunkRadiusXY = isMobile ? 1 : CHUNK_RADIUS_XY
  const chunkRadiusZ = isMobile ? 0 : CHUNK_RADIUS_Z
  const planesPerChunk = isMobile ? 4 : PLANES_PER_CHUNK
  const loadRadius = isMobile ? 14 : LOAD_RADIUS
  const maxCachedChunks = isMobile ? 40 : MAX_CACHED_CHUNKS
  const chunkOffsets = []
  for (let dz = -chunkRadiusZ; dz <= chunkRadiusZ; dz++) {
    for (let dy = -chunkRadiusXY; dy <= chunkRadiusXY; dy++) {
      for (let dx = -chunkRadiusXY; dx <= chunkRadiusXY; dx++) {
        chunkOffsets.push({ dx, dy, dz })
      }
    }
  }

  const canvas = renderer.domElement
  const loadingScreen = document.getElementById('loading-screen')
  const loadingFill = document.getElementById('loading-fill')
  const loadingLabel = document.getElementById('loading-label')
  const loadingPercent = document.getElementById('loading-percent')
  const loadingTrack = document.querySelector('.loading-track')
  const introUI = document.getElementById('intro-ui')
  const enterButton = document.getElementById('intro-enter')
  const artistButtons = [...document.querySelectorAll('.intro-artist-btn[data-collection]')]
  const introSub = document.getElementById('intro-sub')
  const introSelectedArtist = document.getElementById('intro-selected-artist')

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(PAPER)
  scene.fog = new THREE.Fog(PAPER, 28, 72)

  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 180)
  camera.position.set(0, 0, START_ZOOM)

  const world = new THREE.Group()
  scene.add(world)

  const planeGeometry = new THREE.PlaneGeometry(1, 1)
  const cardMaterial = new THREE.MeshBasicMaterial({
    color: 0xfffdf8,
    fog: true,
  })
  const placeholderTexture = new THREE.DataTexture(
    new Uint8Array([255, 255, 255, 255]),
    1,
    1,
    THREE.RGBAFormat
  )
  placeholderTexture.colorSpace = THREE.SRGBColorSpace
  placeholderTexture.needsUpdate = true

  const view = { x: 0, y: 0, zoom: START_ZOOM }
  const target = { x: 0, y: 0, zoom: START_ZOOM }
  const pointer = { x: 0, y: 0 }
  const pointerTarget = { x: 0, y: 0 }

  const chunks = new Map()
  const activeKeys = new Set()
  const pointers = new Map()
  const keys = new Set()
  const raycaster = new THREE.Raycaster()
  const pointerNdc = new THREE.Vector2()
  let gesture = null
  let tap = null
  let selectedTile = null
  let lastFrame = 0
  let raf = 0
  let lastChunkSignature = ''
  let ready = false
  let exploring = false
  let entering = false
  let disposed = false
  let resolveEnter = null
  let selectedCollection = null
  let itemPool = items
  let texturesEnabled = false
  let maintainTick = 0

  const enterPromise = new Promise(resolve => {
    resolveEnter = resolve
  })

  function resize() {
    const width = window.innerWidth
    const height = window.innerHeight
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    requestChunkRefresh()
  }

  function chunkKey(cx, cy, cz) {
    return `${cx},${cy},${cz}`
  }

  function createTile(item, x, y, z, rotation, scale, journeyTarget = null) {
    const tint = new THREE.Color(item.tint || '#b9ad9a')
    const material = new THREE.MeshBasicMaterial({
      color: tint,
      map: placeholderTexture,
      transparent: true,
      opacity: 0.58,
      fog: true,
      depthWrite: false,
    })

    const image = new THREE.Mesh(planeGeometry, material)
    image.position.z = 0.014
    image.renderOrder = 1

    const card = new THREE.Mesh(planeGeometry, cardMaterial)
    card.renderOrder = 0
    card.scale.set(TILE + 0.16, TILE + 0.16, 1)

    const group = new THREE.Group()
    group.position.set(x, y, z)
    group.rotation.set(
      rotation.x,
      rotation.y,
      rotation.z
    )
    group.scale.setScalar(scale)
    group.add(card, image)

    const tile = {
      group,
      card,
      image,
      journeyTarget,
      material,
      item,
      x,
      y,
      z,
      requested: false,
      entry: null,
      hasTexture: false,
      fade: 0,
      disposed: false,
    }

    // Tap-to-inspect raycasts against the image mesh; keep a back-reference so
    // the picked mesh resolves to its catalog item.
    image.userData.tile = tile
    card.userData.tile = tile

    return tile
  }

  function createChunk(cx, cy, cz) {
    const key = chunkKey(cx, cy, cz)
    const existing = chunks.get(key)
    if (existing) return existing

    const group = new THREE.Group()
    group.name = `chunk-${key}`
    group.userData.tiles = []

    // Seeded random placement within chunk bounds (Introduction.md cue).
    const seed = Math.floor(hash(cx, cy, cz, 0, 17) * 1_000_000)
    const random = seededRandom(seed)

    for (let i = 0; i < planesPerChunk; i++) {
      const source = itemPool.length > 0 ? itemPool : items
      const itemIndex = Math.floor(random() * source.length) % source.length
      const item = source[itemIndex]
      if (!item) continue

      const x = cx * CHUNK_SIZE + random() * CHUNK_SIZE
      const y = cy * CHUNK_SIZE + random() * CHUNK_SIZE
      const z = cz * CHUNK_SIZE + random() * CHUNK_SIZE
      const scale = 0.82 + random() * 0.46
      const rotation = {
        x: (random() - 0.5) * 0.14,
        y: (random() - 0.5) * 0.14,
        z: (random() - 0.5) * 0.08,
      }

      const tile = createTile(item, x, y, z, rotation, scale)
      group.add(tile.group)
      group.userData.tiles.push(tile)
    }

    // The origin chunk holds the 9 journey-target tiles in a structured 3x3
    // arrangement so they can form the opening chronological path on handoff.
    if (cx === 0 && cy === 0 && cz === 0 && activeJourneyTargets.length > 0) {
      const gridCells = 3
      const gridCell = CHUNK_SIZE / gridCells
      for (let row = 0; row < gridCells; row++) {
        for (let col = 0; col < gridCells; col++) {
          const journeyIndex = row * gridCells + col
          const journeyTarget = activeJourneyTargets[journeyIndex]
          if (!journeyTarget?.item) continue

          const jitterX = (hash(0, 0, 0, journeyIndex, 41) - 0.5) * 0.28
          const jitterY = (hash(0, 0, 0, journeyIndex, 42) - 0.5) * 0.28
          const z = 0.4 + hash(0, 0, 0, journeyIndex, 43) * 3.2
          const x = (col - 1) * gridCell + jitterX
          const y = (row - 1) * gridCell + jitterY
          const rotation = {
            x: (hash(0, 0, 0, journeyIndex, 44) - 0.5) * 0.1,
            y: (hash(0, 0, 0, journeyIndex, 45) - 0.5) * 0.1,
            z: (hash(0, 0, 0, journeyIndex, 46) - 0.5) * 0.06,
          }
          const scale = 0.9 + hash(0, 0, 0, journeyIndex, 47) * 0.2

          const tile = createTile(journeyTarget.item, x, y, z, rotation, scale, journeyTarget)
          group.add(tile.group)
          group.userData.tiles.push(tile)
        }
      }
    }

    group.userData.cx = cx
    group.userData.cy = cy
    group.userData.cz = cz
    group.userData.centerX = (cx + 0.5) * CHUNK_SIZE
    group.userData.centerY = (cy + 0.5) * CHUNK_SIZE
    group.userData.centerZ = (cz + 0.5) * CHUNK_SIZE

    world.add(group)
    chunks.set(key, group)
    return group
  }

  function disposeChunk(key) {
    const group = chunks.get(key)
    if (!group) return
    for (const tile of group.userData.tiles) {
      tile.disposed = true
      tile.material.dispose()
    }
    world.remove(group)
    chunks.delete(key)
    activeKeys.delete(key)
  }

  function viewMetrics() {
    const halfHeight = tanHalfFov * view.zoom
    return {
      halfHeight,
      halfWidth: halfHeight * camera.aspect,
      radius: Math.hypot(halfHeight, halfHeight * camera.aspect),
    }
  }

  function refreshChunks(force = false) {
    // Focus chunking in front of the camera so 3D layers sit in view.
    const focusZ = view.zoom - 14
    const cx = Math.floor(view.x / CHUNK_SIZE)
    const cy = Math.floor(view.y / CHUNK_SIZE)
    const cz = Math.floor(focusZ / CHUNK_SIZE)

    const signature = `${cx}:${cy}:${cz}:${camera.aspect.toFixed(2)}`
    if (!force && signature === lastChunkSignature) return
    lastChunkSignature = signature

    const needed = new Set()

    for (const offset of chunkOffsets) {
      const ncx = cx + offset.dx
      const ncy = cy + offset.dy
      const ncz = cz + offset.dz
      const key = chunkKey(ncx, ncy, ncz)
      const group = chunks.get(key) || createChunk(ncx, ncy, ncz)
      group.visible = true
      needed.add(key)
    }

    // Always keep the home chunk available for the handoff.
    const homeKey = chunkKey(0, 0, 0)
    if (!needed.has(homeKey)) {
      const home = chunks.get(homeKey) || createChunk(0, 0, 0)
      home.visible = true
      needed.add(homeKey)
    }

    for (const [key, group] of chunks) {
      if (!needed.has(key)) group.visible = false
    }

    activeKeys.clear()
    for (const key of needed) activeKeys.add(key)

    if (chunks.size > maxCachedChunks) {
      const removable = [...chunks.entries()]
        .filter(([key]) => !needed.has(key))
        .sort(([, a], [, b]) => {
          const da = Math.hypot(a.userData.centerX - view.x, a.userData.centerY - view.y, a.userData.centerZ - (view.zoom - 14))
          const db = Math.hypot(b.userData.centerX - view.x, b.userData.centerY - view.y, b.userData.centerZ - (view.zoom - 14))
          return db - da
        })

      while (chunks.size > maxCachedChunks && removable.length > 0) {
        const [key] = removable.shift()
        disposeChunk(key)
      }
    }

    for (const key of activeKeys) {
      const group = chunks.get(key)
      if (!group) continue
      for (const tile of group.userData.tiles) requestTileIfNear(tile)
    }
  }

  function requestChunkRefresh() {
    lastChunkSignature = ''
  }

  function requestTile(tile) {
    if (tile.requested || tile.disposed) return tile.entry
    tile.requested = true

    const distance = Math.hypot(tile.x - view.x, tile.y - view.y, tile.z - (view.zoom - 14))
    const entry = textureStore.request(tile.item.url, { priority: distance })
    tile.entry = entry

    entry.promise
      .then(texture => {
        if (tile.disposed) return
        const image = texture.image
        if (image?.width && image?.height) {
          const aspect = image.width / image.height
          let width = TILE
          let height = TILE
          if (aspect >= 1) height = TILE / aspect
          else width = TILE * aspect
          tile.image.scale.set(width, height, 1)
          tile.card.scale.set(width + 0.16, height + 0.16, 1)
        }

        tile.material.map = texture
        tile.material.color.set(0xffffff)
        tile.material.opacity = entering ? 1 : 0
        tile.hasTexture = true
        tile.fade = entering ? 1 : 0
      })
      .catch(() => {
        if (tile.disposed) return
        tile.material.opacity = 0.46
      })

    return entry
  }

  function requestTileIfNear(tile) {
    if (!texturesEnabled || tile.requested || tile.disposed) return
    const distance = Math.hypot(tile.x - view.x, tile.y - view.y, tile.z - (view.zoom - 14))
    const radius = Math.min(loadRadius, view.zoom * 1.35)
    if (distance <= radius) requestTile(tile)
  }

  // The texture store evicts least-recently-used textures on memory-constrained
  // devices. When a visible tile loses its texture, swap the placeholder back in
  // and re-queue it so the field never goes permanently blank.
  function maintainTileTextures() {
    if (!texturesEnabled) return
    for (const key of activeKeys) {
      const group = chunks.get(key)
      if (!group || !group.visible) continue
      for (const tile of group.userData.tiles) {
        if (tile.disposed || tile.filteredOut || !tile.hasTexture) continue
        const live = textureStore.get(tile.item.url)
        if (live && live.state === 'loaded' && live.texture === tile.material.map) continue

        tile.hasTexture = false
        tile.requested = false
        tile.fade = 0
        tile.material.map = placeholderTexture
        tile.material.color.set(tile.item.tint || '#b9ad9a')
        tile.material.opacity = 0.58
        tile.material.needsUpdate = true
        requestTileIfNear(tile)
      }
    }
  }

  function cullTiles() {
    const { radius } = viewMetrics()
    const cullRadius = radius * 1.25

    for (const key of activeKeys) {
      const group = chunks.get(key)
      if (!group) continue

      // Grid-distance culling (md cue): hide chunks far from the focus point.
      const chunkDistance = Math.hypot(
        group.userData.centerX - view.x,
        group.userData.centerY - view.y,
        group.userData.centerZ - (view.zoom - 14)
      )
      if (chunkDistance > cullRadius + CHUNK_SIZE) {
        group.visible = false
        continue
      }

      group.visible = true
      for (const tile of group.userData.tiles) {
        if (tile.disposed || tile.filteredOut) continue
        const distance = Math.hypot(tile.x - view.x, tile.y - view.y)
        const depthDistance = Math.abs(tile.z - (view.zoom - 14))
        tile.group.visible = distance <= cullRadius && depthDistance <= 34
      }
    }
  }

  function fadeTiles(delta) {
    for (const key of activeKeys) {
      const group = chunks.get(key)
      if (!group || !group.visible) continue
      for (const tile of group.userData.tiles) {
        if (tile.disposed || tile.filteredOut || !tile.hasTexture || tile.fade >= 1) continue
        // Depth-aware fade: tiles closer to the focus plane appear sooner.
        const depthDistance = Math.abs(tile.z - (view.zoom - 14))
        const depthFactor = 1 - clamp((depthDistance - 8) / 28, 0, 0.45)
        tile.fade = Math.min(1, tile.fade + delta * 2.2 * depthFactor)
        tile.material.opacity = tile.fade * (0.72 + depthFactor * 0.28)
      }
    }
  }

  function zoomAt(clientX, clientY, factor) {
    const nextZoom = clamp(target.zoom * factor, MIN_ZOOM, MAX_ZOOM)
    if (nextZoom === target.zoom) return

    const rect = canvas.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) {
      target.zoom = nextZoom
      return
    }

    const nx = ((clientX - rect.left) / rect.width) * 2 - 1
    const ny = -(((clientY - rect.top) / rect.height) * 2 - 1)
    const aspect = camera.aspect

    const worldX = target.x + nx * tanHalfFov * target.zoom * aspect
    const worldY = target.y + ny * tanHalfFov * target.zoom

    target.x = worldX - nx * tanHalfFov * nextZoom * aspect
    target.y = worldY - ny * tanHalfFov * nextZoom
    target.zoom = nextZoom
  }

  function panBy(dx, dy) {
    const rect = canvas.getBoundingClientRect()
    if (rect.height === 0) return
    const worldPerPixel = (2 * tanHalfFov * view.zoom) / rect.height
    target.x -= dx * worldPerPixel
    target.y += dy * worldPerPixel
  }

  function markExploring() {
    if (exploring || entering) return
    exploring = true
    introUI.classList.add('is-exploring')
  }

  function beginGesture() {
    const point = readPointers(pointers)
    if (!point) {
      gesture = null
      return
    }

    if (pointers.size >= 2) {
      gesture = { mode: 'pinch', x: point.x, y: point.y, spread: point.spread }
    } else {
      gesture = { mode: 'pan', x: point.x, y: point.y, spread: 0 }
    }
  }

  function onPointerDown(event) {
    if (entering) return
    if (event.pointerType === 'mouse' && event.button !== 0) return

    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pointers.size === 1) {
      tap = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        time: performance.now(),
        moved: false,
      }
    } else {
      // A second finger means pinch/pan, never a tap.
      tap = null
    }
    if (canvas.setPointerCapture) {
      try {
        canvas.setPointerCapture(event.pointerId)
      } catch {
        // Pointer capture can fail if the pointer was already released.
      }
    }

    markExploring()
    beginGesture()
  }

  function onPointerMove(event) {
    if (entering) return

    const rect = canvas.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) {
      pointerTarget.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
      pointerTarget.y = -(((event.clientY - rect.top) / rect.height) * 2 - 1)
    }

    if (!pointers.has(event.pointerId)) return
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })

    if (tap && tap.id === event.pointerId && !tap.moved) {
      if (Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > TAP_MAX_DISTANCE) {
        tap.moved = true
      }
    }

    const point = readPointers(pointers)
    if (!point || !gesture) {
      beginGesture()
      return
    }

    if (pointers.size >= 2) {
      if (gesture.mode === 'pinch') {
        panBy(point.x - gesture.x, point.y - gesture.y)
        if (gesture.spread > 0 && point.spread > 0) {
          zoomAt(point.x, point.y, gesture.spread / point.spread)
        }
      }
      gesture = { mode: 'pinch', x: point.x, y: point.y, spread: point.spread }
      return
    }

    if (gesture.mode === 'pan') {
      panBy(point.x - gesture.x, point.y - gesture.y)
    }
    gesture = { mode: 'pan', x: point.x, y: point.y, spread: 0 }
  }

  function pickTileAt(clientX, clientY) {
    if (!onArtworkClick || disposed) return
    const rect = canvas.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return

    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1
    pointerNdc.y = -(((clientY - rect.top) / rect.height) * 2 - 1)
    camera.updateMatrixWorld()
    raycaster.setFromCamera(pointerNdc, camera)

    const meshes = []
    for (const key of activeKeys) {
      const group = chunks.get(key)
      if (!group || !group.visible) continue
      for (const tile of group.userData.tiles) {
        if (tile.disposed || !tile.group.visible) continue
        meshes.push(tile.image)
      }
    }

    const hit = meshes.length > 0 ? raycaster.intersectObjects(meshes, false)[0] : null
    const tile = hit?.object?.userData?.tile
    if (tile?.item) {
      selectedTile = tile
      onArtworkClick(tile.item, clientX, clientY)
    } else {
      selectedTile = null
      onArtworkAnchor?.(null)
    }
  }

  function onPointerUp(event) {
    const wasTap = event.type === 'pointerup'
      && tap
      && tap.id === event.pointerId
      && !tap.moved
      && performance.now() - tap.time < TAP_MAX_DURATION
    const tapX = event.clientX
    const tapY = event.clientY

    pointers.delete(event.pointerId)
    if (pointers.size === 0) gesture = null
    else beginGesture()

    tap = null
    if (wasTap && ready && !entering) pickTileAt(tapX, tapY)
  }
  function onWheel(event) {
    if (entering) return
    event.preventDefault()
    markExploring()

    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY
    zoomAt(event.clientX, event.clientY, Math.exp(delta * 0.00105))
  }

  function onKeyDown(event) {
    if (entering) return
    if (event.metaKey || event.ctrlKey || event.altKey) return

    const key = event.key.toLowerCase()

    if (key === 'enter' && ready) {
      event.preventDefault()
      enter()
      return
    }

    if (!['w', 'a', 's', 'd', 'q', 'e'].includes(key)) return
    event.preventDefault()
    markExploring()
    keys.add(key)
  }

  function onKeyUp(event) {
    keys.delete(event.key.toLowerCase())
  }

  function onBlur() {
    keys.clear()
    pointers.clear()
    gesture = null
    tap = null
  }

  function onPointerLeave() {
    pointerTarget.x = 0
    pointerTarget.y = 0
  }

  function setSelectedCollection(collectionKey) {
    if (entering || disposed) return
    const changed = selectedCollection !== collectionKey
    selectedCollection = collectionKey
    itemPool = items.filter(item => item.collectionKey === collectionKey)
    if (itemPool.length === 0) itemPool = items

    for (const button of artistButtons) {
      const active = button.dataset.collection === collectionKey
      button.classList.toggle('active', active)
      button.classList.toggle('dimmed', !active)
      button.setAttribute('aria-pressed', String(active))
    }

    if (introSub) {
      introSub.textContent = 'Drift through the field, then enter the journey.'
    }

    if (introSelectedArtist) {
      introSelectedArtist.textContent = collectionKey === 'mondrian' ? 'Piet Mondrian' : 'Vincent van Gogh'
      introSelectedArtist.classList.add('is-visible')
    }

    const label = enterButton.querySelector('span')
    if (label) label.textContent = 'Enter the journey'

    if (changed) {
      for (const group of chunks.values()) {
        for (const tile of group.userData.tiles) {
          if (tile.disposed || tile.filteredOut) continue
          if (tile.item.collectionKey !== collectionKey) {
            tile.filteredOut = true
            const lift = 18 + Math.random() * 18
            gsap.to(tile.group.position, {
              y: tile.group.position.y + lift,
              duration: 1.1 + Math.random() * 0.5,
              ease: 'power2.in',
              overwrite: true,
            })
            gsap.to(tile.material, {
              opacity: 0,
              duration: 0.9,
              ease: 'power2.in',
              overwrite: true,
              onComplete: () => {
                tile.disposed = true
                tile.group.visible = false
              },
            })
          }
        }
      }
    }

    onCollectionChange?.(collectionKey)
  }

  function onArtistClick(event) {
    const button = event.currentTarget
    const collectionKey = button.dataset.collection
    if (collectionKey) setSelectedCollection(collectionKey)
  }

  function bindEvents() {
    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerup', onPointerUp)
    canvas.addEventListener('pointercancel', onPointerUp)
    canvas.addEventListener('pointerleave', onPointerLeave)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    window.addEventListener('resize', resize)
    enterButton.addEventListener('click', enter)
    for (const button of artistButtons) button.addEventListener('click', onArtistClick)
  }

  function unbindEvents() {
    canvas.removeEventListener('pointerdown', onPointerDown)
    canvas.removeEventListener('pointermove', onPointerMove)
    canvas.removeEventListener('pointerup', onPointerUp)
    canvas.removeEventListener('pointercancel', onPointerUp)
    canvas.removeEventListener('pointerleave', onPointerLeave)
    canvas.removeEventListener('wheel', onWheel)
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    window.removeEventListener('blur', onBlur)
    window.removeEventListener('resize', resize)
    enterButton.removeEventListener('click', enter)
    for (const button of artistButtons) button.removeEventListener('click', onArtistClick)
  }

  function update(delta) {
    if (!entering) {
      const speed = (view.zoom * 0.72 + 2.5) * delta
      if (keys.has('w')) target.y += speed
      if (keys.has('s')) target.y -= speed
      if (keys.has('a')) target.x -= speed
      if (keys.has('d')) target.x += speed
      if (keys.has('q')) target.zoom = clamp(target.zoom * Math.exp(-delta * 1.5), MIN_ZOOM, MAX_ZOOM)
      if (keys.has('e')) target.zoom = clamp(target.zoom * Math.exp(delta * 1.5), MIN_ZOOM, MAX_ZOOM)

      const easing = 1 - Math.exp(-delta * 7.5)
      view.x += (target.x - view.x) * easing
      view.y += (target.y - view.y) * easing
      view.zoom += (target.zoom - view.zoom) * easing

      const pointerEasing = 1 - Math.exp(-delta * 4.5)
      pointer.x += (pointerTarget.x - pointer.x) * pointerEasing
      pointer.y += (pointerTarget.y - pointer.y) * pointerEasing
    }

    camera.position.set(
      view.x + pointer.x * 1.7,
      view.y + pointer.y * 1.1,
      view.zoom
    )
    camera.lookAt(view.x, view.y, 0)

    if (!entering) {
      refreshChunks()
      cullTiles()
      fadeTiles(delta)

      maintainTick = (maintainTick + 1) % 30
      if (maintainTick === 0) maintainTileTextures()
    }
  }

  function updateSelectedAnchor() {
    if (!onArtworkAnchor) return
    if (!selectedTile || selectedTile.disposed || entering) {
      if (selectedTile && entering) onArtworkAnchor(null)
      return
    }
    selectedTile.group.updateWorldMatrix(true, false)
    // Image is a 1x1 plane; group.scale is uniform.
    const halfH = 0.5 * selectedTile.group.scale.y
    const anchor = new THREE.Vector3(0, -halfH, 0).applyMatrix4(selectedTile.group.matrixWorld)
    anchor.project(camera)
    if (anchor.z > 1) {
      onArtworkAnchor(null)
      return
    }
    const x = (anchor.x * 0.5 + 0.5) * window.innerWidth
    const y = (-anchor.y * 0.5 + 0.5) * window.innerHeight + 22
    onArtworkAnchor({ x, y })
  }

  function frame(now) {
    if (disposed) return
    raf = requestAnimationFrame(frame)

    // Skip rendering while the tab is hidden to save battery and avoid a huge
    // delta jump on return (mobile browsers throttle rAF heavily when hidden).
    if (document.hidden) {
      lastFrame = now
      return
    }

    const delta = Math.min(0.05, (now - lastFrame) / 1000 || 0)
    lastFrame = now

    update(delta)
    renderer.render(scene, camera)
    updateSelectedAnchor()
  }

  function showProgress(done, total, gate = total) {
    const percent = total > 0 ? Math.round((done / total) * 100) : 100
    loadingFill.style.width = `${percent}%`
    loadingPercent.textContent = `${percent}%`
    loadingTrack?.setAttribute('aria-valuenow', String(percent))
    if (done >= total) {
      loadingLabel.textContent = 'All artworks ready'
    } else if (done >= gate) {
      loadingLabel.textContent = 'Opening the gallery — loading the rest in the background'
    } else {
      loadingLabel.textContent = `Loading artworks ${done} / ${total}`
    }
  }

  function collectWarmUrls() {
    // Visible tiles first so the field in front of the camera is painted as
    // soon as the loader lifts. Then the selected artist, interleaved with the
    // other collection so both artists are usable while the rest streams in.
    const tiles = []
    for (const key of activeKeys) {
      const group = chunks.get(key)
      if (!group || !group.visible) continue
      for (const tile of group.userData.tiles) {
        if (tile.disposed || !tile.group.visible) continue
        tiles.push(tile)
      }
    }
    tiles.sort((a, b) => {
      const da = Math.hypot(a.x - view.x, a.y - view.y, a.z - (view.zoom - 14))
      const db = Math.hypot(b.x - view.x, b.y - view.y, b.z - (view.zoom - 14))
      return da - db
    })

    const visible = []
    const seen = new Set()
    for (const tile of tiles) {
      const url = tile.item?.url
      if (!url || seen.has(url)) continue
      seen.add(url)
      visible.push(url)
    }

    const primaryKey = selectedCollection || defaultCollection
    const primary = []
    const secondary = []
    for (const item of items) {
      if (!item?.url) continue
      ;(item.collectionKey === primaryKey ? primary : secondary).push(item.url)
    }

    const merged = []
    let pi = 0
    let si = 0
    let count = 0
    while (pi < primary.length || si < secondary.length) {
      if (pi < primary.length) {
        merged.push(primary[pi])
        pi += 1
        count += 1
        if (count % 4 === 0 && si < secondary.length) {
          merged.push(secondary[si])
          si += 1
        }
      } else if (si < secondary.length) {
        merged.push(secondary[si])
        si += 1
      }
    }

    const output = []
    const added = new Set()
    for (const url of visible.concat(merged)) {
      if (added.has(url)) continue
      added.add(url)
      output.push(url)
    }
    return output
  }

  function warmImage(url) {
    return new Promise(resolve => {
      const image = new Image()
      image.decoding = 'async'
      image.onload = () => {
        image.onload = null
        image.onerror = null
        resolve(true)
      }
      image.onerror = () => {
        image.onload = null
        image.onerror = null
        resolve(false)
      }
      image.src = url
    })
  }

  function warmUrls(urls, { concurrency, gateCount, onProgress, onGate }) {
    let index = 0
    let done = 0
    let gated = false

    const worker = async () => {
      while (index < urls.length) {
        const url = urls[index]
        index += 1
        await warmImage(url)
        done += 1
        onProgress?.(done, urls.length, gateCount)
        if (!gated && done >= gateCount) {
          gated = true
          onGate?.()
        }
      }
    }

    const workers = Math.min(concurrency, urls.length)
    return Promise.all(Array.from({ length: workers }, worker))
  }

  async function preloadNearest() {
    refreshChunks(true)
    const urls = collectWarmUrls()

    if (urls.length === 0) {
      showProgress(1, 1)
      return
    }

    const gateCount = Math.max(1, Math.ceil(urls.length * PRELOAD_GATE))
    let resolveGate
    const gate = new Promise(resolve => {
      resolveGate = resolve
    })

    showProgress(0, urls.length, gateCount)

    // Warm the browser cache rather than the GPU texture store: decoding 900
    // images up front exhausts mobile memory. The loader lifts once 70% have
    // arrived; the remaining URLs keep warming in the background.
    warmUrls(urls, {
      concurrency: isMobile ? 5 : 10,
      gateCount,
      onProgress: (done, total) => showProgress(done, total, gateCount),
      onGate: resolveGate,
    }).catch(() => {})

    await gate
  }

  async function reveal() {
    await delay(220)
    loadingScreen.classList.add('is-hidden')
    introUI.hidden = false
    requestAnimationFrame(() => introUI.classList.add('is-visible'))

    // Only now let the scene pull textures into the GPU store; before this the
    // loader is only warming the network cache.
    texturesEnabled = true
    requestChunkRefresh()
    refreshChunks(true)
    ready = true
  }

  function enter() {
    if (!ready || entering) return

    entering = true
    pointerTarget.x = 0
    pointerTarget.y = 0
    pointer.x = 0
    pointer.y = 0
    markExploring()
    introUI.style.pointerEvents = 'none'
    enterButton.disabled = true

    const home = createChunk(0, 0, 0)
    home.visible = true
    for (const tile of home.userData.tiles) {
      if (tile.journeyTarget) requestTile(tile)
    }

    const movingTiles = []
    const seenTiles = new Set()
    for (const key of activeKeys) {
      const group = chunks.get(key)
      if (!group) continue
      for (const tile of group.userData.tiles) {
        if (tile.group.visible && !tile.disposed) {
          movingTiles.push(tile)
          seenTiles.add(tile)
        }
      }
    }
    for (const tile of home.userData.tiles) {
      if (tile.journeyTarget && !tile.disposed && !seenTiles.has(tile)) {
        tile.group.visible = true
        movingTiles.push(tile)
      }
    }

    const targets = new Map(
      activeJourneyTargets.map(target => [target.url, target])
    )
    const claimedTargets = new Set()
    const timeline = gsap.timeline({
      onComplete: () => {
        if (resolveEnter) resolveEnter()
      },
    })

    timeline.to(introUI, { opacity: 0, duration: 0.35, ease: 'power1.out' }, 0)
    timeline.to(
      view,
      {
        x: 0,
        y: 0,
        zoom: HANDOFF_ZOOM,
        duration: 1.55,
        ease: 'power2.inOut',
      },
      0
    )

    for (const tile of movingTiles) {
      const target = targets.get(tile.item.url)
      if (target && !claimedTargets.has(target.url)) {
        claimedTargets.add(target.url)
        tile.journeyTarget = target
        timeline.to(tile.group.position, {
          x: target.x,
          y: target.y,
          z: target.z,
          duration: 1.55,
          ease: 'power2.inOut',
        }, 0)
        timeline.to(tile.group.rotation, {
          x: 0,
          y: 0,
          z: 0,
          duration: 1.35,
          ease: 'power2.out',
        }, 0)
        timeline.to(tile.group.scale, {
          x: target.size / TILE,
          y: target.size / TILE,
          z: 1,
          duration: 1.4,
          ease: 'power2.inOut',
        }, 0)
        timeline.to(tile.image.scale, {
          x: 1,
          y: 1,
          duration: 1.2,
          ease: 'power2.out',
        }, 0)
        timeline.to(tile.card.scale, {
          x: 0,
          y: 0,
          duration: 0.8,
          ease: 'power2.in',
        }, 0.55)
      } else {
        timeline.to(tile.group.scale, {
          x: 0.001,
          y: 0.001,
          z: 0.001,
          duration: 0.8,
          ease: 'power2.in',
        }, 0.55)
      }
    }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    cancelAnimationFrame(raf)
    unbindEvents()

    introUI.classList.remove('is-visible')
    introUI.hidden = true

    const geometries = new Set()
    const materials = new Set()
    scene.traverse(object => {
      if (!object.isMesh) return
      if (object.geometry) geometries.add(object.geometry)
      if (object.material) materials.add(object.material)
    })
    geometries.forEach(geometry => geometry.dispose())
    materials.forEach(material => material.dispose())
    placeholderTexture.dispose()

    for (const group of chunks.values()) {
      for (const tile of group.userData.tiles) tile.disposed = true
    }

    scene.clear()
    chunks.clear()
    activeKeys.clear()
  }

  async function start() {
    resize()
    bindEvents()
    lastFrame = performance.now()
    raf = requestAnimationFrame(frame)

    await preloadNearest()
    await reveal()
    await enterPromise
    dispose()
  }

  return {
    start,
    getSelectedCollection() {
      return selectedCollection || defaultCollection
    },
    setJourneyTargets(targets) {
      activeJourneyTargets = Array.isArray(targets) ? targets : []
    },
  }
}
