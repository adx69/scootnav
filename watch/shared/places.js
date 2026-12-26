import { distanceM } from './geo'

// Saved places. Approximate points are fine: the router snaps to the road.
// Add your own (hostel, home in Patna, …) here for now; a phone-side way to
// add places comes later.
export const PLACES = [
  { name: 'SRM main gate', lat: 12.8231, lon: 80.0444, region: 'chennai' },
  { name: 'Guduvanchery', lat: 12.8454, lon: 80.0611, region: 'chennai' },
  { name: 'Tambaram station', lat: 12.9249, lon: 80.1178, region: 'chennai' },
  { name: 'Patna Junction', lat: 25.6029, lon: 85.137, region: 'patna' },
  { name: 'Gandhi Maidan', lat: 25.6195, lon: 85.1446, region: 'patna' },
]

// Where a simulated ride starts: the nearest saved place that's more than
// 1.5 km from the destination (and within 40 km), else a point 3 km south.
export function simStartFor(dest) {
  let best = null
  let bestD = Infinity
  for (const p of PLACES) {
    const d = distanceM(p, dest)
    if (d > 1500 && d < 40000 && d < bestD) {
      best = p
      bestD = d
    }
  }
  return best || { name: '3 km south', lat: dest.lat - 0.027, lon: dest.lon }
}
