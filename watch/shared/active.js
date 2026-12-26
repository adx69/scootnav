import { readFileSync, writeFileSync, rmSync } from '@zos/fs'

// The ride in progress, saved on the watch so it can be resumed without
// network if the app closes mid-ride: { dest, mode, packet, roads, startedAt, savedAt }
const FILE = 'active_ride.json'
const MAX_AGE_MS = 4 * 3600 * 1000

export function saveActive(ride) {
  try {
    writeFileSync({ path: FILE, data: JSON.stringify({ ...ride, savedAt: Date.now() }), options: { encoding: 'utf8' } })
  } catch (e) {}
}

export function loadActive() {
  try {
    const s = readFileSync({ path: FILE, options: { encoding: 'utf8' } })
    const ride = s ? JSON.parse(s) : null
    return ride && ride.packet && Date.now() - ride.savedAt < MAX_AGE_MS ? ride : null
  } catch (e) {
    return null
  }
}

export function clearActive() {
  try {
    rmSync({ path: FILE })
  } catch (e) {}
}
