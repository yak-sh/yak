// Target selection and attack coverage over positions and caller-supplied sizes.
// The game supplies extra aiming reach (including any dash) as metres.
export type Target = {
  eid: string
  down: boolean
  near: number
  body: { x: number; z: number }
}
export type AimOrigin = { x: number; z: number; yaw: number }
export type TargetPoint = { x: number; z: number }
export type TargetWeapon = {
  reach: number
  arc: number
  shot?: string | boolean
}
export type TargetShape = {
  shape: 'one' | 'arc' | 'ring' | 'burst' | 'self'
  far?: number
  arc?: number
}

let off = (me: AimOrigin, m: Target) => {
  let a = Math.atan2(m.body.x - me.x, m.body.z - me.z) - me.yaw
  return Math.abs(Math.atan2(Math.sin(a), Math.cos(a)))
}
let nearest = <M extends Target>(ms: M[]) =>
  ms.reduce<M | null>((b, m) => !b || m.near < b.near ? m : b, null)

/** The nearest target in the shortest available reach. A held target stays
 * until another's score is below 80% of its score. A chosen live target in
 * range wins even behind the origin; a point scores proximity to that point. */
export let aimOf = <M extends Target>(
  mobs: M[],
  me: AimOrigin,
  kit: TargetWeapon,
  size: (m: M) => number,
  held = '',
  extra: number[] = [],
  point?: TargetPoint,
  chosen = '',
): M | null => {
  let reach = (far: number, m: M) =>
    far + (kit.shot ? 0 : 0.7) + kit.reach + size(m)
  let explicit = mobs.find((m) => m.eid == chosen && !m.down)
  if (
    explicit &&
    [0, ...extra].some((far) => explicit.near <= reach(far, explicit))
  ) {
    return explicit
  }
  let before = mobs.filter((m) => !m.down && (point || off(me, m) <= 1.9))
  let fars = [0, ...extra].sort((a, b) => a - b)
  let far = fars.find((f) => before.some((m) => m.near <= reach(f, m)))
  if (far == null) return null
  let can = before.filter((m) => m.near <= reach(far, m))
  let score = (m: M) =>
    point
      ? Math.hypot(m.body.x - point.x, m.body.z - point.z) + m.near * 0.15
      : m.near
  let best = can.reduce((a, b) => score(a) < score(b) ? a : b)
  let was = can.find((m) => m.eid == held)
  return was && score(best) >= score(was) * 0.8 ? was : best
}

/** Live targets covered by an attack. Size is the target's full width, in
 * metres; one-target shots have extra range slack, and shooting arcs use an
 * arm's 1.4-metre reach rather than the weapon's shooting range. */
export let takenBy = <M extends Target>(
  a: TargetShape,
  mobs: M[],
  me: AimOrigin,
  kit: TargetWeapon,
  size: (m: M) => number,
  aimed: M | null,
  point?: TargetPoint,
): M[] => {
  let live = mobs.filter((m) => !m.down)
  let far = a.far ?? 0
  let reach = (m: M) =>
    (kit.shot && a.shape == 'arc' ? 1.4 : kit.reach) + far + size(m) * 0.5
  if (a.shape == 'one') {
    let m = aimed && live.find((m) => m.eid == aimed.eid)
    if (!aimed && point) {
      let dx = point.x - me.x, dz = point.z - me.z
      let d = Math.hypot(dx, dz)
      m = nearest(live.filter((m) => {
        let x = m.body.x - me.x, z = m.body.z - me.z
        let along = d ? (x * dx + z * dz) / d : 0
        let across = d ? Math.abs(x * dz - z * dx) / d : m.near
        return along >= 0 && along <= d + size(m) * 0.5 &&
          across <= size(m) * 0.5 && m.near <= reach(m)
      }))
    }
    let slack = kit.shot && m ? size(m) + 1 : 0.8
    return m && m.near <= reach(m) + slack ? [m] : []
  }
  if (a.shape == 'arc') {
    return live.filter((m) =>
      m.near <= reach(m) && (off(me, m) <= (a.arc ?? kit.arc) || m.near <= 1)
    )
  }
  if (a.shape == 'ring') {
    return live.filter((m) => m.near <= far + size(m) * 0.5)
  }
  if (a.shape == 'burst' && (aimed || point)) {
    let c = aimed?.body ?? point!
    return live.filter((m) =>
      Math.hypot(m.body.x - c.x, m.body.z - c.z) <= far + size(m) * 0.5
    )
  }
  return []
}

/** One short stride of a body, or null where the world stops it. The caller's
 * collision decides, and carries height on its own point. */
export type Stride<P extends TargetPoint> = (at: P, to: TargetPoint) => P | null

/** Move straight toward a point, at most `most` metres, stopping at the last
 * place the body fits. Strides are at most 0.25 metres, so a wall thicker than
 * that is never jumped. A return to an anchor is this move. */
export let slid = <P extends TargetPoint>(
  from: P,
  to: TargetPoint,
  stride: Stride<P>,
  most = Infinity,
): P => {
  let dx = to.x - from.x, dz = to.z - from.z
  let d = Math.hypot(dx, dz)
  let share = d ? Math.min(1, Math.max(0, most) / d) : 0
  let n = Math.ceil(d * share / 0.25)
  let at = from
  for (let i = 1; i <= n; i++) {
    let k = share * i / n
    let next = stride(at, { x: from.x + dx * k, z: from.z + dz * k })
    if (!next) return at
    at = next
  }
  return at
}

/** Dash the way the body faces for `metres`, or to a chosen point no farther
 * than that. */
export let dashed = <P extends AimOrigin>(
  me: P,
  metres: number,
  stride: Stride<P>,
  point?: TargetPoint,
): P =>
  slid(
    me,
    point ?? {
      x: me.x + Math.sin(me.yaw) * metres,
      z: me.z + Math.cos(me.yaw) * metres,
    },
    stride,
    metres,
  )

/** Pull a body at most `metres` toward a point, leaving it `gap` metres short.
 * One already inside the gap stays where it is. */
export let pulled = <P extends TargetPoint>(
  body: P,
  to: TargetPoint,
  gap: number,
  metres: number,
  stride: Stride<P>,
): P => {
  let d = Math.hypot(to.x - body.x, to.z - body.z)
  return slid(body, to, stride, Math.min(metres, d - gap))
}

/** Ground struck within `wide` metres of a line. A burst's ends are equal. */
export type Zone = { from: TargetPoint; to: TargetPoint; wide: number }

let nearestOn = ({ from, to }: Zone, p: TargetPoint): TargetPoint => {
  let dx = to.x - from.x, dz = to.z - from.z
  let len = dx * dx + dz * dz
  let k = len ? ((p.x - from.x) * dx + (p.z - from.z) * dz) / len : 0
  k = Math.min(1, Math.max(0, k))
  return { x: from.x + dx * k, z: from.z + dz * k }
}

/** Live targets a cast's zones strike, each once however many zones overlap on
 * it. `open` says whether a blow at that nearest point of a zone reaches the
 * target, so a wall shields it. Size is the target's full width. */
export let crossed = <M extends Target>(
  zones: Zone[],
  mobs: M[],
  size: (m: M) => number,
  open: (from: TargetPoint, m: M) => boolean,
): M[] =>
  mobs.filter((m) =>
    !m.down && zones.some((zone) => {
      let p = nearestOn(zone, m.body)
      return Math.hypot(m.body.x - p.x, m.body.z - p.z) <=
          zone.wide + size(m) * 0.5 && open(p, m)
    })
  )
