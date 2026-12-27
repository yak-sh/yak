// The Purger's pacing (purge.ts `purger`): purges spend Cloudflare's bucket,
// wait a token out when it is empty, and carry every tag owed meanwhile.
import { clock, test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import {
  purge,
  Purger,
  purger,
  type Purgers,
  quota,
  SPREAD,
  Unpurged,
} from './purge.ts'
import { durable } from '../durable-object/testing.ts'

// A Site that refuses the purges `refuses` names (by count) for rate, on a
// clock that moves only when the purger waits and as each purge is
// acknowledged, `ack` past its send. Every purge is held in flight until `go`,
// and `flying` settles once the first one is.
let site = (refuses: number[] = [], ack = 0) => {
  let t = 0, sent: { at: number; tags: string[] }[] = []
  let held = Promise.withResolvers<void>()
  let flying = Promise.withResolvers<void>()
  let purge = purger(
    {
      purge: async (tags) => {
        let refused = refuses.includes(sent.length)
        sent.push({ at: t, tags })
        flying.resolve()
        await held.promise
        t += ack
        return (refused
          ? {
            success: false,
            errors: [{ code: 1134, message: 'rate limit reached' }],
          }
          : { success: true, errors: [] })
      },
    },
    (ms) => Promise.resolve(void (t += ms)),
    () => t,
  )
  return {
    purge,
    sent,
    go: () => held.resolve(),
    flying: flying.promise,
    now: () => t,
  }
}

test('a full bucket purges at once, and an empty one waits a token', async () => {
  let { purge, sent, go } = site()
  go()
  for (let i = 0; i < 26; i++) await purge([`app:${i}`])
  assertEquals(sent.slice(24).map((s) => s.at), [0, 12_000])
})

test('a writer hears when its purge waits for the bucket, and one sent at once hears nothing', async () => {
  let { purge, go } = site()
  go()
  let told: string[] = []
  let held = (name: string) => () => told.push(name)
  for (let i = 0; i < 25; i++) await purge([`app:${i}`], false, held('full'))
  let waiting = purge(['app:a'], false, held('first'))
  let joining = purge(['app:b'], false, held('joined'))
  await Promise.all([waiting, joining])
  assertEquals(told, ['first', 'joined'])
})

test('a refused purge waits a token and goes again with what was owed since', async () => {
  let { purge, sent, go, flying } = site([0])
  let first = purge(['app:a'])
  await flying
  let later = purge(['app:b'])
  go()
  await Promise.all([first, later])
  assertEquals(sent, [
    { at: 0, tags: ['app:a'] },
    { at: 12_000, tags: ['app:a', 'app:b'] },
  ])
})

test('the third refusal is reported to every writer waiting on it', async () => {
  let { purge, sent, go, flying } = site([0, 1, 2])
  let first = purge(['app:a'])
  await flying
  let later = purge(['app:b'])
  go()
  await Promise.all([first, later].map((p) => assertRejects(() => p, Unpurged)))
  assertEquals(sent.map((s) => s.at), [0, 12_000, 24_000])
  // The next writer starts afresh once a token is back.
  await purge(['app:c'])
  assertEquals(sent.at(-1), { at: 36_000, tags: ['app:c'] })
})

// Cloudflare's side of one account: 25 purges, and one back every 12 s,
// whichever Purger sends them. `busy` purges back to back for ten minutes
// while `quiet` purges once a minute; how many each was refused.
let refusals = async (busy: number, quiet: number) => {
  let time = clock(), tokens = 25, at = 0
  let wait = (ms: number) =>
    new Promise<void>((done) => void time.after(ms, done))
  let deployment = (share: number) => {
    let seen = { refused: 0, landed: 0 }
    let purge = purger(
      {
        purge: () => {
          tokens = Math.min(25, tokens + (time.now() - at) / 12_000)
          at = time.now()
          // A hair under one is one: the two sides add up fractions apart.
          let success = tokens > 1 - 1e-6
          if (success) tokens--
          else seen.refused++
          return Promise.resolve({
            success,
            errors: success ? [] : [{ code: 1134, message: 'rate limit' }],
          })
        },
      },
      wait,
      time.now,
      quota(wait, time.now, share),
    )
    let send = () => purge(['app:a']).then(() => void seen.landed++, () => {})
    return { seen, send }
  }
  let staging = deployment(busy), production = deployment(quiet)
  for (let s = 0; s < 600; s++) {
    void staging.send()
    if (s % 60 == 30) void production.send()
    await time.advance(1000)
  }
  return { staging: staging.seen, production: production.seen }
}

test('deployments that split one account by share are never refused, however busy one is', async () => {
  let whole = await refusals(1, 1)
  assert(whole.staging.refused + whole.production.refused > 0)
  let split = await refusals(0.2, 0.8)
  assertEquals([split.staging.refused, split.production], [0, {
    refused: 0,
    landed: 10,
  }])
})

test('a purge asked to spread resolves SPREAD past the send it shares, its acknowledgement inside the wait', async () => {
  let { purge, sent, go, now } = site([], 300)
  go()
  let at = (p: Promise<void>) => p.then(now)
  let [plain, spread] = await Promise.all([
    at(purge(['app:a'])),
    at(purge(['app:b'], true)),
  ])
  assertEquals([sent.length, plain, spread], [1, 300, SPREAD])
})

test('the Purger object purges through its site, and throws a refusal on to its caller', async () => {
  let sent: string[][] = [], ok = true
  let ctx = {
    storage: durable(),
    acceptWebSocket() {},
    getWebSockets: () => [],
  }
  let made = new Purger(ctx, {
    purge: (tags) => {
      sent.push(tags)
      return Promise.resolve(
        ok
          ? { success: true, errors: [] }
          : { success: false, errors: [{ code: 7, message: 'no' }] },
      )
    },
  })
  await made.purge(['app:a'])
  ok = false
  await assertRejects(() => made.purge(['app:b']), Unpurged)
  assertEquals(sent, [['app:a'], ['app:b']])
})

// A binding whose calls fail with `failures` in turn, then land; each call
// counts the stub it was sent on.
let binding = (...failures: Error[]) => {
  let stubs = 0, sends: number[] = []
  let purgers: Purgers = {
    idFromName: () => 'purger',
    get: () => {
      let stub = ++stubs
      return {
        purge: () => {
          sends.push(stub)
          let failure = failures.shift()
          return failure ? Promise.reject(failure) : Promise.resolve()
        },
      }
    },
  }
  return { purgers, sends }
}

test('a purge the runtime cut off is sent again on a fresh stub, and a refusal is not', async () => {
  let cut = Object.assign(new Error('Network connection lost.'), {
    retryable: true,
  })
  let now = () => Promise.resolve()
  let lost = binding(cut)
  await purge(lost.purgers, ['app:a'], false, undefined, now)
  assertEquals(lost.sends, [1, 2])
  let refused = binding(new Unpurged('no'))
  await assertRejects(
    () => purge(refused.purgers, ['app:a'], false, undefined, now),
    Unpurged,
  )
  assertEquals(refused.sends, [1])
})
