/** Render-only pose. Swing progress and contact come from the caller's fight. */
export type CreaturePose = {
  tell: number
  contact: number
  recover: number
  impact: number
}
const unit = (n: number) => Math.max(0, Math.min(1, n))
const smooth = (n: number) => n * n * (3 - 2 * n)

export function creaturePose(
  out: CreaturePose,
  swing: number,
  contact: number,
  hitMs: number,
) {
  out.tell = out.contact = out.recover = 0
  out.impact = (1 - unit(hitMs / 270)) ** 2
  if (swing < 0 || swing > 1) return
  const peak = Math.max(0.01, Math.min(0.99, contact))
  if (swing < peak) {
    const u = swing / peak
    out.tell = smooth(unit(u / 0.58)) * (1 - smooth(unit((u - 0.58) / 0.42)))
    out.contact = smooth(unit((u - 0.58) / 0.42))
  } else {
    const u = (swing - peak) / (1 - peak)
    out.contact = 1 - smooth(unit(u / 0.45))
    out.recover = Math.sin(Math.PI * u) * smooth(unit(u / 0.45))
  }
}
