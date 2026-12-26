// Manoeuvre arrows drawn on a canvas. Shapes are in unit coordinates
// (y down, -1..1) and scaled to `size`.

const TURN_ANGLE = {
  S: 0, START: 0,
  SR: 45, KR: 35, R: 90, HR: 125,
  SL: -45, KL: -35, L: -90, HL: -125,
  RB: 0, RBX: 45,
}

function unitPath(kind) {
  if (kind === 'UR' || kind === 'UL') {
    // India drives on the left, so U-turns usually go to the right.
    const d = kind === 'UR' ? 1 : -1
    const pts = [[-0.4 * d, 0.95], [-0.4 * d, -0.25]]
    for (let a = 180; a >= 0; a -= 30) {
      const r = (a * Math.PI) / 180
      pts.push([0.4 * Math.cos(r) * d, -0.25 - 0.4 * Math.sin(r)])
    }
    pts.push([0.4 * d, 0.45])
    return pts
  }
  const a = ((TURN_ANGLE[kind] || 0) * Math.PI) / 180
  const sharp = kind === 'HL' || kind === 'HR'
  const bend = [0, sharp ? -0.2 : 0.1]
  const len = kind === 'S' || kind === 'START' ? 0.95 : sharp ? 1.0 : 0.8
  return [[0, 0.95], bend, [bend[0] + Math.sin(a) * len, bend[1] - Math.cos(a) * len]]
}

function line(c, a, b, color, w) {
  c.drawLine({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, color, line_width: w })
}

export function drawManeuver(c, cx, cy, size, kind, color = 0xffffff) {
  if (kind === 'ARRIVE') {
    c.drawCircle({ center_x: cx, center_y: cy, radius: Math.round(size * 0.75), color })
    c.drawCircle({ center_x: cx, center_y: cy, radius: Math.round(size * 0.5), color: 0x000000 })
    c.drawCircle({ center_x: cx, center_y: cy, radius: Math.round(size * 0.27), color })
    return
  }

  const lw = Math.max(3, Math.round(size * 0.28))
  const pts = unitPath(kind).map(([x, y]) => ({ x: Math.round(cx + x * size), y: Math.round(cy + y * size) }))

  if (kind === 'RB' || kind === 'RBX') {
    c.setPaint({ color, line_width: Math.max(2, Math.round(lw / 2)) })
    c.strokeCircle({ center_x: cx, center_y: Math.round(cy + size * 0.1), radius: Math.round(size * 0.45), color })
  }

  c.setPaint({ color, line_width: lw })
  // stop the shaft short of the tip so the head stays sharp
  const tip = pts[pts.length - 1]
  const prev = pts[pts.length - 2]
  const dx = tip.x - prev.x
  const dy = tip.y - prev.y
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const head = size * 0.55
  const shaftEnd = { x: Math.round(tip.x - ux * head * 0.8), y: Math.round(tip.y - uy * head * 0.8) }

  for (let i = 1; i < pts.length - 1; i++) {
    line(c, pts[i - 1], pts[i], color, lw)
    c.drawCircle({ center_x: pts[i].x, center_y: pts[i].y, radius: Math.round(lw / 2), color })
  }
  line(c, prev, shaftEnd, color, lw)

  // arrow head
  const px = -uy
  const py = ux
  c.drawPoly({
    data_array: [
      { x: tip.x, y: tip.y },
      { x: Math.round(tip.x - ux * head + px * head * 0.6), y: Math.round(tip.y - uy * head + py * head * 0.6) },
      { x: Math.round(tip.x - ux * head - px * head * 0.6), y: Math.round(tip.y - uy * head - py * head * 0.6) },
    ],
    color,
  })
}

// Compass-style pointer rotated by angleDeg (0 = straight up / ahead).
export function drawPointer(c, cx, cy, size, angleDeg, color = 0xffb020) {
  const a = (angleDeg * Math.PI) / 180
  const cos = Math.cos(a)
  const sin = Math.sin(a)
  const pt = (x, y) => ({ x: Math.round(cx + (x * cos - y * sin) * size), y: Math.round(cy + (x * sin + y * cos) * size) })
  c.drawPoly({ data_array: [pt(0, -1.1), pt(0.75, 0.85), pt(0, 0.4), pt(-0.75, 0.85)], color })
}
