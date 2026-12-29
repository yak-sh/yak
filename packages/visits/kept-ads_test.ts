import { graph } from '@yaks/graph'
import type { Built } from '@yaks/query'
import { ram } from '@yaks/ram'
import { clock, equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { keptAds } from './kept-ads.ts'
import { docs } from './vocab.ts'

let fixture = () => {
  let vocab = loadVocab(docs)
  let g = graph({ vocab, storage: ram(vocab) })
  let time = clock(Date.UTC(2026, 11, 29))
  let work: Promise<void>[] = []
  let store = {
    query: (q: Built) => g.read(q),
    book: async (rows: Parameters<typeof g.book>[0]) => void await g.book(rows),
  }
  let report = {
    network: 'x',
    title: 'X',
    ads: [{
      id: 'a',
      group: 'Games',
      words: 'Build a game',
      campaign: 'x/cpc/games',
      running: true,
      days: { from: '2026-12-29', spend: [1], views: [10], clicks: [2] },
    }],
  }
  let read = (load: () => Promise<typeof report>, key = 'server') =>
    keptAds(store, { ...report, key, read: load }, time, (w) => work.push(w))
  return { time, work, report, read }
}

let f = fixture()
test('ad reports serve a cold miss without waiting, then serve the same snapshot across requests', async () => {
  let resolve!: (report: typeof f.report) => void
  let asked = 0
  let load = () => {
    asked++
    return new Promise<typeof f.report>((yes) => resolve = yes)
  }
  let both = await Promise.all([f.read(load), f.read(load)])
  equal(both.map((x) => x.at), [undefined, undefined])
  await f.time.advance(0)
  equal(asked, 1)
  resolve(f.report)
  await Promise.all(f.work)
  let saved = await f.read(load)
  equal(saved.at, '2026-12-29T00:00:00.000Z')
  equal(asked, 1)
})

let s = fixture()
test('a failed refresh preserves the last read and waits before retrying', async () => {
  let succeed = () => Promise.resolve(s.report)
  await s.read(succeed)
  await Promise.all(s.work)
  await s.time.advance(300_000)
  let prior = await s.read(() => Promise.reject(Error('provider unavailable')))
  await Promise.all(s.work)
  let failed = await s.read(succeed)
  equal(failed.at, prior.at)
  equal(failed.ads, s.report.ads)
  equal(failed.failed, "X's numbers could not be refreshed.")
  equal(s.work.length, 2)
  await s.time.advance(300_000)
  await s.read(succeed)
  await Promise.all(s.work)
  let recovered = await s.read(succeed)
  equal(recovered.failed, undefined)
  equal(recovered.at, '2026-12-29T00:10:00.000Z')
})
