import * as THREE from 'three'

/**
 * A small priority-aware image loader that hands out stable THREE.Texture
 * instances. The intro and the journey both read from the same store, so an
 * artwork only ever travels over the network once.
 */
export function createTextureStore({ maxConcurrent = 6, anisotropy = 4 } = {}) {
  const imageLoader = new THREE.ImageLoader()
  const entries = new Map()
  const queue = []
  let active = 0
  let loadedCount = 0
  let failedCount = 0

  function pump() {
    while (active < maxConcurrent && queue.length > 0) {
      queue.sort((a, b) => a.priority - b.priority)
      const job = queue.shift()
      const { entry } = job

      if (entry.state !== 'queued') continue

      active += 1
      entry.state = 'loading'

      imageLoader.load(
        job.url,
        image => {
          active -= 1
          loadedCount += 1
          entry.texture.image = image
          entry.texture.needsUpdate = true
          entry.state = 'loaded'
          entry.resolve(entry.texture)
          for (const listener of entry.listeners) {
            try {
              listener(entry.texture)
            } catch (error) {
              console.error('Texture listener failed', error)
            }
          }
          entry.listeners.clear()
          pump()
        },
        undefined,
        error => {
          active -= 1
          failedCount += 1
          entry.state = 'failed'
          entry.reject(error)
          entry.listeners.clear()
          pump()
        }
      )
    }
  }

  function request(url, { priority = 0, onLoad } = {}) {
    let entry = entries.get(url)

    if (!entry) {
      const texture = new THREE.Texture()
      texture.colorSpace = THREE.SRGBColorSpace
      texture.anisotropy = anisotropy

      let resolve
      let reject
      const promise = new Promise((res, rej) => {
        resolve = res
        reject = rej
      })

      entry = {
        url,
        texture,
        state: 'queued',
        promise,
        resolve,
        reject,
        listeners: new Set(),
      }

      // Prevent an unobserved failure from surfacing as an unhandled rejection.
      promise.catch(() => {})
      entries.set(url, entry)
      queue.push({ url, entry, priority })
      pump()
    } else if (entry.state === 'queued') {
      const job = queue.find(candidate => candidate.entry === entry)
      if (job) job.priority = Math.min(job.priority, priority)
    }

    if (onLoad) {
      if (entry.state === 'loaded') onLoad(entry.texture)
      else if (entry.state === 'queued' || entry.state === 'loading') entry.listeners.add(onLoad)
    }

    return entry
  }

  function get(url) {
    return entries.get(url)
  }

  function stats() {
    return {
      requested: entries.size,
      loaded: loadedCount,
      failed: failedCount,
      active,
      queued: queue.length,
    }
  }

  return { request, get, stats }
}
