import { equal, test } from '@yaks/testing'
import {
  aimOf,
  crossed,
  dashed,
  pulled,
  slid,
  takenBy,
  type Target,
  type TargetPoint,
} from './targeting.ts'

let at = (eid: string, x: number, z: number, width = 1, down = false) => ({
  eid,
  near: Math.hypot(x, z),
  body: { x, z },
  width,
  down,
})
let size = (m: ReturnType<typeof at>) => m.width
let me = { x: 0, z: 0, yaw: 0 }
let blade = { reach: 1.4, arc: 1.5 }
let bow = { reach: 12, arc: 1.5, shot: true }
let ids = (ms: Target[]) => ms.map((m) => m.eid)

test('aim uses live forward targets, caller sizes and shortest available reach', () => {
  let near = at('near', 0, 2), far = at('far', 0, 6)
  equal(aimOf([at('behind', 0, -1), far, near], me, blade, size), near)
  equal(aimOf([far], me, blade, size), null)
  equal(aimOf([far], me, blade, size, '', [4]), far)
  // The larger body is reachable by the blade, before the nearer one
  // requiring the extra reach of an ability.
  let hen = at('hen', 0, 3.2, 0.2), ox = at('ox', 1, 3.7, 2)
  equal(aimOf([hen, ox], me, blade, size, '', [4]), ox)
  equal(aimOf([at('down', 0, 1, 1, true)], me, bow, size), null)
})

test('aim holds a comparable target, scores a point and honours a chosen live target', () => {
  let a = at('a', 0, 3), b = at('b', 1, 2.6)
  equal(aimOf([a, b], me, bow, size), b)
  equal(aimOf([a, b], me, bow, size, 'a'), a)
  let close = at('b', 0, 1.5)
  equal(aimOf([a, close], me, bow, size, 'a'), close)
  let behind = at('behind', 0, -2)
  equal(aimOf([a, behind], me, bow, size, '', [], undefined, 'behind'), behind)
  let mouse = at('mouse', 4, 2), point = { x: 4, z: 2 }
  equal(aimOf([a, mouse], me, bow, size, '', [], point), mouse)
  equal(aimOf([a, mouse], me, bow, size, '', [], point, 'a'), a)
  equal(
    aimOf([{ ...a, down: true }, mouse], me, bow, size, '', [], point, 'a'),
    mouse,
  )
  equal(
    aimOf([at('far', 0, 30), mouse], me, bow, size, '', [], point, 'far'),
    mouse,
  )
})

test('attack shapes cover live targets using widths, angular limits and burst centres', () => {
  let ahead = at('ahead', 0, 2), side = at('side', 2, 0.5)
  let behind = at('behind', 0, -2), far = at('far', 0, 9)
  let mobs = [ahead, side, behind, far, at('down', 0, 1, 1, true)]
  equal(ids(takenBy({ shape: 'arc', far: 1 }, mobs, me, blade, size, ahead)), [
    'ahead',
    'side',
  ])
  equal(ids(takenBy({ shape: 'ring', far: 2 }, mobs, me, blade, size, ahead)), [
    'ahead',
    'side',
    'behind',
  ])
  equal(
    ids(takenBy({ shape: 'burst', far: 1 }, mobs, me, blade, size, ahead)),
    ['ahead'],
  )
  equal(
    ids(
      takenBy(
        { shape: 'burst', far: 1 },
        mobs,
        me,
        blade,
        size,
        null,
        far.body,
      ),
    ),
    ['far'],
  )
  equal(takenBy({ shape: 'burst', far: 1 }, mobs, me, blade, size, null), [])
  equal(takenBy({ shape: 'self' }, mobs, me, blade, size, ahead), [])
  // Shooting arcs sweep at arm's length, not the bow's full range.
  equal(ids(takenBy({ shape: 'arc', far: 1 }, mobs, me, bow, size, ahead)), [
    'ahead',
    'side',
  ])
  equal(takenBy({ shape: 'arc', arc: 0.1 }, [side], me, blade, size, null), [])
  let touching = at('touching', 0, -0.8)
  equal(
    takenBy({ shape: 'arc', arc: 0.1 }, [touching], me, blade, size, null),
    [touching],
  )
})

test('one-target attack supports aimed range slack and a point-directed corridor', () => {
  let aimed = at('aimed', 0, 2.6), beyond = at('beyond', 0, 4)
  let one = { shape: 'one' as const }
  equal(takenBy(one, [aimed], me, blade, size, aimed), [aimed])
  equal(takenBy(one, [beyond], me, blade, size, beyond), [])
  equal(
    takenBy(one, [at('edge', 0, 14.5)], me, bow, size, at('edge', 0, 14.5))
      .length,
    1,
  )
  let near = at('near', 0.1, 1.5), miss = at('miss', 0.7, 1)
  equal(
    takenBy(
      one,
      [miss, aimed, near, at('back', 0, -1)],
      me,
      blade,
      size,
      null,
      { x: 0, z: 2 },
    ),
    [near],
  )
  equal(
    takenBy(one, [{ ...aimed, down: true }, near], me, blade, size, aimed, {
      x: 0,
      z: 2,
    }),
    [],
  )
  let wide = at('wide', 0.7, 1, 2)
  equal(takenBy(one, [wide], me, blade, size, null, { x: 0, z: 2 }), [wide])
  equal(takenBy(one, [near], me, blade, size, null, { x: 0, z: 0 }), [])
})

// A wall across x, 0.3 metres thick from z = 3, that no stride may enter.
let free = (p: TargetPoint) => p.z < 3 || p.z > 3.3
let stride = <P extends TargetPoint>(at: P, to: TargetPoint): P | null =>
  free(to) ? { ...at, ...to } : null
let anywhere = <P extends TargetPoint>(at: P, to: TargetPoint): P => ({
  ...at,
  ...to,
})
let near = (p: TargetPoint, x: number, z: number) =>
  equal([p.x, p.z].map((n) => Math.round(n * 1e6) / 1e6), [x, z])

test('a dash goes its length, to a nearer point, and no farther', () => {
  near(dashed(me, 2, stride), 0, 2)
  near(dashed({ ...me, yaw: Math.PI / 2 }, 2, stride), 2, 0)
  near(dashed(me, 2, stride, { x: 0, z: 1.1 }), 0, 1.1)
  near(dashed(me, 2, stride, { x: 0, z: -9 }), 0, -2)
  equal(dashed(me, 0, stride), me)
  equal(dashed(me, 2, stride, me), me)
})

test('a wall stops a dash, a pull and a return on the near side', () => {
  near(dashed(me, 8, stride), 0, 2.75)
  near(dashed(me, 8, anywhere), 0, 8)
  near(pulled({ x: 0, z: 5 }, me, 1, 9, stride), 0, 3.5)
  near(slid({ x: 0, z: 5 }, me, stride), 0, 3.5)
})

test('a move carries the height its strides find', () => {
  let climb = (at: { x: number; y: number; z: number }, to: TargetPoint) => ({
    ...to,
    y: at.y + 0.1,
  })
  let up = slid({ x: 0, y: 0, z: 0 }, { x: 1, z: 0 }, climb)
  equal(Math.round(up.y * 10), 4)
})

test('a pull is bounded, leaves the gap, and never pushes away', () => {
  near(pulled({ x: 8, z: 0 }, me, 1, 3, stride), 5, 0)
  near(pulled({ x: -3, z: 0 }, me, 1, 9, stride), -1, 0)
  let close = { x: 0.5, z: 0 }
  equal(pulled(close, me, 1, 9, stride), close)
})

test('a segment hits by body width along its length and round its ends', () => {
  let line = { from: { x: 0, z: 0 }, to: { x: 0, z: 6 }, wide: 1 }
  let mobs = [
    at('on', 0, 3),
    at('beside', 1.5, 3),
    at('wide', 1.9, 3, 2),
    at('clear', 1.6, 3),
    at('end', 0, 7.5),
    at('past', 0, 7.6),
    at('down', 0, 2, 1, true),
  ]
  equal(ids(crossed([line], mobs, size, () => true)), [
    'on',
    'beside',
    'wide',
    'end',
  ])
})

test('overlapping zones hit a target once and a wall shields it', () => {
  let burst = (x: number) => ({ from: { x, z: 2 }, to: { x, z: 2 }, wide: 2 })
  let zones = [burst(0), burst(1)]
  let mobs = [at('both', 0.5, 2), at('second', 3, 2), at('walled', 0.5, 3.5)]
  equal(ids(crossed(zones, mobs, size, () => true)), [
    'both',
    'second',
    'walled',
  ])
  let open = (from: TargetPoint, m: Target) => {
    let end = slid(from, m.body, stride)
    return Math.hypot(end.x - m.body.x, end.z - m.body.z) < 1e-6
  }
  equal(ids(crossed(zones, mobs, size, open)), ['both', 'second'])
  equal(crossed([], mobs, size, open), [])
})
