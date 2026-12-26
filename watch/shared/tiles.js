import { readFileSync, writeFileSync, rmSync } from '@zos/fs'
import { LocalStorage } from '@zos/storage'
import { decodeRoads, decodeAreas } from './roads'

// Offline road tiles: 0.01° cells (~1.1 km), one JSON file per tile in the
// app's /data folder, same packet format as the server's /roads corridor.
export const CELL = 0.01
const INDEX_KEY = 'offline_index'
const store = new LocalStorage()

const fileOf = (i, j) => `tile_${i}_${j}.json`
export const cellOf = (lat, lon) => [Math.floor(lat / CELL), Math.floor(lon / CELL)]

// { [regionId]: { tiles: [[i, j], ...], bytes, at } }
export function getIndex() {
  try {
    return JSON.parse(store.getItem(INDEX_KEY, '{}')) || {}
  } catch (e) {
    return {}
  }
}

export function setRegion(id, entry) {
  const idx = getIndex()
  if (entry) idx[id] = entry
  else delete idx[id]
  store.setItem(INDEX_KEY, JSON.stringify(idx))
}

export function saveTile(t) {
  writeFileSync({ path: fileOf(t.i, t.j), data: JSON.stringify(t), options: { encoding: 'utf8' } })
}

export function readTile(i, j) {
  try {
    const s = readFileSync({ path: fileOf(i, j), options: { encoding: 'utf8' } })
    return s ? JSON.parse(s) : null
  } catch (e) {
    return null
  }
}

// Delete a region's tiles, except ones another downloaded region also uses.
export function deleteRegion(id) {
  const idx = getIndex()
  const mine = (idx[id] && idx[id].tiles) || []
  const keep = new Set()
  for (const [rid, r] of Object.entries(idx)) if (rid !== id) for (const [i, j] of r.tiles) keep.add(`${i}_${j}`)
  for (const [i, j] of mine) {
    if (keep.has(`${i}_${j}`)) continue
    try {
      rmSync({ path: fileOf(i, j) })
    } catch (e) {}
  }
  setRegion(id, null)
}

// Roads from stored tiles around the rider, in the route's local metres.
// Loads at most `perStep` tiles per update so a frame never stalls for long.
export function createTileLayer() {
  const avail = new Set()
  for (const r of Object.values(getIndex())) for (const [i, j] of r.tiles) avail.add(`${i}_${j}`)
  const loaded = new Map() // key -> { roads, areas }
  let flat = []
  let flatAreas = []
  let frameRoute = null
  let here = null

  function rebuild() {
    flat = []
    flatAreas = []
    for (const t of loaded.values()) {
      for (const r of t.roads) flat.push(r)
      for (const a of t.areas) flatAreas.push(a)
    }
  }

  return {
    get available() {
      return avail.size > 0
    },
    // true when the rider's own cell is downloaded (tiles then replace the
    // smaller route corridor)
    get coversHere() {
      return !!here && avail.has(here)
    },
    get roads() {
      return flat
    },
    get areas() {
      return flatAreas
    },
    update(lat, lon, route, perStep = 2) {
      if (!avail.size) return false
      if (route !== frameRoute) {
        // new route = new local frame: decode again
        loaded.clear()
        frameRoute = route
      }
      const [ci, cj] = cellOf(lat, lon)
      here = `${ci}_${cj}`
      let changed = false
      // drop tiles more than 2 cells away
      for (const k of loaded.keys()) {
        const [i, j] = k.split('_').map(Number)
        if (Math.abs(i - ci) > 2 || Math.abs(j - cj) > 2) {
          loaded.delete(k)
          changed = true
        }
      }
      // load the 3x3 block around the rider, own cell first
      let budget = perStep
      const order = [[0, 0], [0, 1], [1, 0], [0, -1], [-1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]]
      for (const [di, dj] of order) {
        if (budget <= 0) break
        const k = `${ci + di}_${cj + dj}`
        if (loaded.has(k) || !avail.has(k)) continue
        const t = readTile(ci + di, cj + dj)
        loaded.set(k, t ? { roads: decodeRoads(t, route), areas: decodeAreas(t, route) } : { roads: [], areas: [] })
        budget--
        changed = true
      }
      if (changed) rebuild()
      return changed
    },
  }
}
