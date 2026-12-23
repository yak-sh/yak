import { equal, test } from '@yaks/testing'
import { sweeping, type Swept } from './sweep.ts'

let serving = { serves: 'app', stage: 'active', verified: 'then' }
let waiting = { serves: 'app', stage: 'pending', verification: {} }

// One hostname of each kind a sweep meets.
let hosts: Swept[] = [
  { name: 'live.com', ...serving },
  { name: 'old.com', serves: 'app', stage: 'active' },
  { name: 'new.com', ...waiting },
  { name: 'stuck.com', ...waiting, stage: 'error' },
  { name: 'unproven.com', ...serving, verified: null, verification: {} },
  { name: 'detached.com', ...waiting, serves: null },
  { name: 'trashed.com', ...waiting, trashed: {} },
  { name: 'moving.com', ...waiting },
  { name: 'www.moving.com', ...waiting },
  { name: 'moved.com', ...waiting, verified: 'then' },
  { name: 'gone.com', ...waiting },
]

// The names a sweep looks at, and the ones whose look failed. `gone.com` is
// detached while it runs; `new.com` cannot be looked at.
let swept = async (effect: 'sweep_waiting_domains' | 'sweep_live_domains') => {
  let looked: string[] = [], failed: string[] = []
  await sweeping({
    hosts: () => Promise.resolve(hosts),
    zones: () => Promise.resolve(['moving.com', 'moved.com']),
    standing: (name) => Promise.resolve(name == 'gone.com' ? null : name),
    look: (name) => {
      if (name == 'new.com') return Promise.reject(new Error('no answer'))
      looked.push(name)
      return Promise.resolve()
    },
    failed: (_error, name) => failed.push(name),
  })[effect]()
  return { looked, failed }
}

test('the hostnames waiting to be live are looked at, past one that fails', async () => {
  equal(await swept('sweep_waiting_domains'), {
    looked: ['stuck.com', 'unproven.com', 'moved.com'],
    failed: ['new.com'],
  })
})

test('the live hostnames are looked at', async () => {
  equal(await swept('sweep_live_domains'), {
    looked: ['live.com', 'old.com'],
    failed: [],
  })
})
