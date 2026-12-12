function normalizeFeatures(matrix) {
  const columns = matrix[0].length
  const means = Array.from({ length: columns }, (_, column) =>
    matrix.reduce((sum, row) => sum + row[column], 0) / matrix.length
  )
  const scales = Array.from({ length: columns }, (_, column) => {
    const variance = matrix.reduce((sum, row) => sum + (row[column] - means[column]) ** 2, 0) / matrix.length
    return Math.sqrt(variance) || 1
  })

  return matrix.map(row => row.map((value, column) => (value - means[column]) / scales[column]))
}

function dot(a, b) {
  return a.reduce((sum, value, index) => sum + value * b[index], 0)
}

function normalize(vector) {
  const magnitude = Math.sqrt(dot(vector, vector)) || 1
  return vector.map(value => value / magnitude)
}

function seededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (1664525 * state + 1013904223) >>> 0
    return state / 4294967296
  }
}

function normalizeEmbedding(points) {
  const dimensions = points[0].length
  const means = Array.from({ length: dimensions }, (_, axis) =>
    points.reduce((sum, point) => sum + point[axis], 0) / points.length
  )
  const centered = points.map(point => point.map((value, axis) => value - means[axis]))
  const extent = Math.max(1e-9, ...centered.flatMap(point => point.map(Math.abs)))
  return centered.map(point => point.map(value => (value / extent) * 7))
}

function computePCA(matrix) {
  const normalized = normalizeFeatures(matrix)
  const dimensions = normalized[0].length
  const covariance = Array.from({ length: dimensions }, (_, i) =>
    Array.from({ length: dimensions }, (_, j) =>
      normalized.reduce((sum, row) => sum + row[i] * row[j], 0) / Math.max(1, normalized.length - 1)
    )
  )

  const vectors = []
  for (let component = 0; component < Math.min(3, dimensions); component++) {
    let vector = normalize(Array.from({ length: dimensions }, (_, i) =>
      Math.sin((i + 1) * (component + 1) * 1.618) + (i === component ? 1 : 0)
    ))

    for (let iteration = 0; iteration < 160; iteration++) {
      const next = covariance.map(row => dot(row, vector))
      for (const previous of vectors) {
        const projection = dot(next, previous)
        for (let i = 0; i < dimensions; i++) next[i] -= projection * previous[i]
      }
      vector = normalize(next)
    }

    vectors.push(vector)
  }

  const projected = normalized.map(row =>
    Array.from({ length: 3 }, (_, axis) => vectors[axis] ? dot(row, vectors[axis]) : 0)
  )
  return { points: normalizeEmbedding(projected), loadings: vectors }
}

function computeTSNE(matrix) {
  const normalized = normalizeFeatures(matrix)
  const count = normalized.length
  const dimensions = 3
  const targetPerplexity = Math.min(25, count - 1)
  const probabilities = new Float64Array(count * count)

  for (let i = 0; i < count; i++) {
    const distances = normalized.map((row, j) => {
      if (i === j) return Infinity
      return row.reduce((sum, value, axis) => sum + (value - normalized[i][axis]) ** 2, 0)
    })
    let beta = 1
    let lower = -Infinity
    let upper = Infinity

    for (let iteration = 0; iteration < 40; iteration++) {
      let sum = 0
      let weightedDistance = 0
      for (const distance of distances) {
        if (distance === Infinity) continue
        const probability = Math.exp(-distance * beta)
        sum += probability
        weightedDistance += distance * probability
      }
      const entropy = Math.log(sum || 1) + beta * weightedDistance / (sum || 1)
      const difference = entropy - Math.log(targetPerplexity)
      if (Math.abs(difference) < 0.01) break
      if (difference > 0) {
        lower = beta
        beta = Number.isFinite(upper) ? (beta + upper) / 2 : beta * 2
      } else {
        upper = beta
        beta = Number.isFinite(lower) ? (beta + lower) / 2 : beta / 2
      }
    }

    let sum = 0
    for (let j = 0; j < count; j++) {
      const distance = distances[j]
      const probability = distance === Infinity ? 0 : Math.exp(-distance * beta)
      probabilities[i * count + j] = probability
      sum += probability
    }
    for (let j = 0; j < count; j++) probabilities[i * count + j] /= sum || 1
  }

  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      const index = i * count + j
      const reverseIndex = j * count + i
      const probability = (probabilities[index] + probabilities[reverseIndex]) / (2 * count)
      probabilities[index] = probability
      probabilities[reverseIndex] = probability
    }
  }

  const random = seededRandom(42)
  const points = Array.from({ length: count }, () =>
    Array.from({ length: dimensions }, () => (random() - 0.5) * 0.01)
  )
  const previous = points.map(point => [...point])
  const gains = points.map(() => [1, 1, 1])

  for (let iteration = 0; iteration < 250; iteration++) {
    const numerators = new Float64Array(count * count)
    let sumNumerators = 0
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        const distance = points[i].reduce((sum, value, axis) => sum + (value - points[j][axis]) ** 2, 0)
        const numerator = 1 / (1 + distance)
        numerators[i * count + j] = numerator
        numerators[j * count + i] = numerator
        sumNumerators += 2 * numerator
      }
    }

    const gradients = points.map(() => [0, 0, 0])
    const exaggeration = iteration < 80 ? 4 : 1
    for (let i = 0; i < count; i++) {
      for (let j = 0; j < count; j++) {
        if (i === j) continue
        const index = i * count + j
        const numerator = numerators[index]
        const multiplier = 4 * (exaggeration * probabilities[index] - numerator / (sumNumerators || 1)) * numerator
        for (let axis = 0; axis < dimensions; axis++) {
          gradients[i][axis] += multiplier * (points[i][axis] - points[j][axis])
        }
      }
    }

    const momentum = iteration < 125 ? 0.5 : 0.8
    for (let i = 0; i < count; i++) {
      for (let axis = 0; axis < dimensions; axis++) {
        const gradient = gradients[i][axis]
        const movement = points[i][axis] - previous[i][axis]
        gains[i][axis] = gradient > 0 === movement > 0 ? gains[i][axis] * 0.8 : gains[i][axis] + 0.2
        gains[i][axis] = Math.max(gains[i][axis], 0.01)
        const current = points[i][axis]
        points[i][axis] += momentum * movement - 60 * gains[i][axis] * gradient
        previous[i][axis] = current
      }
    }
  }

  return normalizeEmbedding(points)
}

function computeScatter(matrix) {
  // Plot the chosen columns directly. Each axis is scaled independently to
  // fill the gallery grid, so features with different units stay comparable.
  // A third column turns the plot into a shallow 3D cloud.
  const dimensions = matrix[0].length
  const columns = Array.from({ length: dimensions }, (_, column) => {
    const values = matrix.map(row => row[column])
    const min = Math.min(...values)
    const max = Math.max(...values)
    const span = max - min || 1
    return values.map(value => ((value - min) / span - 0.5) * 13)
  })

  return columns[0].map((x, index) => [
    x,
    columns[1][index],
    dimensions > 2 ? columns[2][index] : 0,
  ])
}

function computeUMAP(matrix) {
  const normalized = normalizeFeatures(matrix)
  const count = normalized.length
  const neighborsCount = Math.min(15, count - 1)
  const directedWeights = Array.from({ length: count }, () => new Float32Array(count))

  for (let i = 0; i < count; i++) {
    const neighbors = []
    for (let j = 0; j < count; j++) {
      if (i === j) continue
      const distance = Math.sqrt(normalized[i].reduce((sum, value, axis) =>
        sum + (value - normalized[j][axis]) ** 2, 0
      ))
      neighbors.push({ index: j, distance })
    }
    neighbors.sort((a, b) => a.distance - b.distance)
    const nearest = neighbors.slice(0, neighborsCount)
    const rho = nearest[0].distance
    const target = Math.log2(neighborsCount)
    let lower = 0
    let upper = Infinity
    let sigma = 1

    for (let iteration = 0; iteration < 30; iteration++) {
      const membership = nearest.reduce((sum, neighbor) =>
        sum + Math.exp(-Math.max(0, neighbor.distance - rho) / sigma), 0
      )
      if (Math.abs(membership - target) < 0.01) break
      if (membership > target) {
        upper = sigma
        sigma = (lower + upper) / 2
      } else {
        lower = sigma
        sigma = Number.isFinite(upper) ? (lower + upper) / 2 : sigma * 2
      }
    }

    for (const neighbor of nearest) {
      directedWeights[i][neighbor.index] = Math.exp(-Math.max(0, neighbor.distance - rho) / sigma)
    }
  }

  const edges = []
  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      const forward = directedWeights[i][j]
      const reverse = directedWeights[j][i]
      const weight = forward + reverse - forward * reverse
      if (weight > 0.01) edges.push({ source: i, target: j, weight })
    }
  }

  const pca = computePCA(matrix)
  const points = pca.points.map(point => point.map(value => value * 0.12))
  const random = seededRandom(73)
  for (let iteration = 0; iteration < 100; iteration++) {
    const learningRate = 0.08 * (1 - iteration / 120)
    for (const edge of edges) {
      const source = points[edge.source]
      const target = points[edge.target]
      const difference = source.map((value, axis) => value - target[axis])
      const distanceSquared = difference.reduce((sum, value) => sum + value * value, 0) + 1e-4
      const attraction = learningRate * edge.weight * 2 / (1 + distanceSquared)
      for (let axis = 0; axis < 3; axis++) {
        const movement = attraction * difference[axis]
        source[axis] -= movement
        target[axis] += movement
      }

      const negative = Math.floor(random() * count)
      if (negative === edge.source || negative === edge.target) continue
      const other = points[negative]
      const repulsionDifference = source.map((value, axis) => value - other[axis])
      const repulsionDistance = repulsionDifference.reduce((sum, value) => sum + value * value, 0) + 1e-3
      const repulsion = learningRate * 0.02 / (repulsionDistance * (1 + repulsionDistance))
      for (let axis = 0; axis < 3; axis++) {
        source[axis] += repulsion * repulsionDifference[axis]
        other[axis] -= repulsion * repulsionDifference[axis]
      }
    }
  }

  return normalizeEmbedding(points)
}

export function projectRows(rows, fields, method) {
  if (rows.length < 2) throw new Error('At least two works are needed for a projection.')
  const matrix = rows.map((row, index) => fields.map(field => {
    const value = Number(row[field])
    if (!Number.isFinite(value)) {
      throw new Error(`Work ${index + 1} has no numeric value for "${field}".`)
    }
    return value
  }))

  if (method === 'scatter') {
    if (fields.length < 2 || fields.length > 3) {
      throw new Error('A scatter plot needs two or three axis features.')
    }
    return { points: computeScatter(matrix) }
  }
  if (method === 'pca') return computePCA(matrix)
  if (method === 'tsne') return { points: computeTSNE(matrix) }
  if (method === 'umap') return { points: computeUMAP(matrix) }
  throw new Error(`Unknown projection method: ${method}`)
}
