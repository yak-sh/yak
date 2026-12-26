import { equal, test, throws } from '@yaks/testing'
import { generateIdentity, identityToRecipient } from 'age-encryption'
import { backup, type Destination, recover, type Root } from './mod.ts'

let identity = await generateIdentity()
let recipient = await identityToRecipient(identity)
let day = 86400000, start = Date.parse('2026-01-01')
let fixture = () => {
  let held = new Map<string, Uint8Array>(), root!: Root
  let destination: Destination = {
    put: (name, body) => {
      held.set(name, body)
      return Promise.resolve(name)
    },
    get: (name, version) => {
      let body = held.get(version)
      if (!body || name != version) {
        return Promise.reject(new Error('missing version'))
      }
      return Promise.resolve(body)
    },
  }
  let night = async (text: string, expires: number) => {
    let names = new Set(held.keys())
    await backup(
      {
        id: 'fixture',
        compatibility: '1',
        entries: (async function* () {
          yield { name: 'first', open: () => new Blob(['first']).stream() }
          yield { name: 'last', open: () => new Blob([text]).stream() }
        })(),
      },
      destination,
      { record: (r) => Promise.resolve(void (root = r)) },
      [recipient],
      {
        clock: { now: () => start },
        expiresAt: new Date(start + expires * day).toISOString(),
      },
    )
    let part = [...held.keys()].filter((name) => !names.has(name))[1]
    let selected = root
    return {
      root: selected,
      anchor: { read: () => Promise.resolve(selected) },
      part,
    }
  }
  return { held, destination, night }
}

for (let fault of ['corrupt', 'missing', 'expired']) {
  test(`fall back to an independently anchored night after a ${fault} night`, async () => {
    let f = fixture()
    let good = await f.night('good', 12),
      bad = await f.night('bad', fault == 'expired' ? 1 : 12)
    if (fault == 'corrupt') f.held.get(bad.part)![0] ^= 1
    if (fault == 'missing') f.held.delete(bad.part)
    let discarded = 0, reasons = 0
    let got = await recover(
      {
        candidates: [bad, good],
        source: 'fixture',
        compatibility: '1',
        destination: f.destination,
        now: () => start + 2 * day,
      },
      identity,
      () =>
        Promise.resolve({
          async stage(copy) {
            let staged: string[] = []
            for await (let entry of copy.entries) {
              staged.push(await new Response(entry.body).text())
            }
            return staged
          },
          discard: () => Promise.resolve(void discarded++),
        }),
      () => reasons++,
    )
    equal(got.value, ['first', 'good'])
    equal([reasons, discarded], [1, fault == 'expired' ? 0 : 1])
  })
}

test('an attempt cannot report success before consuming the inventory', async () => {
  let f = fixture(), one = await f.night('unchecked', 12)
  await throws(() =>
    recover(
      {
        candidates: [one],
        source: 'fixture',
        compatibility: '1',
        destination: f.destination,
        now: () => start,
      },
      identity,
      () =>
        Promise.resolve({
          stage: () => Promise.resolve(true),
          discard: () => Promise.resolve(),
        }),
    ), 'no complete')
})
