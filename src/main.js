import './style.css'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { gsap } from 'gsap'
import { Observer } from 'gsap/Observer'
import { projectRows } from './projections.js'
import { createTextureStore } from './texture-store.js'
import { createIntro } from './intro.js'
import { getArtworkInfo } from './artworks.js'
import TextAnimation from './text-animation.js'

gsap.registerPlugin(Observer)

const IS_MOBILE = window.matchMedia('(max-width: 900px), (pointer: coarse)').matches
const MOBILE_ZOOM = 0.75
// Fail with a message instead of an endless loading spinner on browsers
// without WebGL2 (three.js requires it); the renderer is created below at
// module scope, before init()'s error handling can catch anything.
if (!window.WebGL2RenderingContext) {
  document.getElementById('loading-screen')?.classList.add('is-hidden')
  const message = document.getElementById('app-error')
  if (message) {
    message.textContent = 'WebGL is not available in this browser, so the 3D view cannot start. Try a recent version of Chrome, Edge, Firefox, or Safari.'
    message.hidden = false
  }
  throw new Error('WebGL2 is not available in this browser.')
}
const renderer = new THREE.WebGLRenderer({ antialias: !IS_MOBILE, powerPreference: 'high-performance' })
// On mobile, render at 75% scale: the view appears zoomed out and the GPU does
// noticeably less work, which keeps the 3D field smooth on phones.
renderer.setPixelRatio(IS_MOBILE ? MOBILE_ZOOM : Math.min(devicePixelRatio, 2))
renderer.setSize(window.innerWidth, window.innerHeight)
document.getElementById('canvas-container').appendChild(renderer.domElement)

// A white-to-paper gradient replaces the flat backdrop. As a screen-space
// texture it stays fixed while the camera moves, keeping the field bright and
// giving the depth-layered artworks a soft glow instead of a hard flat fill.
function createBackdropTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 16
  canvas.height = 1024
  const context = canvas.getContext('2d')
  const gradient = context.createLinearGradient(0, 0, 0, canvas.height)
  gradient.addColorStop(0, '#ffffff')
  gradient.addColorStop(0.52, '#fdfcf9')
  gradient.addColorStop(1, '#f6f3ee')
  context.fillStyle = gradient
  context.fillRect(0, 0, canvas.width, canvas.height)

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

const scene = new THREE.Scene()
scene.background = createBackdropTexture()
scene.fog = new THREE.Fog(0xf6f3ee, 10, 42)

// A soft studio environment gives the analysis spheres believable, high-end
// reflections and specular highlights. MeshBasicMaterial artwork is unaffected.
const pmremGenerator = new THREE.PMREMGenerator(renderer)
const studioEnvironment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04)
scene.environment = studioEnvironment.texture
scene.environmentIntensity = 0.9
pmremGenerator.dispose()

const keyLight = new THREE.DirectionalLight(0xfff4e4, 2.4)
keyLight.position.set(8, 10, 12)
scene.add(keyLight)
const fillLight = new THREE.DirectionalLight(0xe3ecff, 0.9)
fillLight.position.set(-10, -5, 8)
scene.add(fillLight)
const rimLight = new THREE.DirectionalLight(0xffffff, 1.6)
rimLight.position.set(-2, 6, -12)
scene.add(rimLight)

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 200)
const textureFrustum = new THREE.Frustum()
const textureProjectionView = new THREE.Matrix4()

const analysisAxes = new THREE.Group()
const analysisGrid = new THREE.GridHelper(16, 8, 0x7d827e, 0x747975)
analysisGrid.rotation.x = Math.PI / 2
analysisGrid.position.z = -7.55
analysisGrid.material.transparent = true
analysisGrid.material.opacity = 0.28
analysisGrid.material.depthWrite = false
analysisAxes.add(analysisGrid)

const axisGeometry = new THREE.BufferGeometry()
axisGeometry.setFromPoints([
  new THREE.Vector3(-8, 0, -7.5),
  new THREE.Vector3(8, 0, -7.5),
  new THREE.Vector3(0, -8, -7.5),
  new THREE.Vector3(0, 8, -7.5),
  new THREE.Vector3(0, 0, -15.5),
  new THREE.Vector3(0, 0, 0.5),
])
analysisAxes.add(new THREE.LineSegments(
  axisGeometry,
  new THREE.LineBasicMaterial({ color: 0xaaa79f, transparent: true, opacity: 0.48 })
))
scene.add(analysisAxes)
analysisAxes.visible = false

const particleMaterial = new THREE.ShaderMaterial({
  uniforms: {
    viewportHeight: { value: window.innerHeight * renderer.getPixelRatio() },
    uOpacity: { value: 0 },
  },
  transparent: true,
  depthWrite: false,
  vertexColors: true,
  vertexShader: `
    attribute float size;
    varying vec3 vColor;
    uniform float viewportHeight;
    void main() {
      vColor = color;
      vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * viewPosition;
      gl_PointSize = size * viewportHeight * 0.8660254 / max(-viewPosition.z, 1.0);
    }
  `,
  fragmentShader: `
    varying vec3 vColor;
    uniform float uOpacity;
    void main() {
      vec2 offset = gl_PointCoord - vec2(0.5);
      float alpha = exp(-dot(offset, offset) * 30.0) * 0.4 * uOpacity;
      if (alpha < 0.008) discard;
      gl_FragColor = vec4(vColor, alpha);
    }
  `,
})
const analysisParticles = new THREE.Points(new THREE.BufferGeometry(), particleMaterial)
analysisParticles.renderOrder = -1
analysisParticles.visible = false
scene.add(analysisParticles)

const SCALE = 16
const CAM_Z = 10
const FOCUS_DIST = 5.5
const MAX_SCALE = 12
const Z_GATE = 11

const ANALYSIS_MIN_ZOOM = CAM_Z
const ANALYSIS_MAX_ZOOM = 42
const ANALYSIS_BROWSE_ZOOM = CAM_Z + 2
const ANALYSIS_FOCUS_DIST = 8
const JOURNEY_MIN_CAMERA_ZOOM = 0.6
const JOURNEY_MAX_CAMERA_ZOOM = 3

const LATERAL_OFFSET_RANGE = [-1.1, 1.1]
const DEPTH_OFFSET_RANGE = [-0.75, 0.75]
const SIZE_RANGE = [0.22, 0.46]

const BASE = import.meta.env.BASE_URL

const COLLECTIONS = {
  vangogh: {
    key: 'vangogh',
    name: 'Vincent van Gogh',
    imagePath: `${BASE}img/vangogh/`,
    dataPath: `${BASE}data/van_gogh_data_2026.txt`,
    featureDataPath: `${BASE}data/van_gogh_features_2026.txt`,
    // A varied, readable starting point across tone, colour, and structure.
    // The full set of extracted features remains available in the Features panel.
    defaultFeatureFields: [
      'Brightness_Median',
      'Saturation_Median',
      'brightness_stdev',
      'saturation_stdev',
      'hue_median',
      'hue_stdev',
      'edge_density',
      'local_contrast',
      'brightness_entropy',
      'pct_horizontal',
      'pct_vertical',
      'aspect_ratio',
    ],
    defaultAxis: { x: 'Brightness_Median', y: 'Saturation_Median', z: 'brightness_stdev' },
    periods: [
      { key: '1_Early', name: 'Early', years: '1881–1885', label: '1. Early' },
      { key: '2_Paris', name: 'Paris', years: '1886–1888', label: '2. Paris' },
      { key: '3_Arles', name: 'Arles', years: '1888–1889', label: '3. Arles' },
      { key: '4_Saint-Remy-de-Provence_asylum', name: 'Saint-Rémy', years: '1889–1890', label: '4. Saint-Rémy' },
      { key: '5_Auvers-sur-Oise', name: 'Auvers', years: '1890', label: '5. Auvers-sur-Oise' },
    ],
  },
  mondrian: {
    key: 'mondrian',
    name: 'Piet Mondrian',
    imagePath: `${BASE}img/mondrian/`,
    dataPath: `${BASE}data/mondrian_data_2026.txt`,
    featureDataPath: `${BASE}data/mondrian_features_2026.txt`,
    defaultFeatureFields: [
      'brightness_median',
      'saturation_median',
      'hue_median',
      'brightness_stdev',
      'saturation_stdev',
      'hue_stdev',
      'edge_density',
      'local_contrast',
      'brightness_entropy',
      'pct_horizontal',
      'pct_vertical',
      'aspect_ratio',
    ],
    defaultAxis: { x: 'brightness_median', y: 'saturation_median', z: 'brightness_stdev' },
    periods: [
      { key: '1905-1908', name: 'Early', years: '1905–1908', label: '1. Early', from: 1905, to: 1908 },
      { key: '1909-1912', name: 'Paris', years: '1909–1912', label: '2. Paris', from: 1909, to: 1912 },
      { key: '1913-1917', name: 'Late', years: '1913–1917', label: '3. Late', from: 1913, to: 1917 },
    ],
  },
}

// Columns that identify a row rather than describe its appearance.
const ID_FIELD = /^(filename|file|image[\s_-]?id|imageid|id|index)$/i
const TIME_FIELD = /^(year|year_month|month)$/i

const GRID_LABELS = {
  TL: 'Top left',
  TC: 'Top centre',
  TR: 'Top right',
  ML: 'Middle left',
  MC: 'Centre',
  MR: 'Middle right',
  BL: 'Bottom left',
  BC: 'Bottom centre',
  BR: 'Bottom right',
}

const FEATURE_GROUPS = [
  {
    id: 'basics',
    label: 'Basics',
    matches: field => /^(brightness_median|brightness_stdev|saturation_median|saturation_stdev|hue_median|hue_stdev)$/i.test(field),
  },
  {
    id: 'grid',
    label: 'Composition',
    matches: field => /^grid_/i.test(field),
  },
  {
    id: 'histogram',
    label: 'Histograms',
    matches: field => /^(gray|sat)_hist_/i.test(field),
  },
  {
    id: 'grayscale',
    label: 'Grayscale',
    matches: field => /brightness|local_contrast/i.test(field),
  },
  {
    id: 'color',
    label: 'Colour',
    matches: field => /saturation|hue|_(red|green|blue)_mean$/i.test(field),
  },
  {
    id: 'structure',
    label: 'Structure',
    matches: field => /^(edge_density|pct_horizontal|pct_vertical|pct_diagonal|dominant_angle|aspect_ratio)$/i.test(field),
  },
  {
    id: 'metadata',
    label: 'Metadata',
    matches: field => TIME_FIELD.test(field),
  },
]

const FEATURE_GROUP_ORDER = ['basics', 'structure', 'grayscale', 'color', 'grid', 'histogram', 'metadata']

function featureGroupFor(field) {
  return FEATURE_GROUPS.find(group => group.matches(field))?.id || 'other'
}

function groupLabelFor(id) {
  return FEATURE_GROUPS.find(group => group.id === id)?.label || 'Other'
}

function humanizeField(field) {
  const normalized = field.replace(/^grid_([A-Z]{2})_(.+)$/i, (_, cell, channel) => {
    return `${GRID_LABELS[cell.toUpperCase()] || cell} ${channel}`
  })
  const histogram = normalized.match(/^(gray|sat)_hist_(\d+)$/i)
  if (histogram) {
    const channel = histogram[1].toLowerCase() === 'gray' ? 'Tone' : 'Saturation'
    return `${channel} hist ${Number.parseInt(histogram[2], 10)}`
  }
  const labels = {
    brightness_median: 'Brightness median',
    brightness_stdev: 'Brightness spread',
    saturation_median: 'Saturation median',
    saturation_stdev: 'Saturation spread',
    hue_median: 'Hue median',
    hue_stdev: 'Hue spread',
    brightness_entropy: 'Brightness entropy',
    hue_entropy: 'Hue entropy',
    edge_density: 'Edge density',
    pct_horizontal: 'Horizontal lines %',
    pct_vertical: 'Vertical lines %',
    pct_diagonal: 'Diagonal lines %',
    dominant_angle: 'Dominant angle°',
    local_contrast: 'Local contrast',
    aspect_ratio: 'Aspect ratio',
    red_mean: 'Red mean',
    green_mean: 'Green mean',
    blue_mean: 'Blue mean',
    year: 'Year',
    year_month: 'Year (continuous)',
    month: 'Month',
  }
  const key = normalized.toLowerCase()
  if (labels[key]) return labels[key]
  return normalized
    .replace(/_/g, ' ')
    .replace(/\b\w/g, character => character.toUpperCase())
}

function mergeFeatureRows(rows, featureRows) {
  const featuresByName = new Map()
  for (const featureRow of featureRows) {
    const name = (featureRow.filename ?? featureRow.Filename ?? '').trim().toLowerCase()
    if (name) featuresByName.set(name, featureRow)
  }

  let merged = 0
  for (const row of rows) {
    const name = (row.Filename ?? row.filename ?? '').trim().toLowerCase()
    const featureRow = featuresByName.get(name)
    if (!featureRow) continue
    let added = false
    for (const [field, value] of Object.entries(featureRow)) {
      // Keep the hand-curated catalog values; extraction only fills gaps.
      if (field.toLowerCase() === 'filename' || value === '' || value == null) continue
      if (Object.keys(row).some(existing => existing.toLowerCase() === field.toLowerCase())) continue
      row[field] = value
      added = true
    }
    if (added) merged += 1
  }
  return merged
}

function buildNumericFields(rows) {
  if (rows.length === 0) return []
  const keys = [...new Set(rows.flatMap(row => Object.keys(row)))]
  const fields = keys.filter(field => {
    if (ID_FIELD.test(field)) return false
    return rows.every(row => {
      const value = row[field]
      return value === '' || value == null || Number.isFinite(Number(value))
    })
  })

  return fields
    .map(field => ({
      field,
      label: humanizeField(field),
      group: featureGroupFor(field),
    }))
    .sort((a, b) => {
      const groupIndex = group => {
        const index = FEATURE_GROUP_ORDER.indexOf(group)
        return index === -1 ? FEATURE_GROUP_ORDER.length : index
      }
      const groupDelta = groupIndex(a.group) - groupIndex(b.group)
      if (groupDelta !== 0) return groupDelta
      return a.label.localeCompare(b.label)
    })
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

function saturationColor(row) {
  const saturation = Number.parseFloat(row.Saturation_Median ?? row.saturation_median)
  const t = THREE.MathUtils.clamp((Number.isFinite(saturation) ? saturation : 128) / 255, 0, 1)
  const stops = [
    [35, 91, 177],
    [67, 190, 160],
    [236, 171, 67],
    [246, 220, 74],
  ]
  const scaled = t * (stops.length - 1)
  const index = Math.min(stops.length - 2, Math.floor(scaled))
  const local = scaled - index
  const channels = stops[index].map((channel, i) =>
    (channel + (stops[index + 1][i] - channel) * local) / 255
  )
  return new THREE.Color().setRGB(...channels, THREE.SRGBColorSpace)
}

// Chronology palette used by the reference ImagePlot: blue → teal → orange →
// yellow → red. Spheres are coloured with this and scaled by their place in the
// collection's timeline.
function yearToColor(t) {
  const value = THREE.MathUtils.clamp(t, 0, 1)
  let r
  let g
  let b
  if (value <= 0.25) {
    const s = value / 0.25
    r = Math.round(20 + s * 0)
    g = Math.round(50 + s * 160)
    b = Math.round(190 - s * 30)
  } else if (value <= 0.5) {
    const s = (value - 0.25) / 0.25
    r = Math.round(20 + s * 215)
    g = Math.round(210 - s * 60)
    b = Math.round(160 - s * 130)
  } else if (value <= 0.75) {
    const s = (value - 0.5) / 0.25
    r = Math.round(235 + s * 20)
    g = Math.round(150 + s * 90)
    b = Math.round(30 - s * 20)
  } else {
    const s = (value - 0.75) / 0.25
    r = Math.round(255 - s * 55)
    g = Math.round(240 - s * 180)
    b = Math.round(10 + s * 40)
  }
  return new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace)
}

// Shared sphere geometry keeps hundreds of analysis markers cheap. Each marker
// is a crisp, studio-lit sphere with a faint rim of atmospheric haze — no
// blurred disc sprite.
const sphereGeometry = new THREE.SphereGeometry(
  1,
  IS_MOBILE ? 16 : 28,
  IS_MOBILE ? 12 : 18
)

function makeHazeMaterial(color) {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: color.clone().lerp(new THREE.Color(0xffffff), 0.55) },
      uOpacity: { value: 1 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vView = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        float rim = 1.0 - abs(dot(normalize(vNormal), normalize(vView)));
        float alpha = pow(rim, 2.4) * uOpacity * 0.32;
        if (alpha < 0.002) discard;
        gl_FragColor = vec4(uColor, alpha);
        #include <colorspace_fragment>
      }
    `,
  })
  // Let the shared fade helpers tween this like any other material.
  Object.defineProperty(material, 'opacity', {
    configurable: true,
    get: () => material.uniforms.uOpacity.value,
    set: value => { material.uniforms.uOpacity.value = value },
  })
  return material
}

function getTimeValue(row, collectionKey) {
  if (collectionKey === 'vangogh') {
    return Number.parseFloat(row.Year_Month ?? row.Year ?? row.year)
  }
  return Number.parseFloat(row.year ?? row.Year)
}

const PAPER_COLOR = new THREE.Color(0xf6f3ee)
const PARTICLE_MORPH_DURATION = 0.9

function updateAnalysisParticles(coordinates, sourceRows, { animate = true } = {}) {
  const count = coordinates.length
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  const state = analysisParticles.userData

  coordinates.forEach((point, index) => {
    const offset = index * 3
    positions[offset] = point[0]
    positions[offset + 1] = point[1]
    positions[offset + 2] = point[2] - 0.02

    // Keep the saturation cue, but let the paper ground it so the field reads
    // as a soft constellation instead of a coloured haze.
    const color = saturationColor(sourceRows[index]).lerp(PAPER_COLOR, 0.62)
    colors[offset] = color.r
    colors[offset + 1] = color.g
    colors[offset + 2] = color.b

    const saturation = Number.parseFloat(
      sourceRows[index].Saturation_Median ?? sourceRows[index].saturation_median
    )
    const amount = THREE.MathUtils.clamp((Number.isFinite(saturation) ? saturation : 128) / 255, 0, 1)
    sizes[index] = 0.07 + amount * 0.1
  })

  let geometry = analysisParticles.geometry
  const canReuse = geometry.getAttribute('position')?.count === count

  if (!canReuse) {
    geometry?.dispose()
    geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1))
    analysisParticles.geometry = geometry
    state.startPositions = null
    state.targetPositions = null
    state.progress = 1
  } else {
    const colorAttribute = geometry.getAttribute('color')
    const sizeAttribute = geometry.getAttribute('size')
    colorAttribute.array.set(colors)
    sizeAttribute.array.set(sizes)
    colorAttribute.needsUpdate = true
    sizeAttribute.needsUpdate = true

    const positionAttribute = geometry.getAttribute('position')
    if (animate) {
      // Ease the field into the new projection alongside the artwork planes so
      // the background never jumps while the images are in motion.
      state.startPositions = positionAttribute.array.slice()
      state.targetPositions = positions
      state.progress = 0
    } else {
      positionAttribute.array.set(positions)
      positionAttribute.needsUpdate = true
      state.startPositions = null
      state.targetPositions = null
      state.progress = 1
    }
  }

  state.count = count
  analysisParticles.frustumCulled = false
}

function stepAnalysisParticles(delta) {
  const state = analysisParticles.userData
  if (!analysisParticles.visible || !state.targetPositions || state.progress >= 1) return

  const positionAttribute = analysisParticles.geometry.getAttribute('position')
  if (!positionAttribute) return

  state.progress = Math.min(1, state.progress + delta / PARTICLE_MORPH_DURATION)
  const t = state.progress
  const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
  const array = positionAttribute.array
  const start = state.startPositions
  const target = state.targetPositions

  for (let i = 0; i < array.length; i++) {
    array[i] = start[i] + (target[i] - start[i]) * eased
  }
  positionAttribute.needsUpdate = true

  if (state.progress >= 1) {
    state.startPositions = null
    state.targetPositions = null
  }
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
        filename,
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

  const [vanGoghPaths, vanGoghText, mondrianText, vanGoghFeaturesText, mondrianFeaturesText] = await Promise.all([
    Promise.all(['path1', 'path2', 'path3', 'path4', 'path5'].map(name => fetchJson(`${BASE}paths/${name}.json`))),
    fetchText(COLLECTIONS.vangogh.dataPath),
    fetchText(COLLECTIONS.mondrian.dataPath),
    fetchText(COLLECTIONS.vangogh.featureDataPath),
    fetchText(COLLECTIONS.mondrian.featureDataPath),
  ])
  const collectionRows = {
    vangogh: parseTSV(vanGoghText),
    mondrian: parseTSV(mondrianText),
  }
  const featureRows = {
    vangogh: parseTSV(vanGoghFeaturesText),
    mondrian: parseTSV(mondrianFeaturesText),
  }
  for (const [key, items] of Object.entries(collectionRows)) {
    if (items.length === 0) throw new Error(`The ${key} dataset has no image records.`)
    const merged = mergeFeatureRows(items, featureRows[key])
    const numericFields = buildNumericFields(items)
    COLLECTIONS[key].numericFields = numericFields
    COLLECTIONS[key].featureFields = numericFields
      .map(option => option.field)
      .filter(field => !TIME_FIELD.test(field))
    console.info(`[ImagePlot] ${key}: ${items.length} works, ${numericFields.length} numeric columns, ${merged} feature rows merged`)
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
    // Cap decoded textures so mobile GPUs don't run out of memory; the
    // least-recently-used entries are evicted and re-requested when they
    // come back into view. Mobile also downscales decoded images to 512px --
    // at native size a few hundred artworks would exceed a phone's texture
    // memory and lose the WebGL context, blanking the whole view.
    maxTextures: isMobile ? 192 : 1024,
    maxTextureSize: isMobile ? 512 : 0,
  })

  let selectedIntroCollection = 'vangogh'
  let autoScroll = false

  // Premium hover label shown below the hovered painting.
  const artworkLabel = document.getElementById('artwork-label')
  const artworkLabelTitle = document.getElementById('artwork-label-title')
  const artworkLabelYear = document.getElementById('artwork-label-year')
  let labelPlane = null
  let labelPinned = false

  function formatYear(year) {
    const value = Number.parseFloat(year)
    return Number.isFinite(value) ? String(Math.floor(value)) : ''
  }

  function setLabelVisible(visible) {
    artworkLabel.classList.toggle('is-visible', visible)
    artworkLabel.setAttribute('aria-hidden', visible ? 'false' : 'true')
    if (!visible) artworkLabel.style.opacity = ''
  }

  function showArtworkLabel(plane, { pinned = false } = {}) {
    if (!plane?.userData?.item) return
    const item = plane.userData.item
    const col = COLLECTIONS[item.collectionKey] || collection
    const info = getArtworkInfo(item, item.collectionKey || col?.key, col)
    const year = formatYear(info.year ?? item.Year ?? item.year ?? item.Year_Month)
    artworkLabelTitle.textContent = info.title || item.Title || item.title || ''
    artworkLabelYear.textContent = year
    labelPlane = plane
    labelPinned = pinned
    setLabelVisible(true)
    positionArtworkLabel(plane)

    if (pinned && autoScroll) {
      autoScroll = false
      const scrollButton = document.getElementById('scroll-toggle')
      scrollButton?.classList.remove('active')
      if (scrollButton) scrollButton.textContent = 'Scroll'
    }
  }

  function hideArtworkLabel(force = false) {
    if (labelPinned && !force) return
    labelPlane = null
    labelPinned = false
    setLabelVisible(false)
  }

  function positionArtworkLabel(plane) {
    if (!plane || !artworkLabel.classList.contains('is-visible')) return
    plane.updateWorldMatrix(true, false)
    const image = plane.userData.image
    const baseSize = plane.userData.baseSize || 1
    // Anchor to the actual rendered bottom edge (includes hover/focus scale)
    // so the label never overlaps the artwork.
    const halfH = (image.scale.y * baseSize) / 2
    const anchor = new THREE.Vector3(0, -halfH, 0).applyMatrix4(plane.matrixWorld)
    anchor.project(camera)

    // Behind camera: hide to avoid jumping across the screen.
    if (anchor.z > 1) {
      artworkLabel.style.opacity = '0'
      return
    }

    // Fade away nicely when the painting drifts out of focus.
    let focusOpacity = 1
    if (viewMode === 'journey') {
      // Only fade pinned labels when they drift out of focus; hovered labels
      // should remain visible while the user is actively pointing at them.
      if (labelPinned) {
        const dx = camera.position.x - plane.position.x
        const dy = camera.position.y - plane.position.y
        const dz = camera.position.z - plane.position.z
        const distance = Math.sqrt(dx * dx + dy * dy + dz * dz)
        const fadeStart = FOCUS_DIST * 0.9
        const fadeEnd = FOCUS_DIST * 1.8
        focusOpacity = distance <= fadeStart ? 1 : distance >= fadeEnd ? 0 : 1 - (distance - fadeStart) / (fadeEnd - fadeStart)
      }
    } else {
      const isSelected = analysisFocusIndex >= 0 && plane.userData.index === analysisFocusIndex
      if (!isSelected && labelPinned) {
        const dx = camera.position.x - plane.position.x
        const dy = camera.position.y - plane.position.y
        const dz = camera.position.z - plane.position.z
        const distance = Math.sqrt(dx * dx + dy * dy + dz * dz)
        const fadeStart = ANALYSIS_FOCUS_DIST * 0.9
        const fadeEnd = ANALYSIS_FOCUS_DIST * 1.9
        focusOpacity = distance <= fadeStart ? 1 : distance >= fadeEnd ? 0 : 1 - (distance - fadeStart) / (fadeEnd - fadeStart)
      }
    }
    if (focusOpacity <= 0.01) {
      // Release once fully out of focus so it doesn't linger invisibly.
      hideArtworkLabel(true)
      return
    }
    artworkLabel.style.opacity = String(focusOpacity)

    const x = (anchor.x * 0.5 + 0.5) * window.innerWidth
    const y = (-anchor.y * 0.5 + 0.5) * window.innerHeight + 22
    // Round to whole pixels to avoid sub-pixel shimmer.
    artworkLabel.style.setProperty('--x', `${Math.round(x)}px`)
    artworkLabel.style.setProperty('--y', `${Math.round(y)}px`)
  }

  // ── Full artwork lightbox (double-click) ─────────────────────────────────
  const lightbox = document.getElementById('artwork-lightbox')
  const lightboxViewport = document.getElementById('artwork-lightbox-viewport')
  const lightboxImage = document.getElementById('artwork-lightbox-image')
  const lightboxTitle = document.getElementById('artwork-lightbox-title')
  const lightboxMeta = document.getElementById('artwork-lightbox-meta')
  const lightboxClose = document.getElementById('artwork-lightbox-close')
  const lightboxState = {
    open: false,
    scale: 1,
    minScale: 1,
    maxScale: 8,
    x: 0,
    y: 0,
    pointers: new Map(),
    pinch: null,
    drag: null,
    lastTapTime: 0,
    lastTapX: 0,
    lastTapY: 0,
  }

  function isLightboxOpen() {
    return lightboxState.open
  }

  function applyLightboxTransform() {
    lightboxImage.style.transform = `translate(${lightboxState.x}px, ${lightboxState.y}px) scale(${lightboxState.scale})`
    const zoomed = lightboxState.scale > 1.01
    lightboxViewport.classList.toggle('is-zoomed', zoomed)
    lightboxViewport.classList.toggle('is-zoomed-max', lightboxState.scale >= lightboxState.maxScale - 0.05)
  }

  function resetLightboxTransform() {
    lightboxState.scale = 1
    lightboxState.x = 0
    lightboxState.y = 0
    lightboxState.pinch = null
    lightboxState.drag = null
    lightboxState.pointers.clear()
    lightboxViewport.classList.remove('is-panning')
    applyLightboxTransform()
  }

  function clampLightboxPan() {
    const rect = lightboxViewport.getBoundingClientRect()
    // Allow panning within the scaled image bounds, but keep at least a sliver visible.
    const baseW = lightboxImage.offsetWidth || rect.width
    const baseH = lightboxImage.offsetHeight || rect.height
    const scaledW = baseW * lightboxState.scale
    const scaledH = baseH * lightboxState.scale
    const maxX = Math.max(0, (scaledW - rect.width) / 2) + rect.width * 0.25
    const maxY = Math.max(0, (scaledH - rect.height) / 2) + rect.height * 0.25
    lightboxState.x = THREE.MathUtils.clamp(lightboxState.x, -maxX, maxX)
    lightboxState.y = THREE.MathUtils.clamp(lightboxState.y, -maxY, maxY)
  }

  function zoomLightboxAt(clientX, clientY, nextScale) {
    const rect = lightboxViewport.getBoundingClientRect()
    const cx = clientX - (rect.left + rect.width / 2)
    const cy = clientY - (rect.top + rect.height / 2)
    const prev = lightboxState.scale
    const scale = THREE.MathUtils.clamp(nextScale, lightboxState.minScale, lightboxState.maxScale)
    if (Math.abs(scale - prev) < 0.001) return
    // Zoom toward the pointer position.
    const ratio = scale / prev
    lightboxState.x = cx - (cx - lightboxState.x) * ratio
    lightboxState.y = cy - (cy - lightboxState.y) * ratio
    lightboxState.scale = scale
    if (scale <= 1.01) {
      lightboxState.x = 0
      lightboxState.y = 0
      lightboxState.scale = 1
    } else {
      clampLightboxPan()
    }
    applyLightboxTransform()
  }

  function openArtworkLightbox(plane) {
    if (!plane?.userData?.item) return
    const item = plane.userData.item
    const col = COLLECTIONS[item.collectionKey] || collection
    const info = getArtworkInfo(item, item.collectionKey || col?.key, col)
    const year = formatYear(info.year ?? item.Year ?? item.year ?? item.Year_Month)
    const filename = item.Filename ?? item.filename ?? ''
    const url = item.url || `${col.imagePath}${filename}`

    lightboxTitle.textContent = info.title || item.Title || item.title || 'Untitled'
    const metaParts = [col?.name || info.artist, year].filter(Boolean)
    lightboxMeta.textContent = metaParts.join(' · ')

    resetLightboxTransform()
    lightboxImage.classList.remove('is-loaded')
    lightboxImage.alt = lightboxTitle.textContent

    // Only swap the src when it actually changes so reopening the same work is instant.
    if (lightboxImage.dataset.src !== url) {
      lightboxImage.dataset.src = url
      lightboxImage.removeAttribute('src')
      lightboxImage.src = url
    } else if (lightboxImage.complete && lightboxImage.naturalWidth > 0) {
      lightboxImage.classList.add('is-loaded')
    }

    lightbox.hidden = false
    lightbox.setAttribute('aria-hidden', 'false')
    // Force a layout so the transition runs when opening.
    lightbox.getBoundingClientRect()
    lightbox.classList.add('is-open')
    lightboxState.open = true
    hoveredPlane = null
    renderer.domElement.style.cursor = ''
    clearPendingTap()
    hideArtworkLabel(true)

    // Pause auto-scroll while inspecting a work.
    if (autoScroll) {
      autoScroll = false
      scrollToggleBtn?.classList.remove('active')
      if (scrollToggleBtn) scrollToggleBtn.textContent = 'Scroll'
    }
  }

  function closeArtworkLightbox() {
    if (!lightboxState.open) return
    lightboxState.open = false
    lightbox.classList.remove('is-open')
    lightbox.setAttribute('aria-hidden', 'true')
    lightboxState.pointers.clear()
    lightboxState.pinch = null
    lightboxState.drag = null
    lightboxViewport.classList.remove('is-panning')
    setTimeout(() => {
      if (!lightboxState.open) {
        lightbox.hidden = true
        // Release the decoded bitmap cost when closed.
        lightboxImage.removeAttribute('src')
        lightboxImage.dataset.src = ''
        lightboxImage.classList.remove('is-loaded')
        resetLightboxTransform()
      }
    }, 230)
  }

  lightboxImage.addEventListener('load', () => {
    lightboxImage.classList.add('is-loaded')
  })
  lightboxImage.addEventListener('error', () => {
    lightboxImage.classList.add('is-loaded')
  })

  lightboxClose.addEventListener('click', closeArtworkLightbox)
  lightbox.addEventListener('click', event => {
    if (event.target.closest('[data-lightbox-close]')) closeArtworkLightbox()
  })
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && lightboxState.open) closeArtworkLightbox()
  })

  // Wheel zoom (desktop). Keep it on the viewport so the page doesn't scroll.
  lightboxViewport.addEventListener('wheel', event => {
    if (!lightboxState.open) return
    event.preventDefault()
    const factor = Math.exp(-event.deltaY * 0.0018)
    zoomLightboxAt(event.clientX, event.clientY, lightboxState.scale * factor)
  }, { passive: false })

  // Double-click toggles zoom.
  lightboxViewport.addEventListener('dblclick', event => {
    if (!lightboxState.open) return
    event.preventDefault()
    if (lightboxState.scale > 1.01) {
      resetLightboxTransform()
    } else {
      zoomLightboxAt(event.clientX, event.clientY, 2.5)
    }
  })

  // Pointer drag to pan when zoomed; pinch to zoom on touch.
  lightboxViewport.addEventListener('pointerdown', event => {
    if (!lightboxState.open) return
    if (event.button !== 0 && event.pointerType === 'mouse') return
    lightboxViewport.setPointerCapture?.(event.pointerId)
    lightboxState.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })

    if (lightboxState.pointers.size === 2) {
      const pts = [...lightboxState.pointers.values()]
      lightboxState.pinch = {
        distance: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
        scale: lightboxState.scale,
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
      }
      lightboxState.drag = null
      return
    }

    if (lightboxState.scale > 1.01) {
      lightboxState.drag = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        panX: lightboxState.x,
        panY: lightboxState.y,
        moved: false,
      }
      lightboxViewport.classList.add('is-panning')
    } else {
      // Track movement so we don't treat a pan/scroll gesture as a double-tap.
      lightboxState.drag = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        panX: lightboxState.x,
        panY: lightboxState.y,
        moved: false,
      }
    }
  })

  lightboxViewport.addEventListener('pointermove', event => {
    if (!lightboxState.open || !lightboxState.pointers.has(event.pointerId)) return
    lightboxState.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })

    if (lightboxState.pointers.size === 2 && lightboxState.pinch) {
      const pts = [...lightboxState.pointers.values()]
      const distance = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
      const midX = (pts[0].x + pts[1].x) / 2
      const midY = (pts[0].y + pts[1].y) / 2
      if (lightboxState.pinch.distance > 0) {
        const next = lightboxState.pinch.scale * (distance / lightboxState.pinch.distance)
        zoomLightboxAt(midX, midY, next)
        // Apply midpoint translation delta after zoom.
        const dx = midX - lightboxState.pinch.midX
        const dy = midY - lightboxState.pinch.midY
        if (lightboxState.scale > 1.01) {
          lightboxState.x += dx
          lightboxState.y += dy
          clampLightboxPan()
          applyLightboxTransform()
        }
        lightboxState.pinch.midX = midX
        lightboxState.pinch.midY = midY
        lightboxState.pinch.scale = lightboxState.scale
        lightboxState.pinch.distance = distance
      }
      return
    }

    if (lightboxState.drag && lightboxState.drag.id === event.pointerId) {
      const dx = event.clientX - lightboxState.drag.x
      const dy = event.clientY - lightboxState.drag.y
      if (Math.hypot(dx, dy) > 6) lightboxState.drag.moved = true
      if (lightboxState.scale > 1.01) {
        lightboxState.x = lightboxState.drag.panX + dx
        lightboxState.y = lightboxState.drag.panY + dy
        clampLightboxPan()
        applyLightboxTransform()
      }
    }
  })

  function endLightboxPointer(event) {
    const drag = lightboxState.drag
    const wasDragMoved = Boolean(drag && drag.id === event.pointerId && drag.moved)
    lightboxState.pointers.delete(event.pointerId)
    if (drag && drag.id === event.pointerId) {
      lightboxState.drag = null
      lightboxViewport.classList.remove('is-panning')
    }
    if (lightboxState.pointers.size < 2) {
      lightboxState.pinch = null
      // If one pointer remains while zoomed, allow dragging with it.
      if (lightboxState.pointers.size === 1 && lightboxState.scale > 1.01) {
        const [id, pt] = [...lightboxState.pointers.entries()][0]
        lightboxState.drag = { id, x: pt.x, y: pt.y, panX: lightboxState.x, panY: lightboxState.y, moved: false }
        lightboxViewport.classList.add('is-panning')
      }
    }

    // Double-tap to zoom on touch.
    if (event.type === 'pointerup' && event.pointerType !== 'mouse' && lightboxState.pointers.size === 0) {
      const now = performance.now()
      const dx = event.clientX - lightboxState.lastTapX
      const dy = event.clientY - lightboxState.lastTapY
      const dt = now - lightboxState.lastTapTime
      if (!wasDragMoved && dt < 320 && Math.hypot(dx, dy) < 18) {
        if (lightboxState.scale > 1.01) resetLightboxTransform()
        else zoomLightboxAt(event.clientX, event.clientY, 2.5)
        lightboxState.lastTapTime = 0
      } else {
        lightboxState.lastTapTime = now
        lightboxState.lastTapX = event.clientX
        lightboxState.lastTapY = event.clientY
      }
    }
  }
  lightboxViewport.addEventListener('pointerup', endLightboxPointer)
  lightboxViewport.addEventListener('pointercancel', endLightboxPointer)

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
    onArtworkClick(item, x, y) {
      // During intro, show a pinned label anchored to the selected painting.
      const col = COLLECTIONS[item.collectionKey]
      const info = getArtworkInfo(item, item.collectionKey || col?.key, col)
      const year = formatYear(info.year ?? item.Year ?? item.year ?? item.Year_Month)
      artworkLabelTitle.textContent = info.title || item.Title || item.title || ''
      artworkLabelYear.textContent = year
      labelPlane = null
      labelPinned = true
      // Seed position; onArtworkAnchor will keep it anchored to the painting.
      if (Number.isFinite(x) && Number.isFinite(y)) {
        artworkLabel.style.setProperty('--x', `${Math.round(x)}px`)
        artworkLabel.style.setProperty('--y', `${Math.round(y + 22)}px`)
      }
      setLabelVisible(true)
    },
    onArtworkAnchor(anchor) {
      if (!anchor) {
        // Intro cleared selection (or tile left view) — hide the pinned intro label.
        if (labelPinned && !labelPlane) hideArtworkLabel(true)
        return
      }
      if (!labelPinned || labelPlane) return
      artworkLabel.style.setProperty('--x', `${Math.round(anchor.x)}px`)
      artworkLabel.style.setProperty('--y', `${Math.round(anchor.y)}px`)
      artworkLabel.style.opacity = '1'
    },
  })
  await intro.start()
  selectedIntroCollection = intro.getSelectedCollection?.() || selectedIntroCollection
  hideArtworkLabel(true)

  document.body.classList.remove('intro-active')
  document.body.classList.add('journey-active')

  const projectionCache = new Map()
  const planes = []
  const camProxy = { t: 0 }
  const setCamT = gsap.quickTo(camProxy, 't', { duration: 1, ease: 'power3.out' })
  const camPos = { x: 0, y: 0, z: 0 }
  const scrollToggleBtn = document.getElementById('scroll-toggle')
  const periodButtons = document.getElementById('period-buttons')
  const journeyStory = document.getElementById('journey-story')
  const journeyStoryArtists = journeyStory
    ? [...journeyStory.querySelectorAll('.journey-story-artist')]
    : []
  const storyTextAnimation = new TextAnimation()
  // Keep gestures that land on the narrative (its reduced-motion fallback is
  // scrollable) from also driving the journey camera.
  if (journeyStory) {
    for (const type of ['wheel', 'touchstart', 'touchmove']) {
      journeyStory.addEventListener(type, event => event.stopPropagation(), { passive: true })
    }
  }
  // The period buttons sit in the opposite bottom corner. Publish their
  // measured width so the story (left-bottom on mobile) can stop short of
  // them even when the longest year label makes the button stack wider.
  let periodButtonsWidthValue = null
  function syncPeriodButtonsWidth() {
    if (!periodButtons) return
    const width = periodButtons.getBoundingClientRect().width
    const value = width > 0 ? `${Math.ceil(width)}px` : '0px'
    if (value === periodButtonsWidthValue) return
    periodButtonsWidthValue = value
    document.documentElement.style.setProperty('--period-buttons-width', value)
  }

  // Defer observer-driven writes to the next frame: setting the width var
  // resizes the journey story, and resizing an observed element from inside
  // ResizeObserver delivery leaves its notification undelivered, which
  // Chrome reports as "ResizeObserver loop completed with undelivered
  // notifications". Direct calls (initial + renderPeriodButtons) stay
  // synchronous so SplitText always measures against the live width.
  let periodButtonsSyncFrame = 0
  if (periodButtons && typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => {
      if (periodButtonsSyncFrame) return
      periodButtonsSyncFrame = requestAnimationFrame(() => {
        periodButtonsSyncFrame = 0
        syncPeriodButtonsWidth()
      })
    }).observe(periodButtons)
  }
  syncPeriodButtonsWidth()
  let storyCollectionKey = null
  let storyActiveChapter = -1
  let storyTargetChapter = -1
  let storyPage = 0
  let storyTimeline = null
  let storyReady = false
  let storyWidth = 0
  const analysisToolbar = document.getElementById('analysis-toolbar')
  const analysisAxesToggle = document.getElementById('analysis-show-axes')
  const analysisResetButton = document.getElementById('analysis-reset-view')
  const analysisAxisLabels = document.getElementById('analysis-axis-labels')
  const analysisAxisX = document.getElementById('analysis-axis-x')
  const analysisAxisY = document.getElementById('analysis-axis-y')
  const analysisAxisZ = document.getElementById('analysis-axis-z')
  const axisPicker = document.getElementById('axis-picker')
  const axisXSelect = document.getElementById('axis-x')
  const axisYSelect = document.getElementById('axis-y')
  const axisZSelect = document.getElementById('axis-z')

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
  let axesEnabled = true
  let hoveredPlane = null
  let lastMouse = null
  let targetT = 0
  let journeyRound = 0
  let analysisZoom = 18
  let viewYaw = 0
  let viewPitch = 0
  let analysisFocusIndex = -1
  let analysisCamTween = null
  const analysisTarget = new THREE.Vector3(0, 0, 0)
  let textureTick = 0
  let displayMode = 'images'
  let featurePanelOpen = false
  let settling = false
  let pendingBuild = null

  // The story shows one chapter at a time. When the journey crosses into a new
  // period, the current chapter's lines animate out and the next chapter's
  // masked lines rise into place with a stagger.
  function activeStoryArtist() {
    return journeyStoryArtists.find(section => section.dataset.collection === collectionKey) || null
  }

  function storyChaptersFor(artist) {
    return artist ? [...artist.querySelectorAll('.journey-chapter')] : []
  }

  // The chapter heading stays put while its paragraph pages through line
  // chunks. The page is chosen from the scroll fraction inside the period.
  function storyPageForProgress(pageCount, { hysteresis = false } = {}) {
    if (pageCount <= 1) return 0
    const progress = ((targetT % 1) + 1) % 1
    const raw = progress * pageCount
    let page = Math.floor(raw)

    if (hysteresis) {
      if (page > storyPage && raw - storyPage < 1.05) page = storyPage
      else if (page < storyPage && storyPage - raw < 0.05) page = storyPage
    }

    return Math.max(0, Math.min(pageCount - 1, page))
  }

  function playStoryChapter(index, { direction = 1 } = {}) {
    const artist = activeStoryArtist()
    const chapters = storyChaptersFor(artist)
    const next = chapters[index]
    if (!next) return
    if (index === storyTargetChapter && index === storyActiveChapter) return

    storyTargetChapter = index
    const previous = artist.querySelector('.journey-chapter.is-active')

    if (storyTimeline) {
      storyTimeline.kill()
      storyTimeline = null
    }

    const reveal = () => {
      chapters.forEach((chapter, chapterIndex) => {
        chapter.classList.toggle('is-active', chapterIndex === index)
      })
      storyActiveChapter = index

      const pageCount = storyTextAnimation.pageCount(next)
      storyPage = storyPageForProgress(pageCount)
      storyTextAnimation.reset(next, direction)
      storyTextAnimation.animateIn(next, { page: storyPage, direction })
    }

    if (!previous || previous === next || !storyReady) {
      reveal()
      return
    }

    storyTimeline = storyTextAnimation.animateOut(previous, { direction })
    storyTimeline.eventCallback('onComplete', () => {
      storyTimeline = null
      reveal()
    })
  }

  function setStoryCollection(key, { chapter = 0 } = {}) {
    if (!journeyStory) return
    storyCollectionKey = key

    let activeArtist = null
    for (const section of journeyStoryArtists) {
      const active = section.dataset.collection === key
      section.classList.toggle('is-active', active)
      if (active) activeArtist = section
    }
    if (!activeArtist) return

    if (storyTimeline) {
      storyTimeline.kill()
      storyTimeline = null
    }
    storyTextAnimation.destroy()
    storyActiveChapter = -1
    storyTargetChapter = -1
    storyPage = 0
    storyReady = false

    // Wait for the artist section to be laid out and the webfont to load before
    // SplitText measures the paragraphs, otherwise the line breaks are wrong.
    requestAnimationFrame(() => {
      const start = () => {
        if (storyCollectionKey !== key) return
        storyTextAnimation.init(activeArtist)
        storyReady = true
        storyWidth = journeyStory.getBoundingClientRect().width
        playStoryChapter(chapter, { direction: 1 })
      }

      if (document.fonts?.status === 'loaded') start()
      else if (document.fonts?.ready) document.fonts.ready.then(start).catch(start)
      else start()
    })
  }

  function updateJourneyStory() {
    if (!storyReady) return
    if (currentPathIndex !== storyTargetChapter) {
      const direction = currentPathIndex > storyActiveChapter ? 1 : -1
      playStoryChapter(currentPathIndex, { direction })
      return
    }

    // Wait until the chapter transition has revealed the new heading.
    if (storyActiveChapter !== currentPathIndex) return

    const artist = activeStoryArtist()
    const chapter = artist?.querySelector('.journey-chapter.is-active')
    if (!chapter) return

    const pageCount = storyTextAnimation.pageCount(chapter)
    if (pageCount <= 1) return

    const page = storyPageForProgress(pageCount, { hysteresis: true })
    if (page === storyPage) return

    const direction = page > storyPage ? 1 : -1
    storyPage = page
    storyTextAnimation.setPage(chapter, page, { direction })
  }

  // Line breaks depend on the story width, so rebuild the split text after a
  // width change: a phone rotation, or a wider period-button stack on mobile.
  let storyResizeTimer = 0
  let storyViewportWidth = window.innerWidth

  function rebuildStoryForWidth() {
    window.clearTimeout(storyResizeTimer)
    storyResizeTimer = window.setTimeout(() => {
      setStoryCollection(collectionKey, { chapter: currentPathIndex })
    }, 160)
  }

  window.addEventListener('resize', () => {
    if (!storyReady || window.innerWidth === storyViewportWidth) return
    storyViewportWidth = window.innerWidth
    rebuildStoryForWidth()
  })

  if (journeyStory && typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(entries => {
      const width = entries[0].contentRect.width
      if (!storyReady) {
        storyWidth = width
        return
      }
      if (Math.abs(width - storyWidth) < 0.5) return
      storyWidth = width
      rebuildStoryForWidth()
    }).observe(journeyStory)
  }

  const yearExtent = {}
  for (const [key, items] of Object.entries(collectionRows)) {
    const values = items.map(item => getTimeValue(item, key)).filter(Number.isFinite)
    yearExtent[key] = {
      min: values.length ? Math.min(...values) : 0,
      max: values.length ? Math.max(...values) : 1,
    }
  }

  const featureSelection = {}
  const axisSelection = {}
  for (const [key, config] of Object.entries(COLLECTIONS)) {
    const available = new Set(config.numericFields.map(option => option.field))
    const preferred = config.defaultFeatureFields.filter(field => available.has(field))
    featureSelection[key] = preferred.length >= 2
      ? preferred
      : config.featureFields.slice(0, 12)
    const fields = config.numericFields.map(option => option.field)
    const x = available.has(config.defaultAxis.x) ? config.defaultAxis.x : fields[0]
    const y = available.has(config.defaultAxis.y) && config.defaultAxis.y !== x
      ? config.defaultAxis.y
      : fields.find(field => field !== x) ?? x
    const z = available.has(config.defaultAxis.z) && config.defaultAxis.z !== x && config.defaultAxis.z !== y
      ? config.defaultAxis.z
      : fields.find(field => field !== x && field !== y) ?? x
    axisSelection[key] = { x, y, z }
  }

  const displayPicker = document.getElementById('display-picker')
  const featureToggleBtn = document.getElementById('feature-toggle')
  const featurePanel = document.getElementById('feature-panel')
  const featureBackdrop = document.getElementById('feature-backdrop')
  const featureGrabber = featurePanel?.querySelector('.feature-panel-grabber')
  const featureHead = featurePanel?.querySelector('.feature-panel-head')
  const featureList = document.getElementById('feature-list')
  const featureChips = document.getElementById('feature-chips')
  const featureCount = document.getElementById('feature-count')
  const featureSelectedCount = document.getElementById('feature-selected-count')
  const featureHint = document.getElementById('feature-hint')
  const featureApplyBtn = document.getElementById('feature-apply')
  const featureDrawerQuery = window.matchMedia('(max-width: 700px), (pointer: coarse)')
  let featureHideTimer = 0

  // The mobile toolbar wraps to two rows; let the bottom-right note and reset
  // sit above its measured height instead of a hard-coded guess.
  let analysisToolbarHeightValue = null
  function syncAnalysisToolbarInset() {
    if (!analysisToolbar || analysisToolbar.hidden) {
      if (analysisToolbarHeightValue !== null) {
        analysisToolbarHeightValue = null
        document.documentElement.style.removeProperty('--analysis-toolbar-height')
      }
      return
    }
    const height = Math.ceil(analysisToolbar.getBoundingClientRect().height)
    if (height > 0) {
      const value = `${height}px`
      if (value === analysisToolbarHeightValue) return
      analysisToolbarHeightValue = value
      document.documentElement.style.setProperty('--analysis-toolbar-height', value)
    }
  }

  // Same deferral as the period-buttons observer: writing the inset var from
  // inside ResizeObserver delivery can leave other notifications undelivered
  // and surface the ResizeObserver loop error.
  let analysisToolbarSyncFrame = 0
  if (typeof ResizeObserver !== 'undefined' && analysisToolbar) {
    new ResizeObserver(() => {
      if (analysisToolbarSyncFrame) return
      analysisToolbarSyncFrame = requestAnimationFrame(() => {
        analysisToolbarSyncFrame = 0
        syncAnalysisToolbarInset()
      })
    }).observe(analysisToolbar)
  }
  window.addEventListener('resize', syncAnalysisToolbarInset)

  function currentAxisSelection() {
    return axisSelection[collectionKey]
  }

  function axisLabelFor(field) {
    return collection.numericFields.find(option => option.field === field)?.label || field
  }

  function currentFeatures() {
    const available = new Set(collection.numericFields.map(option => option.field))
    return featureSelection[collectionKey].filter(field => available.has(field))
  }

  function featureSignature(features = currentFeatures()) {
    return [...features].sort().join('|')
  }

  function updateAxisOptions() {
    const fields = collection.numericFields
    if (fields.length === 0) return
    const selection = currentAxisSelection()
    if (!fields.some(option => option.field === selection.x)) selection.x = fields[0].field
    if (!fields.some(option => option.field === selection.y) || selection.y === selection.x) {
      selection.y = fields.find(option => option.field !== selection.x)?.field ?? selection.x
    }
    if (
      !fields.some(option => option.field === selection.z) ||
      selection.z === selection.x ||
      selection.z === selection.y
    ) {
      selection.z = fields.find(option =>
        option.field !== selection.x && option.field !== selection.y
      )?.field ?? selection.x
    }

    const groups = new Map()
    for (const option of fields) {
      if (!groups.has(option.group)) groups.set(option.group, [])
      groups.get(option.group).push(option)
    }

    const buildOptions = () => [...groups.entries()].map(([group, options]) => {
      const optgroup = document.createElement('optgroup')
      optgroup.label = groupLabelFor(group)
      for (const option of options) {
        const item = document.createElement('option')
        item.value = option.field
        item.textContent = option.label
        optgroup.appendChild(item)
      }
      return optgroup
    })

    for (const [select, axis] of [[axisXSelect, 'x'], [axisYSelect, 'y'], [axisZSelect, 'z']]) {
      select.replaceChildren(...buildOptions())
      select.value = selection[axis]
    }
  }

  function applyScatterAxis(axis, value) {
    const selection = currentAxisSelection()
    // Keep the three axes distinct: choosing a feature already used on another
    // axis swaps the two so no dimension is duplicated.
    const owner = ['x', 'y', 'z'].find(other => other !== axis && selection[other] === value)
    if (owner) selection[owner] = selection[axis]
    selection[axis] = value
    axisXSelect.value = selection.x
    axisYSelect.value = selection.y
    axisZSelect.value = selection.z
    if (settling) {
      pendingBuild = 'scatter'
      return
    }
    if (viewMode === 'scatter') selectViewMode('scatter')
  }

  function updateFeatureSummary() {
    const selected = featureSelection[collectionKey]
    const canProject = selected.length >= 2
    if (featureCount) featureCount.textContent = String(selected.length)
    if (featureSelectedCount) {
      featureSelectedCount.textContent = `${selected.length} of ${collection.numericFields.length} columns`
    }
    if (featureHint) {
      featureHint.textContent = canProject
        ? 'Selected columns feed PCA, t-SNE, and UMAP. Axis pickers use every numeric column.'
        : 'Select at least two features to run a projection.'
      featureHint.classList.toggle('is-error', !canProject)
    }
    if (featureApplyBtn) {
      featureApplyBtn.disabled = !canProject || viewMode === 'scatter'
    }
  }

  function renderFeaturePanel() {
    const selected = new Set(featureSelection[collectionKey])
    if (featureChips) {
      featureChips.replaceChildren(...FEATURE_GROUPS.map(group => {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'feature-chip'
        button.textContent = group.label
        button.addEventListener('click', () => {
          const matches = collection.numericFields
            .filter(option => group.matches(option.field))
            .map(option => option.field)
          featureSelection[collectionKey] = matches
          renderFeaturePanel()
        })
        return button
      }))
    }

    if (featureList) {
      const groups = new Map()
      for (const option of collection.numericFields) {
        if (!groups.has(option.group)) groups.set(option.group, [])
        groups.get(option.group).push(option)
      }
      const sections = []
      for (const [group, options] of groups) {
        const section = document.createElement('div')
        section.className = 'feature-group'
        const heading = document.createElement('p')
        heading.className = 'feature-group-label'
        heading.textContent = groupLabelFor(group)
        section.appendChild(heading)
        for (const option of options) {
          const label = document.createElement('label')
          label.className = 'feature-item'
          const input = document.createElement('input')
          input.type = 'checkbox'
          input.checked = selected.has(option.field)
          input.addEventListener('change', () => {
            const list = featureSelection[collectionKey]
            if (input.checked) {
              if (!list.includes(option.field)) featureSelection[collectionKey] = [...list, option.field]
            } else {
              featureSelection[collectionKey] = list.filter(field => field !== option.field)
            }
            updateFeatureSummary()
          })
          const text = document.createElement('span')
          text.textContent = option.label
          text.title = option.field
          label.append(input, text)
          section.appendChild(label)
        }
        sections.push(section)
      }
      featureList.replaceChildren(...sections)
    }
    updateFeatureSummary()
  }

  function setFeaturePanelOpen(open) {
    featurePanelOpen = open
    window.clearTimeout(featureHideTimer)

    if (open) {
      if (featurePanel) featurePanel.hidden = false
      if (featureBackdrop) featureBackdrop.hidden = false
      // Force the closed state to settle so the drawer slides in next frame.
      void featurePanel?.offsetWidth
      featurePanel?.classList.add('is-open')
      featureBackdrop?.classList.add('is-open')
    } else {
      featurePanel?.classList.remove('is-open')
      featureBackdrop?.classList.remove('is-open')
      const hide = () => {
        if (featurePanelOpen) return
        if (featurePanel) featurePanel.hidden = true
        if (featureBackdrop) featureBackdrop.hidden = true
      }
      if (featureDrawerQuery.matches) {
        featureHideTimer = window.setTimeout(hide, 360)
      } else {
        hide()
      }
    }

    if (featureToggleBtn) {
      featureToggleBtn.setAttribute('aria-expanded', String(open))
      featureToggleBtn.classList.toggle('is-active', open)
    }
  }

  // Drag the mobile bottom sheet by its grabber. The sheet follows the finger,
  // the scrim fades with it, and a short flick or a long pull dismisses it —
  // otherwise it springs back into place.
  let featureDrag = null

  function featurePanelDragOffset(event) {
    const raw = event.clientY - featureDrag.startY
    // Let the sheet lift slightly when pulled upward, but resist beyond that.
    return raw > 0 ? raw : Math.max(raw * 0.12, -18)
  }

  function startFeatureDrag(event) {
    if (!featureDrawerQuery.matches || !featurePanelOpen || !featurePanel) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    featureDrag = {
      pointerId: event.pointerId,
      startY: event.clientY,
      lastY: event.clientY,
      lastTime: performance.now(),
      velocity: 0,
      offset: 0,
      height: featurePanel.offsetHeight || 1,
    }
    featurePanel.classList.add('is-dragging')
    featureBackdrop?.classList.add('is-dragging')
    try {
      featureGrabber?.setPointerCapture(event.pointerId)
    } catch {
      // Pointer capture is a nicety; the window listeners still cover us.
    }
    event.preventDefault()
  }

  function moveFeatureDrag(event) {
    if (!featureDrag || event.pointerId !== featureDrag.pointerId) return
    const now = performance.now()
    const elapsed = Math.max(now - featureDrag.lastTime, 1)
    const delta = event.clientY - featureDrag.lastY
    featureDrag.velocity = delta / elapsed
    featureDrag.lastY = event.clientY
    featureDrag.lastTime = now
    featureDrag.offset = featurePanelDragOffset(event)
    featurePanel.style.transform = `translateY(${featureDrag.offset}px)`
    if (featureBackdrop) {
      const fade = Math.max(0, 1 - Math.max(featureDrag.offset, 0) / featureDrag.height)
      featureBackdrop.style.opacity = String(fade)
    }
    event.preventDefault()
  }

  function endFeatureDrag(event) {
    if (!featureDrag || event.pointerId !== featureDrag.pointerId) return
    const { offset, height, velocity } = featureDrag
    featureDrag = null
    featurePanel.classList.remove('is-dragging')
    featureBackdrop?.classList.remove('is-dragging')
    if (featureBackdrop) featureBackdrop.style.opacity = ''
    try {
      featureGrabber?.releasePointerCapture(event.pointerId)
    } catch {
      // Already released.
    }
    // A deliberate pull or a quick downward flick sends the drawer away.
    const shouldClose = offset > Math.min(140, height * 0.24) || velocity > 0.55
    featurePanel.style.transform = ''
    if (shouldClose) setFeaturePanelOpen(false)
  }

  featureGrabber?.addEventListener('pointerdown', startFeatureDrag)
  featureHead?.addEventListener('pointerdown', event => {
    if (event.target.closest('button, input, select, a')) return
    startFeatureDrag(event)
  })
  window.addEventListener('pointermove', moveFeatureDrag)
  window.addEventListener('pointerup', endFeatureDrag)
  window.addEventListener('pointercancel', endFeatureDrag)

  function applyDisplayVisibility(plane, focused = false) {
    // In Spheres mode the artwork is revealed on the focused (clicked /
    // enlarged) marker only; every other marker stays a lit sphere.
    const showImages = displayMode === 'images' || (displayMode === 'circles' && focused)
    if (plane.userData.image) plane.userData.image.visible = showImages
    if (plane.userData.border) plane.userData.border.visible = showImages
    if (plane.userData.sphere) plane.userData.sphere.visible = !showImages
    if (plane.userData.haze) plane.userData.haze.visible = !showImages
  }

  function isPlaneFocused(plane) {
    return analysisFocusIndex >= 0 && plane.userData.index === analysisFocusIndex
  }

  function setDisplayMode(mode) {
    if (mode !== 'images' && mode !== 'circles') return
    displayMode = mode
    for (const plane of planes) applyDisplayVisibility(plane, isPlaneFocused(plane))
    displayPicker?.querySelectorAll('.display-btn').forEach(button => {
      const active = button.dataset.displayMode === mode
      button.classList.toggle('active', active)
      button.setAttribute('aria-pressed', String(active))
    })
  }

  function yearTFor(item) {
    const extent = yearExtent[collectionKey]
    const value = getTimeValue(item, collectionKey)
    if (!Number.isFinite(value)) return 0.5
    return THREE.MathUtils.clamp((value - extent.min) / (extent.max - extent.min || 1), 0, 1)
  }

  function applyTextureToPlane(plane, texture) {
    const size = plane.userData.baseSize
    const image = plane.userData.image
    const border = plane.userData.border
    const material = plane.userData.material
    const borderSize = size * 1.1
    const img = texture.image
    const wasPlaceholder = !plane.userData.hasTexture

    if (img?.width && img?.height) {
      const aspect = img.width / img.height
      let width = size
      let height = size
      if (aspect >= 1) height = size / aspect
      else width = size * aspect
      const frame = size * 0.06
      const targetImageScale = { x: width / size, y: height / size }
      const targetBorderScale = {
        x: (width + frame) / borderSize,
        y: (height + frame) / borderSize,
      }

      gsap.killTweensOf(image.scale)
      gsap.killTweensOf(border.scale)
      if (wasPlaceholder) {
        // Grow the card to the artwork's aspect instead of snapping the frame.
        gsap.to(image.scale, { ...targetImageScale, duration: 0.5, ease: 'power2.out' })
        gsap.to(border.scale, { ...targetBorderScale, duration: 0.5, ease: 'power2.out' })
      } else {
        image.scale.set(targetImageScale.x, targetImageScale.y, 1)
        border.scale.set(targetBorderScale.x, targetBorderScale.y, 1)
      }
    }

    material.map = texture
    material.color.set(0xffffff)
    material.needsUpdate = true
    plane.userData.hasTexture = true
    plane.userData.textureFailed = false
    plane.userData.evictedTexture = null

    // Let the artwork develop over its empty card instead of snapping in while
    // the projection is moving.
    if (wasPlaceholder && material.opacity > 0.75) {
      gsap.killTweensOf(material)
      material.opacity = 0.35
      gsap.to(material, { opacity: 1, duration: 0.45, ease: 'power2.out' })
    }
  }

  function planeTextureRange() {
    // In the analysis views the camera orbits the cloud, so a tight distance
    // gate would leave works in the middle of the screen untextured.
    return viewMode === 'journey'
      ? 20
      : Math.max(analysisZoom * 2.4, 26)
  }

  function isPlaneInTextureView(plane) {
    const image = plane.userData.image
    image.updateWorldMatrix(true, false)
    return textureFrustum.intersectsObject(image)
  }

  // Textures are requested lazily as planes come near the camera. Building a
  // projection can create 700+ planes; loading them all at once exhausts the
  // mobile texture budget and blanks the view.
  function requestPlaneTexture(plane) {
    if (plane.userData.disposed) return
    if (plane.userData.hasTexture || plane.userData.textureRequested || plane.userData.textureFailed) return

    plane.userData.textureRequested = true
    const entry = textureStore.request(plane.userData.url, {
      priority: plane.position.distanceTo(camera.position),
      onLoad: texture => {
        if (plane.userData.disposed) return
        applyTextureToPlane(plane, texture)
      },
    })
    plane.userData.textureEntry = entry

    if (entry.state === 'loaded' && entry.texture) {
      applyTextureToPlane(plane, entry.texture)
    }

    entry.promise.catch(() => {
      if (plane.userData.disposed) return
      plane.userData.textureRequested = false
      plane.userData.textureFailed = true
    })
  }

  function maybeRequestPlaneTexture(plane) {
    if (plane.userData.hasTexture || plane.userData.textureRequested || plane.userData.textureFailed) return
    const range = planeTextureRange()
    if (plane.position.distanceToSquared(camera.position) <= range * range
      && isPlaneInTextureView(plane)) {
      requestPlaneTexture(plane)
    }
  }

  function maintainPlaneTexture(plane) {
    if (plane.userData.disposed) return
    if (!plane.userData.hasTexture) {
      maybeRequestPlaneTexture(plane)
      return
    }

    const material = plane.userData.material
    const live = textureStore.get(plane.userData.url)
    if (live && live.state === 'loaded' && live.texture === material.map) {
      plane.userData.evictedTexture = null
      return
    }

    const map = material.map
    if (map && isPlaneInTextureView(plane)) {
      if (plane.userData.evictedTexture !== map) {
        map.needsUpdate = true
        plane.userData.evictedTexture = map
      }
      return
    }

    // Keep evicted textures alive while their artwork is visible. Releasing
    // them offscreen avoids placeholder flashes without growing the cache.
    plane.userData.hasTexture = false
    plane.userData.textureRequested = false
    plane.userData.evictedTexture = null
    material.map = null
    material.color.set(plane.userData.tint)
    material.needsUpdate = true
    maybeRequestPlaneTexture(plane)
  }

  function createScaleAnimator(object) {
    const proxy = { value: 1 }
    const animateTo = gsap.quickTo(proxy, 'value', {
      duration: 0.4,
      ease: 'power3.out',
      onUpdate: () => object.scale.setScalar(proxy.value),
    })
    let target = proxy.value
    const setter = value => {
      if (Math.abs(value - target) < 0.001) return
      target = value
      animateTo(value)
    }
    setter.kill = () => {
      gsap.killTweensOf(proxy)
      target = proxy.value
    }
    setter.proxy = proxy
    return setter
  }

  function planeMaterials(plane) {
    return [
      plane.userData.image?.material,
      plane.userData.border?.material,
      plane.userData.sphere?.material,
      plane.userData.haze?.material,
    ].filter(Boolean)
  }

  function disposeObject(object) {
    object.userData.disposed = true
    object.traverse(child => {
      if (!child.material) return
      if (child.isMesh && !child.userData.sharedGeometry) child.geometry?.dispose()
      if (Array.isArray(child.material)) child.material.forEach(m => m.dispose())
      else child.material.dispose()
    })
  }

  function clearPlanes() {
    for (const plane of planes) {
      gsap.killTweensOf(plane.position)
      gsap.killTweensOf(plane.scale)
      gsap.killTweensOf(plane.rotation)
      for (const material of planeMaterials(plane)) gsap.killTweensOf(material)
      scene.remove(plane)
      disposeObject(plane)
    }
    planes.length = 0
  }

  function setPlaneFocusStyle(plane, focused) {
    const focusTargets = [
      plane.userData.material,
      plane.userData.border?.material,
      plane.userData.sphere?.material,
    ].filter(Boolean)
    for (const material of focusTargets) {
      material.depthTest = !focused
      material.depthWrite = !focused
    }
    plane.renderOrder = focused ? 10 : 0
    if (plane.userData.image) plane.userData.image.renderOrder = focused ? 11 : 1
    if (plane.userData.border) plane.userData.border.renderOrder = focused ? 10 : 0
    if (plane.userData.sphere) plane.userData.sphere.renderOrder = focused ? 11 : 2
    applyDisplayVisibility(plane, focused)
  }

  function makePlane(item, size) {
    const filename = item.Filename ?? item.filename
    const url = `${collection.imagePath}${filename}`
    // A near-paper placeholder keeps the empty cloud calm; saturated tint blocks
    // read as coloured blotches while textures stream in.
    const tint = `#${new THREE.Color(tintForItem(collectionKey, item)).lerp(PAPER_COLOR, 0.82).getHexString()}`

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
      color: tint,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 1,
    })
    const image = new THREE.Mesh(new THREE.PlaneGeometry(size, size), material)
    image.position.z = 0.001
    image.renderOrder = 1

    // Spheres mode mirrors the reference plot but renders each work as a
    // studio-lit sphere, sized by its place in the collection's timeline.
    const timeline = yearTFor(item)
    const sphereScale = size * (0.5 + timeline * 0.7)
    const radius = sphereScale * 0.5
    const timelineColor = yearToColor(timeline)
    const sphereMaterial = IS_MOBILE
      ? new THREE.MeshStandardMaterial({
          color: timelineColor,
          roughness: 0.3,
          metalness: 0.08,
          envMapIntensity: 1,
          transparent: false,
          opacity: 1,
        })
      : new THREE.MeshPhysicalMaterial({
          color: timelineColor,
          roughness: 0.22,
          metalness: 0.08,
          clearcoat: 0.9,
          clearcoatRoughness: 0.14,
          envMapIntensity: 1.15,
          transparent: false,
          opacity: 1,
        })
    const sphere = new THREE.Mesh(sphereGeometry, sphereMaterial)
    sphere.scale.setScalar(radius)
    sphere.renderOrder = 2
    sphere.userData.sharedGeometry = true

    // A faint rim of haze replaces the old soft-edged sprite blur.
    const hazeMaterial = makeHazeMaterial(timelineColor)
    const haze = new THREE.Mesh(sphereGeometry, hazeMaterial)
    haze.scale.setScalar(radius * 1.22)
    haze.renderOrder = 3
    haze.userData.sharedGeometry = true

    const group = new THREE.Group()
    group.add(border)
    group.add(image)
    group.add(sphere)
    group.add(haze)
    group.userData.item = item
    group.userData.image = image
    group.userData.border = border
    group.userData.material = material
    group.userData.sphere = sphere
    group.userData.sphereMaterial = sphereMaterial
    group.userData.haze = haze
    group.userData.hazeMaterial = hazeMaterial
    group.userData.baseSize = size
    group.userData.url = url
    group.userData.tint = tint
    group.userData.hasTexture = false
    group.userData.textureRequested = false
    group.userData.textureFailed = false
    group.userData.evictedTexture = null
    group.userData.textureEntry = null
    group.userData.disposed = false
    group.userData.setScale = createScaleAnimator(group)

    image.userData.plane = group
    border.userData.plane = group
    sphere.userData.plane = group
    haze.userData.plane = group
    applyDisplayVisibility(group)

    // The texture is requested lazily in animate() once the plane is near the
    // camera, so a 776-plane projection does not queue every download at once.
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
    const periodMeta = document.getElementById('period-meta')
    document.getElementById('period-name').textContent = period.label
    periodMeta.textContent = `${period.years} · ${count} works`
    periodMeta.hidden = false
  }

  function updateProjectionHud(mode) {
    const labels = { scatter: 'Scatter', pca: 'PCA', tsne: 't-SNE', umap: 'UMAP' }
    document.getElementById('period-name').textContent = labels[mode]
    // Projection modes keep only the method name in the header. The work count
    // and axis/feature labels caused the subtitle to run into the artist pills
    // on narrow screens, so they now live in the projection note instead.
    const periodMeta = document.getElementById('period-meta')
    periodMeta.textContent = ''
    periodMeta.hidden = true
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

    // Refresh the reserved width before the story measures its lines: Mondrian
    // labels are wider than Van Gogh's, and measuring against the old width
    // would wrap already-split lines inside their masks.
    syncPeriodButtonsWidth()
  }

  function fadePlaneMaterials(plane, opacity, duration = 0.45, delay = 0) {
    for (const material of planeMaterials(plane)) {
      gsap.killTweensOf(material)
      gsap.to(material, { opacity, duration, delay, ease: 'power2.out' })
    }
  }

  function fadeInPlane(plane, delay = 0) {
    for (const material of planeMaterials(plane)) {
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
      for (const material of planeMaterials(plane)) {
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
      for (const material of planeMaterials(plane)) gsap.killTweensOf(material)
      scene.remove(plane)
      disposeObject(plane)
    }
  }

  function hideAnalysisParticles() {
    analysisParticles.visible = false
    gsap.killTweensOf(particleMaterial.uniforms.uOpacity)
    particleMaterial.uniforms.uOpacity.value = 0
  }

  function showAnalysisParticles() {
    if (analysisParticles.visible) return
    analysisParticles.visible = true
    gsap.killTweensOf(particleMaterial.uniforms.uOpacity)
    particleMaterial.uniforms.uOpacity.value = 0
    gsap.to(particleMaterial.uniforms.uOpacity, {
      value: 1,
      duration: 0.65,
      ease: 'power2.out',
    })
  }

  function buildPlanesForPeriod(periodIndex, { animate = true } = {}) {
    hideArtworkLabel(true)
    hoveredPlane = null
    hideAnalysisParticles()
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
    if (mode === 'scatter') {
      const selection = currentAxisSelection()
      const key = `${collectionKey}:scatter:${selection.x}:${selection.y}:${selection.z}`
      if (!projectionCache.has(key)) {
        projectionCache.set(key, projectRows(rows, [selection.x, selection.y, selection.z], mode))
      }
      return projectionCache.get(key)
    }

    const features = currentFeatures()
    if (features.length < 2) {
      throw new Error('Select at least two features in the Features panel before running this projection.')
    }
    const key = `${collectionKey}:${mode}:${featureSignature(features)}`
    if (!projectionCache.has(key)) {
      projectionCache.set(key, projectRows(rows, features, mode))
    }
    return projectionCache.get(key)
  }

  function canMorphToProjection() {
    return planes.length === rows.length && planes.every((plane, index) => plane.userData.item === rows[index])
  }

  function settleBuild() {
    settling = false
    const pending = pendingBuild
    pendingBuild = null
    if (pending) selectViewMode(pending)
  }

  function buildProjection(mode, coordinates, { animate = true } = {}) {
    if (settling) {
      pendingBuild = mode
      return
    }
    settling = true
    const willMorph = animate && canMorphToProjection()
    updateAnalysisParticles(coordinates, rows, { animate: willMorph })

    if (willMorph || !analysisParticles.visible) {
      showAnalysisParticles()
    } else {
      // Rebuilding the cloud (artist switch) should not flash a new field over
      // the outgoing artwork. Dip it out and let it settle back in.
      gsap.killTweensOf(particleMaterial.uniforms.uOpacity)
      gsap.to(particleMaterial.uniforms.uOpacity, {
        value: 0,
        duration: 0.26,
        ease: 'power1.inOut',
        onComplete: () => {
          analysisParticles.visible = true
          gsap.to(particleMaterial.uniforms.uOpacity, {
            value: 1,
            duration: 0.6,
            ease: 'power2.out',
          })
        },
      })
    }

    // If we already have one plane per row in the same order, morph positions smoothly.
    if (willMorph) {
      planes.forEach((plane, index) => {
        gsap.to(plane.position, {
          x: coordinates[index][0],
          y: coordinates[index][1],
          z: coordinates[index][2],
          duration: 1.6,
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
      settleBuild()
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
    gsap.delayedCall(0.4, settleBuild)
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
    // Ensure the focused sphere can reveal its artwork in Spheres mode.
    requestPlaneTexture(targetPlane)
    showArtworkLabel(targetPlane, { pinned: true })
    gsap.to(analysisTarget, {
      x: targetPlane.position.x,
      y: targetPlane.position.y,
      z: targetPlane.position.z,
      duration: 0.45,
      ease: 'power3.out',
    })
  }

  function pearson(a, b) {
    const n = Math.min(a.length, b.length)
    if (n < 2) return 0
    let meanA = 0
    let meanB = 0
    for (let i = 0; i < n; i++) {
      meanA += a[i]
      meanB += b[i]
    }
    meanA /= n
    meanB /= n
    let num = 0
    let denA = 0
    let denB = 0
    for (let i = 0; i < n; i++) {
      const da = a[i] - meanA
      const db = b[i] - meanB
      num += da * db
      denA += da * da
      denB += db * db
    }
    const den = Math.sqrt(denA * denB)
    return den === 0 ? 0 : num / den
  }

  function projectionAxisLabels(mode, projection = null) {
    if (mode === 'scatter') {
      const selection = currentAxisSelection()
      return [axisLabelFor(selection.x), axisLabelFor(selection.y), axisLabelFor(selection.z)]
    }

    if (mode === 'pca' && projection?.loadings) {
      const features = currentFeatures()
      return projection.loadings.map((vector, componentIndex) => {
        if (!vector || vector.length === 0) return `PCA ${componentIndex + 1}`
        let best = 0
        let bestAbs = -1
        for (let i = 0; i < vector.length; i++) {
          const value = Math.abs(vector[i])
          if (value > bestAbs) {
            bestAbs = value
            best = i
          }
        }
        return axisLabelFor(features[best] || `PCA ${componentIndex + 1}`)
      })
    }

    const points = projection?.points
    const features = currentFeatures()
    if (!points || points.length < 3 || features.length === 0) {
      const prefix = { tsne: 't-SNE', umap: 'UMAP', pca: 'PCA' }[mode] || mode
      return [`${prefix} 1`, `${prefix} 2`, `${prefix} 3`]
    }

    const valuesByFeature = features.map(field => rows.map(row => Number(row[field])))
    return [0, 1, 2].map(axis => {
      const axisValues = points.map(point => point[axis] || 0)
      let best = 0
      let bestScore = -1
      for (let f = 0; f < features.length; f++) {
        const score = Math.abs(pearson(axisValues, valuesByFeature[f]))
        if (Number.isFinite(score) && score > bestScore) {
          bestScore = score
          best = f
        }
      }
      return axisLabelFor(features[best])
    })
  }

  function updateProjectionControls(mode, projection = null) {
    const active = mode !== 'journey'
    const labels = projectionAxisLabels(mode, projection)
    const [xLabel, yLabel] = labels
    const zLabel = labels[2] || ''
    const showAxes = active && axesEnabled
    analysisAxesToggle?.setAttribute('aria-pressed', String(axesEnabled))
    analysisAxesToggle?.classList.toggle('is-active', axesEnabled)
    analysisToolbar.hidden = !active
    analysisToolbar.classList.toggle('is-scatter', mode === 'scatter')
    axisPicker.hidden = mode !== 'scatter'
    if (displayPicker) displayPicker.hidden = !active
    if (featureToggleBtn) featureToggleBtn.hidden = !active
    if (!active) setFeaturePanelOpen(false)
    analysisResetButton.hidden = !active
    analysisAxes.visible = showAxes
    analysisAxisLabels.hidden = !showAxes
    const featureTitle = mode === 'scatter'
      ? ''
      : currentFeatures().map(field => axisLabelFor(field)).join(', ')
    analysisAxisX.textContent = xLabel
    analysisAxisY.textContent = yLabel
    analysisAxisZ.textContent = zLabel
    analysisAxisZ.hidden = !zLabel
    analysisAxisX.title = featureTitle
    analysisAxisY.title = featureTitle
    analysisAxisZ.title = featureTitle
    const applyLabel = { pca: 'PCA', tsne: 't-SNE', umap: 'UMAP' }[mode]
    if (featureApplyBtn) {
      featureApplyBtn.textContent = applyLabel ? `Apply to ${applyLabel}` : 'Apply features'
    }
    updateFeatureSummary()
    requestAnimationFrame(syncAnalysisToolbarInset)
  }

  function resetAnalysisView() {
    if (viewMode === 'journey') return
    if (analysisCamTween) {
      analysisCamTween.kill()
      analysisCamTween = null
    }
    analysisFocusIndex = -1
    hideArtworkLabel(true)
    const camState = { zoom: analysisZoom, yaw: viewYaw, pitch: viewPitch }
    analysisCamTween = gsap.to(camState, {
      zoom: 18,
      yaw: 0,
      pitch: 0,
      duration: 0.85,
      ease: 'power3.inOut',
      onUpdate: () => {
        analysisZoom = camState.zoom
        viewYaw = camState.yaw
        viewPitch = camState.pitch
      },
    })
    gsap.killTweensOf(analysisTarget)
    gsap.to(analysisTarget, { x: 0, y: 0, z: 0, duration: 0.65, ease: 'power2.out' })
  }

  function moveCameraToPathStart(startT = currentPathIndex) {
    targetT = startT
    journeyRound = startT
    setCamT(startT)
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
    let projection = null
    if (mode !== 'journey') {
      try {
        projection = getProjection(mode)
        coordinates = projection.points || projection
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
    hideArtworkLabel(true)
    hoveredPlane = null
    viewMode = mode
    document.body.classList.toggle('analysis-active', mode !== 'journey')
    if (camera.zoom !== 1) {
      camera.zoom = 1
      camera.updateProjectionMatrix()
    }
    updateProjectionControls(mode, projection)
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
      // The display toggle lives in the analysis toolbar, so Journey always
      // returns to thumbnails rather than trapping the view in Spheres mode.
      if (displayMode !== 'images') setDisplayMode('images')
      hideAnalysisParticles()
      if (analysisCamTween) analysisCamTween.kill()
      renderPeriodButtons()
      buildPlanesForPeriod(currentPathIndex, { animate: true })
      moveCameraToPathStart()
      return
    }

    const projectionNote = document.getElementById('projection-note')
    if (mode === 'scatter') {
      const selection = currentAxisSelection()
      projectionNote.textContent =
        `${axisLabelFor(selection.x)} (X) · ${axisLabelFor(selection.y)} (Y) · ${axisLabelFor(selection.z)} (Z) · each axis min–max normalised`
    } else {
      const features = currentFeatures()
      const method = { pca: 'PCA', tsne: 't-SNE', umap: 'UMAP' }[mode] || mode
      const featureNames = features.map(field => axisLabelFor(field))
      const featureList = featureNames.length <= 6
        ? featureNames.join(', ')
        : `${featureNames.slice(0, 6).join(', ')} +${featureNames.length - 6} more`
      projectionNote.textContent =
        `${method} across ${features.length} selected feature${features.length === 1 ? '' : 's'}: ${featureList}`
    }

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
duration: 1.8,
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
    updateAxisOptions()
    renderFeaturePanel()

    document.querySelectorAll('.collection-btn').forEach(button => {
      const active = button.dataset.collection === key
      button.classList.toggle('active', active)
      button.setAttribute('aria-pressed', String(active))
    })
    updateArtistHud()
    renderPeriodButtons()
    // Measure the new period buttons before SplitText measures the story, so
    // the panel width already reflects the new collection's button stack.
    setStoryCollection(key)
    selectViewMode(viewMode)
  }

  function selectPeriodIfJourney(index) {
    if (viewMode === 'journey') selectPeriod(index)
  }

  updateArtistHud()
  updateAxisOptions()
  renderFeaturePanel()
  renderPeriodButtons()
  buildPlanesForPeriod(0, { animate: false })
  setStoryCollection(collectionKey)
  if (selectedIntroCollection !== collectionKey) {
    selectCollection(selectedIntroCollection)
  }

  // Tap / pinch handling for the journey and analysis views. A tap previews a
  // work; pinching zooms the current view.
  const raycaster = new THREE.Raycaster()
  const pointerNdc = new THREE.Vector2()
  const activePointers = new Map()
  let tapState = null
  let pinchState = null

  function planeAt(clientX, clientY) {
    if (planes.length === 0) return null
    const rect = renderer.domElement.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return null

    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1
    pointerNdc.y = -(((clientY - rect.top) / rect.height) * 2 - 1)
    camera.updateMatrixWorld()
    raycaster.setFromCamera(pointerNdc, camera)

    const targets = planes
      .filter(plane => !plane.userData.disposed)
      .map(plane => {
        if (displayMode === 'images') return plane.userData.image
        return isPlaneFocused(plane) ? plane.userData.image : plane.userData.sphere
      })
      .filter(object => object?.visible)
    const hit = raycaster.intersectObjects(targets, false)[0]
    const plane = hit?.object?.userData?.plane
    return plane?.userData?.item ? plane : null
  }

  function pickPlaneAt(clientX, clientY) {
    const plane = planeAt(clientX, clientY)
    if (!plane) {
      hoveredPlane = null
      hideArtworkLabel(true)
      if (viewMode !== 'journey') {
        analysisFocusIndex = -1
        gsap.to(analysisTarget, { x: 0, y: 0, z: 0, duration: 0.45, ease: 'power3.out' })
      }
      return false
    }

    // Toggle off when tapping the already-pinned painting.
    if (labelPinned && labelPlane === plane) {
      hideArtworkLabel(true)
      if (viewMode !== 'journey') {
        analysisFocusIndex = -1
        gsap.to(analysisTarget, { x: 0, y: 0, z: 0, duration: 0.45, ease: 'power3.out' })
      }
      return true
    }

    hoveredPlane = plane
    if (viewMode === 'journey') {
      showArtworkLabel(plane, { pinned: true })
    } else {
      focusAnalysisImage(plane.userData.index)
    }
    return true
  }

  function onStagePointerLeave() {
    hoveredPlane = null
    lastMouse = null
    renderer.domElement.style.cursor = ''
    hideArtworkLabel()
  }

  function onStagePointerDown(event) {
    if (isLightboxOpen()) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY })

    if (activePointers.size === 1) {
      tapState = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        time: performance.now(),
        moved: false,
        pointerType: event.pointerType,
      }
      pinchState = null
    } else {
      tapState = null
      const points = [...activePointers.values()]
      pinchState = {
        spread: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y),
        analysisZoom,
        cameraZoom: camera.zoom,
      }
    }
  }

  function onStagePointerMove(event) {
    if (isLightboxOpen()) return
    if (!activePointers.has(event.pointerId)) {
      if (event.pointerType === 'mouse') {
        lastMouse = { x: event.clientX, y: event.clientY }
        const plane = planeAt(event.clientX, event.clientY)
        if (plane !== hoveredPlane) {
          hoveredPlane = plane
          renderer.domElement.style.cursor = plane ? 'pointer' : ''
          if (plane) {
            if (!labelPinned) showArtworkLabel(plane)
          } else if (!labelPinned) {
            hideArtworkLabel()
          }
        }
      }
      return
    }
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY })

    if (tapState && tapState.id === event.pointerId && !tapState.moved) {
      if (Math.hypot(event.clientX - tapState.x, event.clientY - tapState.y) > 9) {
        tapState.moved = true
      }
    }

    if (pinchState && activePointers.size >= 2) {
      const points = [...activePointers.values()]
      const spread = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y)
      if (pinchState.spread > 0 && spread > 0) {
        if (viewMode === 'journey') {
          camera.zoom = THREE.MathUtils.clamp(
            pinchState.cameraZoom * (spread / pinchState.spread),
            JOURNEY_MIN_CAMERA_ZOOM,
            JOURNEY_MAX_CAMERA_ZOOM
          )
          camera.updateProjectionMatrix()
        } else {
          if (analysisCamTween) {
            analysisCamTween.kill()
            analysisCamTween = null
          }
          analysisZoom = THREE.MathUtils.clamp(
            pinchState.analysisZoom * (pinchState.spread / spread),
            ANALYSIS_MIN_ZOOM,
            ANALYSIS_MAX_ZOOM
          )
          if (analysisZoom > ANALYSIS_BROWSE_ZOOM && analysisFocusIndex !== -1) {
            analysisFocusIndex = -1
            gsap.to(analysisTarget, { x: 0, y: 0, z: 0, duration: 0.45, ease: 'power3.out' })
          }
        }
      }
    }
  }

  let pendingTap = null
  let lastTapOpen = { time: 0, x: 0, y: 0 }

  function clearPendingTap() {
    if (pendingTap?.timer) clearTimeout(pendingTap.timer)
    pendingTap = null
  }

  function onStagePointerUp(event) {
    if (isLightboxOpen()) {
      activePointers.delete(event.pointerId)
      return
    }
    const wasTap = event.type === 'pointerup'
      && tapState
      && tapState.id === event.pointerId
      && !tapState.moved
      && performance.now() - tapState.time < 520
    const pointerType = tapState?.pointerType || event.pointerType

    activePointers.delete(event.pointerId)
    if (activePointers.size < 2) pinchState = null
    const tapX = tapState?.x ?? event.clientX
    const tapY = tapState?.y ?? event.clientY
    tapState = null

    if (!wasTap) return

    // Double-tap (touch/pen) opens the full artwork view.
    const now = performance.now()
    const isDoubleTap = pointerType !== 'mouse'
      && (now - lastTapOpen.time) < 340
      && Math.hypot(tapX - lastTapOpen.x, tapY - lastTapOpen.y) < 24

    if (isDoubleTap) {
      clearPendingTap()
      lastTapOpen = { time: 0, x: 0, y: 0 }
      const plane = planeAt(event.clientX, event.clientY)
      if (plane) openArtworkLightbox(plane)
      return
    }

    if (pointerType !== 'mouse') {
      lastTapOpen = { time: now, x: tapX, y: tapY }
      // Delay single-tap slightly so a double-tap can cancel it.
      clearPendingTap()
      pendingTap = {
        timer: setTimeout(() => {
          pendingTap = null
          pickPlaneAt(event.clientX, event.clientY)
        }, 280),
      }
      return
    }

    // Mouse: delay single click so dblclick can take precedence.
    clearPendingTap()
    pendingTap = {
      timer: setTimeout(() => {
        pendingTap = null
        pickPlaneAt(event.clientX, event.clientY)
      }, 220),
    }
  }

  function onStageDoubleClick(event) {
    if (isLightboxOpen()) return
    clearPendingTap()
    const plane = planeAt(event.clientX, event.clientY)
    if (plane) openArtworkLightbox(plane)
  }

  renderer.domElement.addEventListener('pointerdown', onStagePointerDown)
  renderer.domElement.addEventListener('pointermove', onStagePointerMove)
  renderer.domElement.addEventListener('pointerup', onStagePointerUp)
  renderer.domElement.addEventListener('pointercancel', onStagePointerUp)
  renderer.domElement.addEventListener('pointerleave', onStagePointerLeave)
  renderer.domElement.addEventListener('dblclick', onStageDoubleClick)

  const SENSITIVITY = 0.8 / (window.innerHeight * 4)
  const AUTO_SCROLL_DURATION = 10
  const AUTO_T_PER_SEC = 1 / AUTO_SCROLL_DURATION
  Observer.create({
    target: window,
    type: 'wheel,touch,pointer',
    onChange: self => {
      if (isLightboxOpen()) return
      // Pinching is handled from pointer events; don't reinterpret it as a
      // vertical journey scroll or an analysis orbit gesture.
      if (activePointers.size >= 2) return

      if (viewMode === 'journey') {
        if (autoScroll) return
        // Touch/pointer drags report finger movement, so a swipe up (the
        // natural "scroll forward" gesture on mobile) yields a negative
        // deltaY. Invert those so swiping up travels forward like a wheel
        // scrolling down does; wheel deltas keep their sign.
        const journeyDeltaY = self.event?.type === 'wheel' ? self.deltaY : -self.deltaY
        targetT += journeyDeltaY * SENSITIVITY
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

        // Scroll/trackpad zoom only (no automatic image stepping) for more deliberate control.
        analysisZoom = THREE.MathUtils.clamp(analysisZoom + dy * 0.012, ANALYSIS_MIN_ZOOM, ANALYSIS_MAX_ZOOM)
        if (analysisZoom > ANALYSIS_BROWSE_ZOOM && analysisFocusIndex !== -1) {
          analysisFocusIndex = -1
          gsap.to(analysisTarget, { x: 0, y: 0, z: 0, duration: 0.45, ease: 'power3.out' })
        }
      } else {
        // Two fingers are a pinch (handled by the stage pointer listeners), not
        // an orbit gesture.
        if (activePointers.size >= 2) return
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

  // The on/off control is drawn as a radio dot; the checkbox keeps keyboard and
  // screen-reader behaviour honest for a single toggle.
  analysisAxesToggle.addEventListener('click', () => {
    axesEnabled = !axesEnabled
    analysisAxesToggle.setAttribute('aria-pressed', String(axesEnabled))
    analysisAxesToggle.classList.toggle('is-active', axesEnabled)
    const show = viewMode !== 'journey' && axesEnabled
    analysisAxes.visible = show
    analysisAxisLabels.hidden = !show
  })
  analysisResetButton.addEventListener('click', resetAnalysisView)

  document.querySelectorAll('.collection-btn').forEach(button => {
    button.addEventListener('click', () => selectCollection(button.dataset.collection))
  })
  document.querySelectorAll('.mode-btn').forEach(button => {
    button.addEventListener('click', () => selectViewMode(button.dataset.viewMode))
  })
  axisXSelect.addEventListener('change', () => applyScatterAxis('x', axisXSelect.value))
  axisYSelect.addEventListener('change', () => applyScatterAxis('y', axisYSelect.value))
  axisZSelect.addEventListener('change', () => applyScatterAxis('z', axisZSelect.value))

  displayPicker?.addEventListener('click', event => {
    const button = event.target.closest('.display-btn')
    if (!button) return
    setDisplayMode(button.dataset.displayMode)
  })

  featureToggleBtn?.addEventListener('click', () => setFeaturePanelOpen(!featurePanelOpen))
  featureBackdrop?.addEventListener('click', () => setFeaturePanelOpen(false))
  document.getElementById('feature-close')?.addEventListener('click', () => setFeaturePanelOpen(false))
  document.getElementById('feature-all')?.addEventListener('click', () => {
    featureSelection[collectionKey] = collection.numericFields.map(option => option.field)
    renderFeaturePanel()
  })
  document.getElementById('feature-none')?.addEventListener('click', () => {
    featureSelection[collectionKey] = []
    renderFeaturePanel()
  })
  featureApplyBtn?.addEventListener('click', () => {
    if (viewMode === 'journey' || viewMode === 'scatter') return
    if (currentFeatures().length < 2) {
      featureHint.textContent = 'Select at least two features to run a projection.'
      featureHint.classList.add('is-error')
      return
    }
    const previousLabel = featureApplyBtn.textContent
    featureApplyBtn.disabled = true
    featureApplyBtn.textContent = 'Computing…'
    // Projections are synchronous; wait two frames so the button state paints
    // before a large t-SNE run blocks the main thread.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      try {
        selectViewMode(viewMode)
      } finally {
        featureApplyBtn.textContent = previousLabel
        updateFeatureSummary()
      }
    }))
  })
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && featurePanelOpen) setFeaturePanelOpen(false)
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

    try {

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

      const t = ((camProxy.t % 1) + 1) % 1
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

      updateJourneyStory()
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
        const focusScale = inFocus ? computeFocusScale(distance, ANALYSIS_FOCUS_DIST, MAX_SCALE) : 1
        const hoverScale = plane === hoveredPlane ? 1.12 : 1
        plane.userData.setScale(Math.max(focusScale, hoverScale))
      }
    }

    stepAnalysisParticles(delta)

    textureTick = (textureTick + 1) % 10
    if (textureTick === 0) {
      camera.updateMatrixWorld()
      textureProjectionView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      textureFrustum.setFromProjectionMatrix(textureProjectionView)
      // Spheres do not need thumbnails until one is focused, so hold the
      // network during browsing and only keep the revealed artwork alive.
      if (displayMode === 'images') {
        for (const plane of planes) maintainPlaneTexture(plane)
      } else if (analysisFocusIndex >= 0) {
        const focused = planes[analysisFocusIndex]
        if (focused) maintainPlaneTexture(focused)
      }
    }

    // Keep hover label in sync as the camera moves beneath a stationary cursor.
    if (!labelPinned && lastMouse && !isLightboxOpen()) {
      const plane = planeAt(lastMouse.x, lastMouse.y)
      if (plane !== hoveredPlane) {
        hoveredPlane = plane
        renderer.domElement.style.cursor = plane ? 'pointer' : ''
        if (plane) {
          showArtworkLabel(plane)
        } else {
          hideArtworkLabel()
        }
      } else if (plane && !artworkLabel.classList.contains('is-visible')) {
        // Show label when camera drift brings the hovered plane into focus.
        showArtworkLabel(plane)
      }
    }
    if (labelPlane) positionArtworkLabel(labelPlane)

    renderer.render(scene, camera)
    } catch (error) {
      console.error('Render loop error', error)
      const message = document.getElementById('app-error')
      if (message) {
        message.textContent = 'The display encountered an error and was paused. Reload the page.'
        message.hidden = false
      }
      setPaused(true)
    }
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
    camera.aspect = window.innerWidth / window.innerHeight
    camera.updateProjectionMatrix()
    setPaused(false)
  })

  window.addEventListener('pagehide', () => setPaused(true))
  window.addEventListener('pageshow', () => setPaused(document.hidden))
  window.addEventListener('error', event => {
    if (paused) return
    // Observers defer their writes (see above), so a stray ResizeObserver
    // loop report must never be surfaced as a fatal app error.
    if (event.message?.includes('ResizeObserver loop')) return
    console.error('Uncaught error', event.error)
    const message = document.getElementById('app-error')
    if (message) {
      message.textContent = event.message || 'An error occurred.'
      message.hidden = false
    }
  })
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
  particleMaterial.uniforms.viewportHeight.value = h * renderer.getPixelRatio()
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
