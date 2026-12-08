import { getArtworkInfo } from './artworks.js'

function textNode(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  node.textContent = text
  return node
}

function formatYear(year) {
  const value = Number.parseFloat(year)
  return Number.isFinite(value) ? String(Math.floor(value)) : ''
}

export function createDetailsPanel({ onOpen, onClose } = {}) {
  const root = document.getElementById('detail-panel')
  if (!root) {
    return { open() {}, close() {}, move() {}, isOpen: () => false, isPinned: () => false }
  }

  const captionEl = document.getElementById('detail-caption')
  const sheet = root.querySelector('.detail-sheet')
  const closeButton = root.querySelector('[data-detail-close]')
  let isOpen = false
  let isPinned = false
  let currentInfo = null

  function position(x, y) {
    const width = sheet.offsetWidth || 260
    const height = sheet.offsetHeight || 300
    const gap = 18
    root.style.left = `${Math.max(12, Math.min(x + gap, window.innerWidth - width - 12))}px`
    root.style.top = `${Math.max(12, Math.min(y + gap, window.innerHeight - height - 12))}px`
  }

  function open(item, collection, {
    x = window.innerWidth / 2,
    y = window.innerHeight / 2,
    coordinates = null,
    projection = 'journey',
    pinned = true,
  } = {}) {
    if (!item) return
    const info = getArtworkInfo(item, item.collectionKey || collection?.key, collection)
    const filename = info.filename || item.Filename || item.filename || ''
    const year = formatYear(info.year ?? item.Year ?? item.year ?? item.Year_Month)

    const title = textNode('strong', 'detail-caption-title', info.title)
    const meta = textNode(
      'span',
      'detail-caption-meta',
      [filename, year, info.artist].filter(Boolean).join(' · ')
    )
    const values = []
    if (coordinates && coordinates.length >= 2 && projection !== 'journey') {
      const axis = projection === 'tsne' ? 't-SNE' : projection.toUpperCase()
      values.push(`${axis} 1: ${coordinates[0].toFixed(2)}`)
      values.push(`${axis} 2: ${coordinates[1].toFixed(2)}`)
    }
    captionEl.replaceChildren(
      title,
      meta,
      ...values.map(value => textNode('span', 'detail-caption-value', value))
    )

    currentInfo = info
    isPinned = pinned
    isOpen = true
    root.hidden = false
    root.classList.add('is-open')
    root.classList.toggle('is-pinned', pinned)
    position(x, y)
    onOpen?.(info)
  }

  function move(x, y) {
    if (isOpen && !isPinned) position(x, y)
  }

  function close(force = false) {
    if (!isOpen || (isPinned && !force)) return
    isOpen = false
    isPinned = false
    root.classList.remove('is-open')
    root.classList.remove('is-pinned')
root.hidden = true
  captionEl.replaceChildren()
  currentInfo = null
    onClose?.()
  }

  closeButton?.addEventListener('click', () => close(true))
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && isPinned) close(true)
  })

  return {
    open,
    close,
    move,
    isOpen: () => isOpen,
    isPinned: () => isPinned,
    getInfo: () => currentInfo,
  }
}
