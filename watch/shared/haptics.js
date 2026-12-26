import {
  Vibrator,
  VIBRATOR_SCENE_SHORT_STRONG,
  VIBRATOR_SCENE_SHORT_LIGHT,
  VIBRATOR_SCENE_DURATION,
} from '@zos/sensor'
import { HAPTICS } from './config'

// Turn cues you can feel without looking:
//   LEFT  = short-short        RIGHT = one long        U-TURN = short-short-short
//   at the turn the pattern plays twice; ARRIVE = long-long-long
const vib = new Vibrator()
let timers = []

function pulse(mode) {
  vib.stop()
  vib.start({ mode })
}

function play(steps) {
  cancel()
  if (!HAPTICS) return
  let t = 0
  for (const [mode, gapAfter] of steps) {
    timers.push(setTimeout(() => pulse(mode), t))
    t += gapAfter
  }
}

export function cancel() {
  timers.forEach((id) => clearTimeout(id))
  timers = []
  vib.stop()
}

const SHORT = VIBRATOR_SCENE_SHORT_STRONG
const LONG = VIBRATOR_SCENE_DURATION

const PATTERNS = {
  L: [[SHORT, 250], [SHORT, 250]],
  R: [[LONG, 900]],
  U: [[SHORT, 220], [SHORT, 220], [SHORT, 220]],
}

// stage: 'prepare' (~300 m), 'soon' (~100 m), 'now' (at the turn)
export function cue(side, stage) {
  if (stage === 'prepare') return play([[VIBRATOR_SCENE_SHORT_LIGHT, 0]])
  const p = PATTERNS[side] || [[SHORT, 0]]
  if (stage === 'now') {
    const last = p[p.length - 1]
    return play([...p.slice(0, -1), [last[0], last[1] + 400], ...p])
  }
  return play(p)
}

export function arrive() {
  play([[LONG, 900], [LONG, 900], [LONG, 900]])
}
