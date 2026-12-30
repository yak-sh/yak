import { equal, test, throws } from '@yaks/testing'
import { syncing, watchWith } from './content-trim-watch.ts'

let rig = () => {
  let ms = 0, sync: string | undefined, wal = 0, healthy = true, hold = true
  let waits = 0, said: string[] = []
  let guard = watchWith({
    now: () => ms,
    read: () => ({ sync, wal, hold }),
    probe: () => Promise.resolve(healthy),
    wait: (ms) => {
      step(ms)
      if (++waits == 2) sync = undefined
      return Promise.resolve()
    },
    tell: (words) => said.push(words),
  })
  let step = (by: number) => ms += by
  return {
    guard,
    step,
    said,
    pool: (s: string) => sync = s,
    log: (mb: number) => wal = mb * 2 ** 20,
    slow: () => healthy = false,
    release: () => hold = false,
  }
}

test('reads the active ZFS transaction group, not a completed sync', () => {
  let head = 'txg birth state ndirty\n'
  equal(syncing(`${head}1 0 C 0\n2 0 S 0\n3 0 O 0\n`), '2')
  equal(syncing(`${head}1 0 C 0\n2 0 O 0\n`), undefined)
  throws(() => syncing(''))
})

test('pauses for a five-second sync and resumes after it ends', async () => {
  let r = rig()
  r.pool('42')
  equal(await r.guard(), true)
  r.step(4999)
  equal([await r.guard(), r.said], [true, []])
  r.step(250)
  equal(await r.guard(), true)
  equal(r.said, [
    'pause: pool sync 42 is still running after 5 s',
    'resume: the long pool sync ended',
  ])
})

test('stops for persistent WAL growth, a slow command, or a missing hold', async () => {
  let r = rig()
  for (let size of [64, 65, 66]) {
    r.log(size)
    equal(await r.guard(), true)
    r.step(1000)
  }
  r.log(67)
  equal(await r.guard(), false)
  equal(r.said, ['stop: write-ahead log keeps growing'])
  r.log(1)
  equal(await r.guard(), false)
  let s = rig()
  equal(await s.guard(), true)
  s.slow()
  s.step(10_000)
  equal(await s.guard(), false)
  equal(s.said, ['stop: a box command failed or took over 1 s'])
  let h = rig()
  h.release()
  equal(await h.guard(), false)
  equal(h.said, ['stop: the database hold is absent'])
})
