import { equal, test } from '@yaks/testing'
import { type Doors, type Loads, loads } from './check-loads.ts'

// Files by path: when each was written and what it says of its imports.
let checkout = (files: Record<string, [number, string]>) => {
  let kept: Loads | undefined
  let asked = 0
  let reach = ['a.ts', 'b.ts']
  let doors: Doors = {
    status: (p) => files[p] && [files[p][0], 1],
    said: (p) => Promise.resolve(files[p]?.[1] ?? 'absent'),
    reach: () => (asked++, Promise.resolve(reach)),
    read: () => kept,
    keep: (all) => kept = all,
  }
  return { files, reach, doors, asked: () => asked }
}

let start = async () => {
  let at = checkout({ 'a.ts': [1, "'./b.ts'"], 'b.ts': [1, ''] })
  await loads(['a.ts'], at.doors)
  return at
}

let after = await start()

test('what entries load is kept while each file says its imports as before', async () => {
  after.files['b.ts'] = [2, '']
  equal((await loads(['a.ts'], after.doors)).has('b.ts'), true)
  equal(after.asked(), 1)
})

let changed = await start()

test('a file that imports otherwise is asked of again', async () => {
  changed.files['b.ts'] = [2, "'./c.ts'"]
  changed.reach.push('c.ts')
  equal((await loads(['a.ts'], changed.doors)).has('c.ts'), true)
  equal(changed.asked(), 2)
})

let other = await start()

test('other entries are asked of again', async () => {
  await loads(['b.ts'], other.doors)
  equal(other.asked(), 2)
})
