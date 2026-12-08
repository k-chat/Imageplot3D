// Curated Wikipedia links for artworks that anchor the collection. Filenames
// come from the catalog data, so the link stays attached to the exact image
// even when the dataset title contains catalogue shorthand.
const VAN_GOGH_WORKS = {
  '124.jpg': { page: 'The Potato Eaters', title: 'The Potato Eaters' },
  '125.jpg': { page: 'The Potato Eaters', title: 'The Potato Eaters' },
  '194.jpg': {
    page: 'Skull of a Skeleton with Burning Cigarette',
    title: 'Skull of a Skeleton with Burning Cigarette',
  },
  '370.jpg': { page: 'Wheat Field with a Lark', title: 'Wheat Field with a Lark' },
  '445.jpg': { title: 'The Sower' },
  '468.jpg': { title: 'Portrait of Patience Escalier' },
  '469.jpg': { page: 'The Roulin Family', title: 'Portrait of the Postman Joseph Roulin' },
  '470.jpg': { page: 'The Roulin Family', title: 'Portrait of the Postman Joseph Roulin' },
  '474.jpg': { page: 'Sunflowers (Van Gogh series)', title: 'Sunflowers' },
  '478.jpg': { page: 'Sunflowers (Van Gogh series)', title: 'Sunflowers' },
  '481.jpg': { page: 'Sunflowers (Van Gogh series)', title: 'Sunflowers' },
  '483.jpg': { page: 'Café Terrace at Night', title: 'Café Terrace at Night' },
  '487.jpg': { page: 'The Night Café', title: 'The Night Café' },
  '491.jpg': { title: 'Self-Portrait Dedicated to Paul Gauguin' },
  '493.jpg': { page: 'Starry Night Over the Rhône', title: 'Starry Night Over the Rhône' },
  '501.jpg': { title: 'The Sower' },
  '506.jpg': { page: 'Bedroom in Arles', title: 'The Bedroom' },
  '508.jpg': { page: "L'Arlésienne (painting)", title: "L'Arlésienne" },
  '509.jpg': { page: "L'Arlésienne (painting)", title: "L'Arlésienne" },
  '522.jpg': { page: 'The Roulin Family', title: 'Portrait of the Postman Joseph Roulin' },
  '523.jpg': { page: 'The Red Vineyard', title: 'The Red Vineyard' },
  '525.jpg': { title: 'The Sower' },
  '531.jpg': { page: 'The Roulin Family', title: 'La Berceuse' },
  '541.jpg': { page: 'The Roulin Family', title: 'La Berceuse' },
  '542.jpg': { page: 'Portrait of Doctor Rey', title: 'Portrait of Doctor Rey' },
  '543.jpg': { page: 'Self-Portrait with Bandaged Ear', title: 'Self-Portrait with Bandaged Ear' },
  '544.jpg': { page: 'Self-Portrait with Bandaged Ear', title: 'Self-Portrait with Bandaged Ear' },
  '549.jpg': { page: 'Sunflowers (Van Gogh series)', title: 'Sunflowers' },
  '550.jpg': { page: 'Sunflowers (Van Gogh series)', title: 'Sunflowers' },
  '551.jpg': { page: 'Sunflowers (Van Gogh series)', title: 'Sunflowers' },
  '553.jpg': { page: 'The Roulin Family', title: 'La Berceuse' },
  '554.jpg': { page: 'The Roulin Family', title: 'La Berceuse' },
  '562.jpg': { page: 'The Roulin Family', title: 'Portrait of the Postman Joseph Roulin' },
  '563.jpg': { page: 'The Roulin Family', title: 'Portrait of the Postman Joseph Roulin' },
  '564.jpg': { page: 'The Roulin Family', title: 'Portrait of the Postman Joseph Roulin' },
  '573.jpg': { page: 'Irises (painting)', title: 'Irises' },
  '576.jpg': { title: 'Cypresses' },
  '587.jpg': { page: 'The Starry Night', title: 'The Starry Night' },
  '588.jpg': { page: 'Wheat Field with Cypresses', title: 'Wheat Field with Cypresses' },
  '615.jpg': { page: 'Bedroom in Arles', title: 'The Bedroom' },
  '617.jpg': { page: 'Wheat Field with Cypresses', title: 'Wheat Field with Cypresses' },
  '618.jpg': { page: 'Wheat Field with Cypresses', title: 'Wheat Field with Cypresses' },
  '675.jpg': { page: 'Almond Blossoms', title: 'Almond Blossoms' },
  '677.jpg': { page: "L'Arlésienne (painting)", title: "L'Arlésienne" },
  '678.jpg': { page: "L'Arlésienne (painting)", title: "L'Arlésienne" },
  '679.jpg': { page: "L'Arlésienne (painting)", title: "L'Arlésienne" },
  '688.jpg': { page: "At Eternity's Gate", title: "At Eternity's Gate" },
  '705.jpg': { page: 'Road with Cypress and Star', title: 'Road with Cypress and Star' },
  '773.jpg': { page: 'Wheatfield with Crows', title: 'Wheatfield with Crows' },
}

// The Mondrian catalogue has no titles of its own. These filenames were matched
// against Wikimedia Commons reproductions so the detail sheet can name the
// pivotal works accurately. Only two have stand-alone English Wikipedia pages,
// so the rest fall back to a Wikipedia search snippet.
const MONDRIAN_WORKS = {
  '1908_d_mondrian.jpg': { title: 'Dying Sunflower I' },
  '1909_a_mondrian.jpg': { page: 'Evening; Red Tree', title: 'Evening (The Red Tree)' },
  '1911_d_mondrian.jpg': { title: 'Still Life with Gingerpot I' },
  '1911_e_mondrian.jpg': { page: 'Gray Tree', title: 'Gray Tree' },
  '1912_d_mondrian.jpg': { title: 'The Sea' },
  '1912_e_mondrian.jpg': { title: 'Still Life with Gingerpot II' },
  '1913_a_mondrian.jpg': { title: 'Tree A' },
  '1913_b_mondrian.jpg': { title: 'Tableau No. 3: Composition in Oval' },
  '1917_c_mondrian.jpg': { title: 'Composition with Color Fields' },
  '1917_e_mondrian.jpg': { title: 'Composition with Color Planes 4' },
  '1917_f_mondrian.jpg': { title: 'Composition No. 5' },
}

const summaryCache = new Map()
const searchCache = new Map()

function withTimeout(url, options = {}, ms = 9000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  return fetch(url, { ...options, signal: controller.signal })
    .finally(() => clearTimeout(timer))
}

function stripHtml(html) {
  const node = document.createElement('div')
  node.innerHTML = html || ''
  return (node.textContent || '').replace(/\s+/g, ' ').trim()
}

export function cleanArtworkTitle(raw) {
  const title = (raw || '').replace(/\s+/g, ' ').trim()
  if (!title) return 'Untitled'

  // Van Gogh's catalog stores trailing articles ("Potato Eaters The").
  const parts = title.split(' ')
  const last = parts[parts.length - 1]
  if (parts.length > 1 && /^(The|A|An)$/i.test(last)) {
    return `${last} ${parts.slice(0, -1).join(' ')}`
  }
  return title
}

function artworkYear(item, collectionKey) {
  const value = item.year ?? item.Year ?? item.Year_Month
  const year = Number.parseFloat(value)
  if (Number.isFinite(year)) return year
  return null
}

export function getArtworkInfo(item, collectionKey, collection) {
  const key = collectionKey || item.collectionKey || 'vangogh'
  const filename = item.filename ?? item.Filename ?? ''
  const works = key === 'vangogh' ? VAN_GOGH_WORKS : MONDRIAN_WORKS
  const curated = works[filename]
  const year = artworkYear(item, key)

  let title
  if (curated?.title) {
    title = curated.title
  } else if (key === 'vangogh') {
    title = cleanArtworkTitle(item.title || item.Title || 'Untitled')
  } else {
    title = year ? `Composition, ${year}` : 'Composition'
  }

  const artist = collection?.name || item.collectionName || (key === 'vangogh' ? 'Vincent van Gogh' : 'Piet Mondrian')
  const imageUrl = item.url || (collection?.imagePath ? `${collection.imagePath}${filename}` : '')
  const searchQuery = key === 'vangogh'
    ? `${title} ${artist}`
    : `${title === 'Composition' ? 'Piet Mondrian painting' : title} ${artist} ${year ?? ''}`.trim()

  return {
    title,
    artist,
    year,
    filename,
    imageUrl,
    collectionKey: key,
    wikiPage: curated?.page || null,
    searchQuery,
    searchUrl: `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(searchQuery)}`,
    pivotal: Boolean(curated),
  }
}

export async function fetchWikipediaSummary(page) {
  if (summaryCache.has(page)) return summaryCache.get(page)

  const encoded = encodeURIComponent(page.replaceAll(' ', '_'))
  const promise = withTimeout(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encoded}?redirect=true`,
    { headers: { Accept: 'application/json' } }
  )
    .then(response => {
      if (!response.ok) throw new Error(`Wikipedia returned ${response.status} for "${page}".`)
      return response.json()
    })
    .then(data => ({
      title: data.title || page,
      description: data.description || '',
      extract: data.extract || '',
      url: data.content_urls?.desktop?.page
        || `https://en.wikipedia.org/wiki/${encoded}`,
    }))
    .catch(error => {
      summaryCache.delete(page)
      throw error
    })

  summaryCache.set(page, promise)
  return promise
}

export async function searchWikipedia(query) {
  if (searchCache.has(query)) return searchCache.get(query)

  const url = 'https://en.wikipedia.org/w/api.php'
    + `?action=query&list=search&srsearch=${encodeURIComponent(query)}`
    + '&format=json&origin=*&srlimit=1&srprop=snippet'

  const promise = withTimeout(url, { headers: { Accept: 'application/json' } })
    .then(response => {
      if (!response.ok) throw new Error(`Wikipedia search returned ${response.status}.`)
      return response.json()
    })
    .then(data => {
      const result = data.query?.search?.[0]
      if (!result) throw new Error('No Wikipedia result found.')
      return {
        title: result.title,
        snippet: stripHtml(result.snippet),
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(result.title.replaceAll(' ', '_'))}`,
      }
    })
    .catch(error => {
      searchCache.delete(query)
      throw error
    })

  searchCache.set(query, promise)
  return promise
}
