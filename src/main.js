import './style.css'
import * as THREE from 'three'
import { gsap } from 'gsap'
import { Observer } from 'gsap/Observer'
import { projectRows } from './projections.js'
import { createTextureStore } from './texture-store.js'
import { createIntro } from './intro.js'

gsap.registerPlugin(Observer)

const IS_MOBILE = window.matchMedia('(max-width: 900px), (pointer: coarse)').matches
const MOBILE_ZOOM = 0.75
const renderer = new THREE.WebGLRenderer({ antialias: !IS_MOBILE, powerPreference: 'high-performance' })
// On mobile, render at 75% scale: the view appears zoomed out and the GPU does
// noticeably less work, which keeps the 3D field smooth on phones.
renderer.setPixelRatio(IS_MOBILE ? MOBILE_ZOOM : Math.min(devicePixelRatio, 2))
renderer.setSize(window.innerWidth, window.innerHeight)
document.getElementById('canvas-container').appendChild(renderer.domElement)

const scene = new THREE.Scene()
scene.background = new THREE.Color(0xf6f3ee)
scene.fog = new THREE.Fog(0xf6f3ee, 10, 42)

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 200)

const SCALE = 16
const CAM_Z = 10
const FOCUS_DIST = 5.5
const MAX_SCALE = 12
const Z_GATE = 11

const ANALYSIS_MIN_ZOOM = CAM_Z
const ANALYSIS_MAX_ZOOM = 42
const ANALYSIS_BROWSE_ZOOM = CAM_Z + 2
const ANALYSIS_FOCUS_DIST = 8

const LATERAL_OFFSET_RANGE = [-1.1, 1.1]
const DEPTH_OFFSET_RANGE = [-0.75, 0.75]
const SIZE_RANGE = [0.22, 0.46]

const BASE = import.meta.env.BASE_URL

const COLLECTIONS = {
  vangogh: {
    name: 'Vincent van Gogh',
    imagePath: `${BASE}img/vangogh/`,
    dataPath: `${BASE}data/van_gogh_data_2026.txt`,
    featureFields: ['Year_Month', 'Brightness_Median', 'Saturation_Median'],
    featureNames: 'year, brightness, and saturation',
    periods: [
      { key: '1_Early', name: 'Early', years: '1881–1885', label: '1. Early' },
      { key: '2_Paris', name: 'Paris', years: '1886–1888', label: '2. Paris' },
      { key: '3_Arles', name: 'Arles', years: '1888–1889', label: '3. Arles' },
      { key: '4_Saint-Remy-de-Provence_asylum', name: 'Saint-Rémy', years: '1889–1890', label: '4. Saint-Rémy' },
      { key: '5_Auvers-sur-Oise', name: 'Auvers', years: '1890', label: '5. Auvers-sur-Oise' },
    ],
  },
  mondrian: {
    name: 'Piet Mondrian',
    imagePath: `${BASE}img/mondrian/`,
    dataPath: `${BASE}data/mondrian_data_2026.txt`,
    featureFields: ['year', 'brightness_median', 'saturation_median', 'hue_median'],
    featureNames: 'year, brightness, saturation, and hue',
    periods: [
      { key: '1905-1908', name: 'Early', years: '1905–1908', label: '1. Early', from: 1905, to: 1908 },
      { key: '1909-1912', name: 'Paris', years: '1909–1912', label: '2. Paris', from: 1909, to: 1912 },
      { key: '1913-1917', name: 'Late', years: '1913–1917', label: '3. Late', from: 1913, to: 1917 },
    ],
  },
}

function randomBetween(min, max) {
  return min + Math.random() * (max - min)
}

function toScaledVector3([x, y, z], scale) {
  return new THREE.Vector3(x * scale, y * scale, z * scale)
}

function buildCurve(raw) {
  const origin = raw[0]
  const points = raw.map(([x, y, z]) => toScaledVector3([
    x - origin[0],
    y - origin[1],
    z - origin[2],
  ], SCALE))
  return new THREE.CatmullRomCurve3(points, true, 'catmullrom', 0.5)
}

function getCurveFrame(curve, t) {
  const pos = curve.getPoint(t)
  const tangent = curve.getTangent(t)
  return { pos, nx: -tangent.y, ny: tangent.x }
}

function parseTSV(text) {
  const lines = text.trim().split(/\r\n|\n|\r/)
  const headers = lines[0].split('\t').map(h => h.trim())
  return lines.slice(1).filter(Boolean).map(line => {
    const cols = line.split('\t')
    const row = {}
    headers.forEach((h, i) => { row[h] = (cols[i] ?? '').trim() })
    return row
  })
}

function getYear(row, collectionKey) {
  return Number.parseFloat(collectionKey === 'vangogh' ? row.Year : row.year)
}

function groupByPeriod(rows, collectionKey, periods) {
  const map = new Map(periods.map(period => [period.key, []]))
  for (const row of rows) {
    const period = collectionKey === 'vangogh'
      ? periods.find(candidate => candidate.key === row.Label_Place)
      : periods.find(candidate => getYear(row, collectionKey) >= candidate.from && getYear(row, collectionKey) <= candidate.to)
    if (!period) {
      const value = collectionKey === 'vangogh' ? row.Label_Place : row.year
      throw new Error(`No period is configured for ${collectionKey} record "${value}".`)
    }
    map.get(period.key).push(row)
  }

  for (const [key, list] of map) {
    list.sort((a, b) => {
      const aYear = Number.parseFloat(a.Year_Month ?? a.year)
      const bYear = Number.parseFloat(b.Year_Month ?? b.year)
      const da = aYear - bYear
      if (da !== 0) return da
      return (Number.parseInt(a['Image ID'] ?? a.imageID, 10) || 0) - (Number.parseInt(b['Image ID'] ?? b.imageID, 10) || 0)
    })
  }
  return map
}

function makeMondrianPaths(count) {
  return Array.from({ length: count }, (_, pathIndex) =>
    Array.from({ length: 240 }, (_, pointIndex) => {
      const t = pointIndex / 239
      const angle = t * Math.PI * 2
      const radius = 1.15 + 0.18 * Math.sin(3 * angle + pathIndex * 1.1)
      return [
        Math.cos(angle) * radius,
        Math.sin(angle) * radius,
        0.18 * Math.sin(2 * angle + pathIndex * 0.8),
      ]
    })
  )
}

function computeFocusScale(distance, maxDistance, maxScale) {
  const f = 1 - distance / maxDistance
  return 1 + f ** 3 * (maxScale - 1)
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

const VAN_GOGH_TINTS = {
  '1_Early': '#9d8a74',
  '2_Paris': '#8b9089',
  '3_Arles': '#c5a35b',
  '4_Saint-Remy-de-Provence_asylum': '#7d8b99',
  '5_Auvers-sur-Oise': '#8e9a78',
}

function tintForItem(collectionKey, row) {
  const color = new THREE.Color()

  if (collectionKey === 'vangogh') {
    color.set(VAN_GOGH_TINTS[row.Label_Place] || '#a0917d')
    const brightness = Number.parseFloat(row.Brightness_Median)
    if (Number.isFinite(brightness)) {
      color.offsetHSL(0, -0.02, ((brightness - 128) / 255) * 0.16)
    }
    return `#${color.getHexString()}`
  }

  const hue = (Number.parseFloat(row.hue_median) || 42) / 255
  const saturation = Math.min(
    0.48,
    0.18 + ((Number.parseFloat(row.saturation_median) || 60) / 255) * 0.4
  )
  const brightness = (Number.parseFloat(row.brightness_median) || 140) / 255
  color.setHSL(hue, saturation, 0.4 + brightness * 0.2)
  return `#${color.getHexString()}`
}

function buildIntroItems(collectionRows) {
  const items = []

  for (const [collectionKey, collection] of Object.entries(COLLECTIONS)) {
    for (const row of collectionRows[collectionKey]) {
      const filename = collectionKey === 'vangogh' ? row.Filename : row.filename
      if (!filename) continue

      const imageID = row['Image ID'] ?? row.imageID
      const title = collectionKey === 'vangogh'
        ? row.Title || 'Untitled'
        : `Composition ${imageID ?? ''}`.trim()

      items.push({
        url: `${collection.imagePath}${filename}`,
        title,
        year: getYear(row, collectionKey),
        collectionKey,
        collectionName: collection.name,
        tint: tintForItem(collectionKey, row),
      })
    }
  }

  // A deterministic shuffle keeps neighbouring tiles varied between reloads
  // while avoiding the cost of decoding every image up front.
  const random = seededRandom(0x5eed1a7e)
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[items[i], items[j]] = [items[j], items[i]]
  }

  return items
}

function buildJourneyLayout(rows, path, imagePath) {
  const curve = buildCurve(path)
  const random = seededRandom(0x1a7e5eed)

  return rows.map((item, index) => {
    const t = rows.length > 1 ? index / rows.length : 0
    const { pos, nx, ny } = getCurveFrame(curve, t)
    const lateralOffset = randomBetweenWith(random, ...LATERAL_OFFSET_RANGE)
    const depthOffset = randomBetweenWith(random, ...DEPTH_OFFSET_RANGE)
    const filename = item.Filename ?? item.filename

    return {
      index,
      url: `${imagePath}${filename}`,
      x: pos.x + nx * lateralOffset,
      y: pos.y + ny * lateralOffset,
      z: pos.z + depthOffset,
      size: randomBetweenWith(random, ...SIZE_RANGE),
    }
  })
}

function randomBetweenWith(random, min, max) {
  return min + random() * (max - min)
}

async function init() {
  async function fetchText(url) {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Could not load ${url} (${response.status}).`)
    return response.text()
  }

  async function fetchJson(url) {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Could not load ${url} (${response.status}).`)
    return response.json()
  }

  const [vanGoghPaths, vanGoghText, mondrianText] = await Promise.all([
    Promise.all(['path1', 'path2', 'path3', 'path4', 'path5'].map(name => fetchJson(`${BASE}paths/${name}.json`))),
    fetchText(COLLECTIONS.vangogh.dataPath),
    fetchText(COLLECTIONS.mondrian.dataPath),
  ])
  const collectionRows = {
    vangogh: parseTSV(vanGoghText),
    mondrian: parseTSV(mondrianText),
  }
  for (const [key, items] of Object.entries(collectionRows)) {
    if (items.length === 0) throw new Error(`The ${key} dataset has no image records.`)
  }

  const introItems = buildIntroItems(collectionRows)
  const firstVanGoghPeriod = groupByPeriod(
    collectionRows.vangogh,
    'vangogh',
    COLLECTIONS.vangogh.periods
  ).get(COLLECTIONS.vangogh.periods[0].key)
  const firstJourneyLayout = buildJourneyLayout(
    firstVanGoghPeriod,
    vanGoghPaths[0],
    COLLECTIONS.vangogh.imagePath
  )
  const introItemByUrl = new Map(introItems.map(item => [item.url, item]))
  const introJourneyTargets = firstJourneyLayout
    .map(target => ({ ...target, item: introItemByUrl.get(target.url) }))
    .filter(target => target.item)

  const firstMondrianPeriod = groupByPeriod(collectionRows.mondrian, 'mondrian', COLLECTIONS.mondrian.periods)
    .get(COLLECTIONS.mondrian.periods[0].key)
  const firstMondrianJourneyLayout = buildJourneyLayout(
    firstMondrianPeriod,
    makeMondrianPaths(COLLECTIONS.mondrian.periods.length)[0],
    COLLECTIONS.mondrian.imagePath
  )
  const introMondrianTargets = firstMondrianJourneyLayout
    .map(target => ({ ...target, item: introItemByUrl.get(target.url) }))
    .filter(target => target.item)

  const isMobile = window.matchMedia('(max-width: 900px), (pointer: coarse)').matches
  const textureStore = createTextureStore({
    maxConcurrent: isMobile ? 4 : 8,
    anisotropy: Math.min(isMobile ? 4 : 8, renderer.capabilities.getMaxAnisotropy()),
    // Cap decoded textures so mobile GPUs don't run out of memory. A single
    // period is well under this, so the active view is never evicted mid-use.
    maxTextures: isMobile ? 320 : 1024,
  })

  let selectedIntroCollection = 'vangogh'
  // The intro is a self-contained scene that runs on the shared renderer.
  // Its textures stay in the store, so the journey starts with a warm cache.
  const intro = createIntro({
    renderer,
    items: introItems,
    textureStore,
    journeyTargets: introJourneyTargets,
    defaultCollection: 'vangogh',
    onCollectionChange(key) {
      selectedIntroCollection = key
      intro.setJourneyTargets(key === 'mondrian' ? introMondrianTargets : introJourneyTargets)
    },
  })
  await intro.start()
  selectedIntroCollection = intro.getSelectedCollection?.() || selectedIntroCollection

  document.body.classList.remove('intro-active')
  document.body.classList.add('journey-active')

  const textureCache = new Map()
  const projectionCache = new Map()
  const planes = []
  const camProxy = { t: 0 }
  const setCamT = gsap.quickTo(camProxy, 't', { duration: 1, ease: 'power3.out' })
  const camPos = { x: 0, y: 0, z: 0 }
  const scrollToggleBtn = document.getElementById('scroll-toggle')
  const periodButtons = document.getElementById('period-buttons')
  const hint = document.querySelector('.hint')

  let collectionKey = 'vangogh'
  let collection = COLLECTIONS[collectionKey]
  let rows = collectionRows[collectionKey]
  let grouped = groupByPeriod(rows, collectionKey, collection.periods)
  let pathRaws = vanGoghPaths
  let currentPathIndex = 0
  let curve = buildCurve(pathRaws[0])
  const firstJourneyLayoutByUrl = new Map(firstJourneyLayout.map(layout => [layout.url, layout]))
  let focusTGate = (FOCUS_DIST * 1.5) / curve.getLength()
  let viewMode = 'journey'
  let targetT = 0
  let journeyRound = 0
  let autoScroll = false
  let analysisZoom = 18
  let viewYaw = 0
  let viewPitch = 0
  let analysisFocusIndex = -1
  let analysisCamTween = null
  const analysisTarget = new THREE.Vector3(0, 0, 0)

  function getTexture(filename) {
    const url = `${collection.imagePath}${filename}`
    const cached = textureCache.get(url)
    // The store may have evicted (and disposed) this texture to bound memory on
    // mobile. Re-request a fresh one when the cached reference is stale.
    const live = textureStore.get(url)
    if (cached && live && live.state === 'loaded' && live.texture === cached) return cached
    const entry = textureStore.request(url)
    if (entry.texture) textureCache.set(url, entry.texture)
    return entry.texture
  }

  function createScaleAnimator(object) {
    const proxy = { value: 1 }
    const setter = gsap.quickTo(proxy, 'value', {
      duration: 0.4,
      ease: 'power3.out',
      onUpdate: () => object.scale.setScalar(proxy.value),
    })
    setter.kill = () => gsap.killTweensOf(proxy)
    setter.proxy = proxy
    return setter
  }

  function disposeObject(object) {
    object.traverse(child => {
      if (!child.isMesh) return
      child.geometry?.dispose()
      if (Array.isArray(child.material)) child.material.forEach(m => m.dispose())
      else child.material?.dispose()
    })
  }

  function clearPlanes() {
    for (const plane of planes) {
      gsap.killTweensOf(plane.position)
      gsap.killTweensOf(plane.scale)
      gsap.killTweensOf(plane.rotation)
      if (plane.userData.image?.material) gsap.killTweensOf(plane.userData.image.material)
      if (plane.userData.border?.material) gsap.killTweensOf(plane.userData.border.material)
      scene.remove(plane)
      disposeObject(plane)
    }
    planes.length = 0
  }

  function setPlaneFocusStyle(plane, focused) {
    const materials = [plane.userData.image?.material, plane.userData.border?.material].filter(Boolean)
    for (const material of materials) {
      material.depthTest = !focused
      material.depthWrite = !focused
    }
    plane.renderOrder = focused ? 10 : 0
    if (plane.userData.image) plane.userData.image.renderOrder = focused ? 11 : 1
    if (plane.userData.border) plane.userData.border.renderOrder = focused ? 10 : 0
  }

  function makePlane(item, size) {
    const filename = item.Filename ?? item.filename
    const url = `${collection.imagePath}${filename}`
    const texture = getTexture(filename)

    const borderSize = size * 1.1
    const borderMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 1,
    })
    const border = new THREE.Mesh(new THREE.PlaneGeometry(borderSize, borderSize), borderMaterial)
    border.position.z = -0.001
    border.renderOrder = 0

    const material = new THREE.MeshBasicMaterial({
      map: texture,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 1,
    })
    const image = new THREE.Mesh(new THREE.PlaneGeometry(size, size), material)
    image.position.z = 0.001
    image.renderOrder = 1

    const group = new THREE.Group()
    group.add(border)
    group.add(image)
    group.userData.item = item
    group.userData.image = image
    group.userData.border = border
    group.userData.baseSize = size
    group.userData.setScale = createScaleAnimator(group)

    // Respect aspect ratio once the texture is ready.
    textureStore.request(url, {
      priority: 0,
      onLoad: tex => {
        const img = tex.image
        if (!img?.width || !img?.height) return
        const aspect = img.width / img.height
        let w = size
        let h = size
        if (aspect >= 1) h = size / aspect
        else w = size * aspect
        image.scale.set(w / size, h / size, 1)
        const frame = size * 0.06
        border.scale.set((w + frame) / borderSize, (h + frame) / borderSize, 1)
      },
    })

    planes.push(group)
    scene.add(group)
    return group
  }

  function updateArtistHud() {
    const years = rows.map(row => getYear(row, collectionKey)).filter(Number.isFinite)
    const range = `${Math.min(...years)}–${Math.max(...years)}`
    document.getElementById('artist-meta').textContent = `${collection.name} · ${rows.length} works · ${range}`
    document.title = `ImagePlot 3D — ${collection.name}`
  }

  function updateHud(periodIndex, count) {
    const period = collection.periods[periodIndex]
    document.getElementById('period-name').textContent = period.label
    document.getElementById('period-meta').textContent = `${period.years} · ${count} works`
  }

  function updateProjectionHud(mode) {
    const labels = { pca: 'PCA', tsne: 't-SNE', umap: 'UMAP' }
    document.getElementById('period-name').textContent = labels[mode]
    document.getElementById('period-meta').textContent = `${rows.length} works · ${collection.featureNames}`
  }

  function renderPeriodButtons() {
    periodButtons.replaceChildren()
    collection.periods.forEach((period, index) => {
      const button = document.createElement('button')
      button.className = `path-btn${index === currentPathIndex ? ' active' : ''}`
      button.type = 'button'
      button.dataset.path = String(index)
      button.setAttribute('aria-pressed', String(index === currentPathIndex))

      for (const [className, text] of [
        ['btn-num', String(index + 1)],
        ['btn-label', period.name],
        ['btn-years', period.years.replaceAll('20', '').replaceAll('18', '')],
      ]) {
        const span = document.createElement('span')
        span.className = className
        span.textContent = text
        button.appendChild(span)
      }

      periodButtons.appendChild(button)
    })
  }

  function fadePlaneMaterials(plane, opacity, duration = 0.45, delay = 0) {
    const materials = [plane.userData.image?.material, plane.userData.border?.material].filter(Boolean)
    for (const material of materials) {
      gsap.killTweensOf(material)
      gsap.to(material, { opacity, duration, delay, ease: 'power2.out' })
    }
  }

  function fadeInPlane(plane, delay = 0) {
    const materials = [plane.userData.image?.material, plane.userData.border?.material].filter(Boolean)
    for (const material of materials) {
      material.transparent = true
      material.opacity = 0
      gsap.to(material, { opacity: 1, duration: 0.55, delay, ease: 'power2.out' })
    }
  }

  function transitionOutPlanes(oldPlanes) {
    if (oldPlanes.length === 0) return
    for (const plane of oldPlanes) {
      plane.userData.setScale?.kill?.()
      gsap.killTweensOf(plane.position)
      gsap.killTweensOf(plane.scale)
      gsap.killTweensOf(plane.rotation)
      const materials = [plane.userData.image?.material, plane.userData.border?.material].filter(Boolean)
      for (const material of materials) {
        gsap.killTweensOf(material)
        gsap.to(material, {
          opacity: 0,
          duration: 0.35,
          ease: 'power2.inOut',
        })
      }
      gsap.to(plane.scale, {
        x: 0.0001,
        y: 0.0001,
        z: 0.0001,
        duration: 0.35,
        ease: 'power2.inOut',
      })
    }
    gsap.delayedCall(0.36, () => {
      for (const plane of oldPlanes) {
        scene.remove(plane)
        disposeObject(plane)
      }
    })
  }

  function clearPlanesImmediate() {
    const old = planes.splice(0, planes.length)
    for (const plane of old) {
      gsap.killTweensOf(plane.position)
      gsap.killTweensOf(plane.scale)
      gsap.killTweensOf(plane.rotation)
      if (plane.userData.image?.material) gsap.killTweensOf(plane.userData.image.material)
      if (plane.userData.border?.material) gsap.killTweensOf(plane.userData.border.material)
      scene.remove(plane)
      disposeObject(plane)
    }
  }

  function buildPlanesForPeriod(periodIndex, { animate = true } = {}) {
    const old = planes.splice(0, planes.length)
    if (animate) transitionOutPlanes(old)
    else {
      for (const plane of old) {
        scene.remove(plane)
        disposeObject(plane)
      }
    }

    const period = collection.periods[periodIndex]
    const items = grouped.get(period.key) || []
    const total = items.length

    for (let i = 0; i < total; i++) {
      const t = total > 1 ? i / total : 0
      const itemUrl = `${collection.imagePath}${items[i].Filename ?? items[i].filename}`
      const layout = collectionKey === 'vangogh' && periodIndex === 0
        ? firstJourneyLayoutByUrl.get(itemUrl)
        : null
      const { pos, nx, ny } = getCurveFrame(curve, t)
      const lateralOffset = randomBetween(...LATERAL_OFFSET_RANGE)
      const depthOffset = randomBetween(...DEPTH_OFFSET_RANGE)
      const mesh = makePlane(items[i], layout?.size ?? randomBetween(...SIZE_RANGE))
      mesh.position.set(
        layout?.x ?? pos.x + nx * lateralOffset,
        layout?.y ?? pos.y + ny * lateralOffset,
        layout?.z ?? pos.z + depthOffset
      )
      mesh.userData.t = t
      mesh.userData.periodKey = period.key
      if (animate) fadeInPlane(mesh, Math.min(i * 0.003, 0.25))
    }

    updateHud(periodIndex, total)
  }

  function getProjection(mode) {
    const key = `${collectionKey}:${mode}`
    if (!projectionCache.has(key)) {
      projectionCache.set(key, projectRows(rows, collection.featureFields, mode))
    }
    return projectionCache.get(key)
  }

  function canMorphToProjection() {
    return planes.length === rows.length && planes.every((plane, index) => plane.userData.item === rows[index])
  }

  function buildProjection(mode, coordinates, { animate = true } = {}) {
    // If we already have one plane per row in the same order, morph positions smoothly.
    if (animate && canMorphToProjection()) {
      planes.forEach((plane, index) => {
        gsap.to(plane.position, {
          x: coordinates[index][0],
          y: coordinates[index][1],
          z: coordinates[index][2],
          duration: 0.9,
          ease: 'power3.inOut',
          overwrite: true,
        })
        plane.userData.t = index / rows.length
        plane.userData.index = index
        setPlaneFocusStyle(plane, false)
        fadePlaneMaterials(plane, 1, 0.3)
      })
      analysisFocusIndex = -1
      gsap.killTweensOf(analysisTarget)
      gsap.to(analysisTarget, { x: 0, y: 0, z: 0, duration: 0.6, ease: 'power2.out' })
      updateProjectionHud(mode)
      return
    }

    const old = planes.splice(0, planes.length)
    if (animate) transitionOutPlanes(old)
    else {
      for (const plane of old) {
        scene.remove(plane)
        disposeObject(plane)
      }
    }

    const sizeRange = rows.length <= 200 ? [0.42, 0.58] : [0.28, 0.38]
    rows.forEach((item, index) => {
      const mesh = makePlane(item, randomBetween(...sizeRange))
      mesh.position.set(...coordinates[index])
      mesh.userData.t = index / rows.length
      mesh.userData.index = index
      if (animate) fadeInPlane(mesh, Math.min(index * 0.002, 0.25))
    })
    analysisFocusIndex = -1
    gsap.killTweensOf(analysisTarget)
    analysisTarget.set(0, 0, 0)
    updateProjectionHud(mode)
  }

  function nearestAnalysisIndex() {
    if (planes.length === 0) return 0
    let best = 0
    let bestDist = Infinity
    for (let i = 0; i < planes.length; i++) {
      const p = planes[i].position
      const dx = p.x - analysisTarget.x
      const dy = p.y - analysisTarget.y
      const dz = p.z - analysisTarget.z
      const d = dx * dx + dy * dy + dz * dz
      if (d < bestDist) {
        bestDist = d
        best = i
      }
    }
    return best
  }

  function focusAnalysisImage(index) {
    if (planes.length === 0) return
    const total = planes.length
    analysisFocusIndex = ((index % total) + total) % total
    const targetPlane = planes[analysisFocusIndex]
    gsap.to(analysisTarget, {
      x: targetPlane.position.x,
      y: targetPlane.position.y,
      z: targetPlane.position.z,
      duration: 0.45,
      ease: 'power3.out',
    })
  }

  function moveCameraToPathStart() {
    targetT = 0
    journeyRound = 0
    setCamT(0)
    const position = curve.getPoint(0)
    gsap.killTweensOf(camPos)
    gsap.to(camPos, {
      x: position.x,
      y: position.y,
      z: position.z + CAM_Z,
      duration: 1.1,
      ease: 'power3.inOut',
    })
  }

  function selectPeriod(index) {
    if (index === currentPathIndex) return
    currentPathIndex = index
    curve = buildCurve(pathRaws[index])
    focusTGate = (FOCUS_DIST * 1.5) / curve.getLength()
    renderPeriodButtons()
    buildPlanesForPeriod(index)
    moveCameraToPathStart()
  }

  function advanceJourneyPeriod(direction) {
    const total = collection.periods.length
    const next = (currentPathIndex + direction + total) % total
    if (next === currentPathIndex) return
    currentPathIndex = next
    curve = buildCurve(pathRaws[next])
    focusTGate = (FOCUS_DIST * 1.5) / curve.getLength()
    renderPeriodButtons()
    buildPlanesForPeriod(next, { animate: true })
  }

  function selectViewMode(mode) {
    let coordinates
    if (mode !== 'journey') {
      try {
        coordinates = getProjection(mode)
      } catch (error) {
        console.error(`Unable to calculate ${mode} projection`, error)
        const message = document.getElementById('app-error')
        message.textContent = error.message
        message.hidden = false
        return
      }
    }

    const previousMode = viewMode
    document.getElementById('app-error').hidden = true
    viewMode = mode
    autoScroll = false
    scrollToggleBtn.classList.remove('active')
    scrollToggleBtn.textContent = 'Scroll'
    scrollToggleBtn.hidden = mode !== 'journey'
    periodButtons.hidden = mode !== 'journey'
    document.getElementById('projection-note').hidden = mode === 'journey'
    document.querySelectorAll('.mode-btn').forEach(button => {
      const active = button.dataset.viewMode === mode
      button.classList.toggle('active', active)
      button.setAttribute('aria-pressed', String(active))
    })

    if (mode === 'journey') {
      if (analysisCamTween) analysisCamTween.kill()
      hint.textContent = 'scroll / drag to travel · click a period to switch'
      renderPeriodButtons()
      buildPlanesForPeriod(currentPathIndex, { animate: true })
      moveCameraToPathStart()
      return
    }

    hint.textContent = 'scroll to zoom · drag to rotate · scroll when zoomed in to browse images'
    document.getElementById('projection-note').textContent =
      `Projection uses catalog metadata: ${collection.featureNames}.`

    const switchingBetweenProjections = previousMode !== 'journey'
    if (!switchingBetweenProjections) {
      // Smoothly settle into the analysis view when coming from the journey.
      const camState = { zoom: Math.max(analysisZoom, 24), yaw: 0.55, pitch: 0.28 }
      analysisZoom = camState.zoom
      viewYaw = camState.yaw
      viewPitch = camState.pitch
      analysisFocusIndex = -1
      gsap.killTweensOf(analysisTarget)
      analysisTarget.set(0, 0, 0)
      gsap.killTweensOf(camPos)
      if (analysisCamTween) analysisCamTween.kill()
      analysisCamTween = gsap.to(camState, {
        zoom: 18,
        yaw: 0,
        pitch: 0,
        duration: 1.1,
        ease: 'power3.inOut',
        onUpdate: () => {
          analysisZoom = camState.zoom
          viewYaw = camState.yaw
          viewPitch = camState.pitch
        },
      })
    } else {
      analysisFocusIndex = -1
      // Keep orientation/zoom for a smooth projection-to-projection morph.
    }

    buildProjection(mode, coordinates, { animate: true })
  }

  function selectCollection(key) {
    if (!COLLECTIONS[key] || key === collectionKey) return
    collectionKey = key
    collection = COLLECTIONS[key]
    rows = collectionRows[key]
    grouped = groupByPeriod(rows, key, collection.periods)
    pathRaws = key === 'vangogh' ? vanGoghPaths : makeMondrianPaths(collection.periods.length)
    currentPathIndex = 0
    curve = buildCurve(pathRaws[0])
    focusTGate = (FOCUS_DIST * 1.5) / curve.getLength()

    document.querySelectorAll('.collection-btn').forEach(button => {
      const active = button.dataset.collection === key
      button.classList.toggle('active', active)
      button.setAttribute('aria-pressed', String(active))
    })
    updateArtistHud()
    renderPeriodButtons()
    selectViewMode(viewMode)
  }

  function selectPeriodIfJourney(index) {
    if (viewMode === 'journey') selectPeriod(index)
  }

  updateArtistHud()
  renderPeriodButtons()
  buildPlanesForPeriod(0, { animate: false })
  if (selectedIntroCollection !== collectionKey) {
    selectCollection(selectedIntroCollection)
  }

  const SENSITIVITY = 0.8 / (window.innerHeight * 4)
  const AUTO_SCROLL_DURATION = 10
  const AUTO_T_PER_SEC = 1 / AUTO_SCROLL_DURATION
  Observer.create({
    target: window,
    type: 'wheel,touch,pointer',
    onChange: self => {
      if (viewMode === 'journey') {
        if (autoScroll) return
        targetT += self.deltaY * SENSITIVITY
        setCamT(targetT)
      } else if (self.event?.type === 'wheel') {
        if (analysisCamTween) {
          analysisCamTween.kill()
          analysisCamTween = null
        }
        const dy = self.deltaY
        const isZoomGesture = self.event.ctrlKey || self.event.metaKey

        if (isZoomGesture) {
          analysisZoom = THREE.MathUtils.clamp(analysisZoom + dy * 0.012, ANALYSIS_MIN_ZOOM, ANALYSIS_MAX_ZOOM)
          if (analysisZoom > ANALYSIS_BROWSE_ZOOM && analysisFocusIndex !== -1) {
            analysisFocusIndex = -1
            gsap.to(analysisTarget, { x: 0, y: 0, z: 0, duration: 0.45, ease: 'power3.out' })
          }
          return
        }

        if (dy < 0) {
          // Zoom in; once fully zoomed in, continue by browsing through images.
          if (analysisZoom > ANALYSIS_MIN_ZOOM + 0.01) {
            analysisZoom = THREE.MathUtils.clamp(analysisZoom + dy * 0.012, ANALYSIS_MIN_ZOOM, ANALYSIS_MAX_ZOOM)
            if (analysisZoom <= ANALYSIS_MIN_ZOOM + 0.01 && analysisFocusIndex < 0 && planes.length > 0) {
              focusAnalysisImage(nearestAnalysisIndex())
            }
          } else if (planes.length > 0) {
            analysisZoom = ANALYSIS_MIN_ZOOM
            if (analysisFocusIndex < 0) focusAnalysisImage(nearestAnalysisIndex())
            else focusAnalysisImage(analysisFocusIndex + Math.max(1, Math.round(Math.abs(dy) / 80)))
          }
        } else if (dy > 0) {
          // While fully zoomed in, scroll back through images before zooming out.
          if (analysisFocusIndex >= 0 && analysisZoom <= ANALYSIS_MIN_ZOOM + 0.01) {
            const steps = Math.max(1, Math.round(Math.abs(dy) / 80))
            const nextIndex = analysisFocusIndex - steps
            if (nextIndex >= 0) {
              focusAnalysisImage(nextIndex)
            } else {
              analysisFocusIndex = -1
              gsap.to(analysisTarget, { x: 0, y: 0, z: 0, duration: 0.45, ease: 'power3.out' })
              analysisZoom = THREE.MathUtils.clamp(analysisZoom + dy * 0.012, ANALYSIS_MIN_ZOOM, ANALYSIS_MAX_ZOOM)
            }
          } else {
            analysisZoom = THREE.MathUtils.clamp(analysisZoom + dy * 0.012, ANALYSIS_MIN_ZOOM, ANALYSIS_MAX_ZOOM)
            if (analysisZoom > ANALYSIS_BROWSE_ZOOM && analysisFocusIndex !== -1) {
              analysisFocusIndex = -1
              gsap.to(analysisTarget, { x: 0, y: 0, z: 0, duration: 0.45, ease: 'power3.out' })
            }
          }
        }
      } else {
        if (analysisCamTween) {
          analysisCamTween.kill()
          analysisCamTween = null
        }
        viewYaw += self.deltaX * 0.004
        viewPitch = THREE.MathUtils.clamp(viewPitch - self.deltaY * 0.004, -1.1, 1.1)
      }
    },
  })

  scrollToggleBtn.addEventListener('click', () => {
    autoScroll = !autoScroll
    scrollToggleBtn.classList.toggle('active', autoScroll)
    scrollToggleBtn.textContent = autoScroll ? 'Auto' : 'Scroll'
  })

  document.querySelectorAll('.collection-btn').forEach(button => {
    button.addEventListener('click', () => selectCollection(button.dataset.collection))
  })
  document.querySelectorAll('.mode-btn').forEach(button => {
    button.addEventListener('click', () => selectViewMode(button.dataset.viewMode))
  })
  periodButtons.addEventListener('click', event => {
    const button = event.target.closest('.path-btn')
    if (!button) return
    const index = Number.parseInt(button.dataset.path, 10)
    if (Number.isInteger(index)) selectPeriodIfJourney(index)
  })

  let lastTime = performance.now()
  let rafId = 0
  let paused = false
  function animate() {
    rafId = requestAnimationFrame(animate)
    if (paused) {
      lastTime = performance.now()
      return
    }

    const now = performance.now()
    const delta = (now - lastTime) / 1000
    lastTime = now

    if (viewMode === 'journey') {
      if (autoScroll) {
        targetT += AUTO_T_PER_SEC * delta
        setCamT(targetT)
      }

      const round = Math.floor(targetT)
      if (round !== journeyRound) {
        const direction = round > journeyRound ? 1 : -1
        const steps = Math.abs(round - journeyRound)
        for (let step = 0; step < steps; step++) advanceJourneyPeriod(direction)
        journeyRound = round
      }

      const t = ((1 - camProxy.t) % 1 + 1) % 1
      const pathPosition = curve.getPoint(t)
      if (!gsap.isTweening(camPos)) {
        camPos.x = pathPosition.x
        camPos.y = pathPosition.y
        camPos.z = pathPosition.z + CAM_Z
      }
      camera.position.set(camPos.x, camPos.y, camPos.z)

      for (const plane of planes) {
        const dx = camera.position.x - plane.position.x
        const dy = camera.position.y - plane.position.y
        const dz = Math.abs(camera.position.z - plane.position.z)
        const distanceXY = Math.sqrt(dx * dx + dy * dy)
        let distanceT = Math.abs(plane.userData.t - t)
        if (distanceT > 0.5) distanceT = 1 - distanceT
        const inFocus = distanceT < focusTGate && dz < Z_GATE && distanceXY < FOCUS_DIST
        plane.userData.setScale(inFocus ? computeFocusScale(distanceXY, FOCUS_DIST, MAX_SCALE) : 1)
      }
    } else {
      const cosPitch = Math.cos(viewPitch)
      camera.position.set(
        analysisTarget.x + analysisZoom * Math.sin(viewYaw) * cosPitch,
        analysisTarget.y + analysisZoom * Math.sin(viewPitch),
        analysisTarget.z + analysisZoom * Math.cos(viewYaw) * cosPitch
      )
      camera.lookAt(analysisTarget)

      for (const plane of planes) {
        const isSelected = analysisFocusIndex >= 0 && plane.userData.index === analysisFocusIndex
        if (isSelected) {
          plane.userData.setScale(MAX_SCALE)
          setPlaneFocusStyle(plane, true)
          continue
        }

        setPlaneFocusStyle(plane, false)

        const dx = camera.position.x - plane.position.x
        const dy = camera.position.y - plane.position.y
        const dz = camera.position.z - plane.position.z
        const distance = Math.sqrt(dx * dx + dy * dy + dz * dz)
        const inFocus = distance < ANALYSIS_FOCUS_DIST
        plane.userData.setScale(inFocus ? computeFocusScale(distance, ANALYSIS_FOCUS_DIST, MAX_SCALE) : 1)
      }
    }

    renderer.render(scene, camera)
  }

  animate()

  // Pause rendering when the tab is hidden or the GPU context is lost. Mobile
  // browsers aggressively background tabs and mobile GPUs lose context under
  // memory pressure; without this the scene either drains battery or shows a
  // permanently blank canvas.
  function setPaused(value) {
    if (paused === value) return
    paused = value
    lastTime = performance.now()
  }

  document.addEventListener('visibilitychange', () => {
    setPaused(document.hidden)
  })

  renderer.domElement.addEventListener('webglcontextlost', event => {
    // Prevent the default so the browser attempts to restore the context.
    event.preventDefault()
    setPaused(true)
  })

  renderer.domElement.addEventListener('webglcontextrestored', () => {
    // Textures/geometries are re-uploaded lazily by three.js on next render.
    setPaused(false)
  })

  window.addEventListener('pagehide', () => setPaused(true))
  window.addEventListener('pageshow', () => setPaused(document.hidden))

}

init().catch(error => {
  console.error('Unable to initialize ImagePlot 3D', error)
  document.getElementById('loading-screen')?.classList.add('is-hidden')
  const introUI = document.getElementById('intro-ui')
  if (introUI) introUI.hidden = true
  document.body.classList.remove('intro-active')
  const message = document.getElementById('app-error')
  message.textContent = error.message
  message.hidden = false
})

let resizeRaf = 0
function applyResize() {
  resizeRaf = 0
  const w = window.innerWidth
  const h = window.innerHeight
  if (w === 0 || h === 0) return
  // Keep the mobile 75% render scale consistent across resizes/orientation.
  renderer.setPixelRatio(IS_MOBILE ? MOBILE_ZOOM : Math.min(devicePixelRatio, 2))
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
}
window.addEventListener('resize', () => {
  // Coalesce the burst of resize events (notably mobile orientation changes).
  if (resizeRaf) return
  resizeRaf = requestAnimationFrame(applyResize)
}, { passive: true })
window.addEventListener('orientationchange', () => {
  if (resizeRaf) cancelAnimationFrame(resizeRaf)
  resizeRaf = requestAnimationFrame(applyResize)
})
