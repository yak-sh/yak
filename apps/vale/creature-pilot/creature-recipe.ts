import type { Box } from '@yaks/voxel/boxes'
import type { Rig } from '@yaks/voxel/three'

/** A grounded, unjointed gel: infer from the rig, not the kind or its name. */
export function isGel(rig: Rig) {
  return rig.gait === 'hop' && rig.fall === 'flatten' &&
    rig.parts.length === 1 &&
    !rig.parts[0].parent && !rig.parts[0].move && rig.parts[0].boxes.length > 0
}

/** Recut the single mass using its own measurements and palette. Keeping
 * this pure lets callers share one cut per recipe across all actors. */
export function gelRecipe(rig: Rig): Rig {
  if (!isGel(rig)) return rig
  const p = rig.parts[0]
  const source = p.boxes.reduce((a, b) => volume(a) >= volume(b) ? a : b)
  const [[x, y, z], [w, h, d], base] = source
  if (!(w > 0 && h > 0 && d > 0)) return rig
  const cap =
    p.boxes.find((b) => b !== source && b[0][1] > y + h * 0.65)?.[2] ?? base
  const bud = p.boxes.find((b) => b[0][1] >= y + h)?.[2] ?? cap
  const cx = x + w / 2, cz = z + d / 2
  const boxes: Box[] = []
  const box = (
    ox: number,
    oy: number,
    oz: number,
    bw: number,
    bh: number,
    bd: number,
    color: number,
    round: number,
  ) => {
    boxes.push([
      [cx + ox * w, y + oy * h, cz + oz * d],
      [bw * w, bh * h, bd * d],
      color,
      Math.min(w, h, d) * round,
    ])
  }
  box(-0.57, 0, -0.52, 1.14, 0.59, 1.04, base, 0.27)
  box(-0.46, 0.33, -0.45, 0.92, 0.35, 0.88, cap, 0.17)
  box(-0.38, 0.53, -0.30, 0.26, 0.32, 0.25, cap, 0.11)
  box(-0.35, 0.73, -0.29, 0.20, 0.20, 0.21, bud, 0.08)
  box(0.10, 0.52, -0.24, 0.30, 0.42, 0.27, cap, 0.11)
  box(0.14, 0.78, -0.23, 0.23, 0.21, 0.24, bud, 0.08)
  box(-0.09, 0.49, 0.16, 0.18, 0.26, 0.19, cap, 0.07)
  for (const eye of [-0.31, 0.11]) {
    box(eye, 0.24, 0.475, 0.20, 0.23, 0.076, 0xfff3cb, 0.035)
    box(eye + 0.063, 0.27, 0.535, 0.095, 0.132, 0.045, 0x242039, 0.022)
    box(eye + 0.073, 0.356, 0.571, 0.036, 0.044, 0.022, 0xfff6df, 0.009)
  }
  box(-0.09, 0.14, 0.50, 0.18, 0.052, 0.06, 0x603d55, 0.023)
  return { ...rig, parts: [{ ...p, cell: Math.min(w, h, d) / 15, boxes }] }
}

function volume(b: Box) {
  return b[1][0] * b[1][1] * b[1][2]
}
