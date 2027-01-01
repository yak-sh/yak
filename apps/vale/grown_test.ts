// Exercise the page's growth boundary without meshing a world or starting a
// browser. Worker replies carry the same already-grown patch as gameplay.
import { shelf } from '@yaks/voxel/ground'
import { assertEquals } from '@std/assert'
import { test, tick } from '@yaks/testing'
import { flat, PATCHES, vale } from './terrain.ts'
import { chartPatch } from './chart.ts'
import { seedThemes } from './themes_fixture.ts'
import type { Chunk } from './chunks.ts'
import type { Answer, Ask } from './grow.ts'

seedThemes()

test('gameplay charts survive terrain eviction and reload asks the worker once', async () => {
  let WorkerWas = globalThis.Worker
  let chartAsks = 0, grown = flat(8, [], [], 0.25).grow(0, 0)
  class Hand {
    onmessage: ((e: { data: { n: number; answer: Answer } }) => void) | null =
      null
    postMessage(sent: { n: number; ask: Ask }) {
      if (!('n' in sent)) return
      let { n, ask } = sent
      let answer: Answer
      if ('chart' in ask) {
        chartAsks++
        answer = { px: chartPatch(grown) }
      } else {
        answer = { drawn: { patch: grown, stood: [] } as unknown as Chunk }
      }
      queueMicrotask(() => this.onmessage?.({ data: { n, answer } }))
    }
  }
  globalThis.Worker = Hand as unknown as typeof Worker
  let v = vale(), growWas = v.grow, patchesWas = v.patches
  v.patches = shelf(PATCHES)
  v.grow = () => {
    throw new Error('map must not regrow ground on the page')
  }
  try {
    // Each test gets its own pool, apart from the app's module singleton.
    let url = new URL('./grown.ts', import.meta.url)
    url.searchParams.set('test', import.meta.url)
    let page = await import(url.href)
    await page.meshed(0.25, 0, 0, true)
    let first = await page.groundCharts([0, 0])
    assertEquals(first, chartPatch(grown))
    v.patches.drop(() => true)
    assertEquals(await page.groundCharts([0, 0]), first)
    assertEquals(chartAsks, 0)
    let a = page.groundCharts([1, 0]), b = page.groundCharts([1, 0])
    assertEquals(await a, await b)
    assertEquals(chartAsks, 1)
  } finally {
    globalThis.Worker = WorkerWas
    v.grow = growWas
    v.patches = patchesWas
  }
})

test('an open map lays what stands there once, only while its view is wanted', async () => {
  let WorkerWas = globalThis.Worker
  let overs: string[] = []
  class Hand {
    onmessage: ((e: { data: { n: number; answer: Answer } }) => void) | null =
      null
    postMessage(sent: { n: number; ask: Ask }) {
      if (!('n' in sent)) return
      let { n, ask } = sent, answer: Answer = {}
      if ('chart' in ask) {
        answer = { px: new Uint8ClampedArray(16 * 16 * 4).fill(100) }
      } else if ('over' in ask) {
        overs.push(ask.over.join())
        let side = ask.over[2]
        let px = new Uint8ClampedArray(side * side * 4).fill(255)
        answer = { over: { px, box: ask.over } }
      }
      queueMicrotask(() => this.onmessage?.({ data: { n, answer } }))
    }
  }
  globalThis.Worker = Hand as unknown as typeof Worker
  try {
    let url = new URL('./grown.ts', import.meta.url)
    url.searchParams.set('test', 'dress')
    let page = await import(url.href)
    page.chartFine(true)
    let box = [4096, 4096, 128], all = () => true
    let first = await page.groundView(box, all)
    assertEquals([overs.length, first[0].image[0]], [0, 100])
    let turns = 0
    await page.dressView(box, all, () => turns++ < 1, () => {})
    assertEquals(overs.length, 1)
    await page.dressView(box, all, all, () => {})
    await page.dressView(box, all, all, () => {})
    assertEquals([overs.length, new Set(overs).size], [4, 4])
    let done = await page.groundView(box, all)
    assertEquals(
      done.every((c: { image: Uint8ClampedArray }) => c.image[0] == 255),
      true,
    )
  } finally {
    globalThis.Worker = WorkerWas
  }
})

test('a wide map leaves the workers free for the ground underfoot', async () => {
  let WorkerWas = globalThis.Worker
  let waiting: { ask: Ask; reply: () => void }[] = []
  class Hand {
    onmessage: ((e: { data: { n: number; answer: Answer } }) => void) | null =
      null
    postMessage(sent: { n: number; ask: Ask }) {
      if (!('n' in sent)) return
      let { n, ask } = sent
      let answer = { px: new Uint8ClampedArray(16 * 16 * 4) }
      waiting.push({
        ask,
        reply: () => this.onmessage?.({ data: { n, answer } }),
      })
    }
  }
  globalThis.Worker = Hand as unknown as typeof Worker
  try {
    let url = new URL('./grown.ts', import.meta.url)
    url.searchParams.set('test', 'wide')
    let page = await import(url.href)
    let charts: unknown[] | undefined
    page.groundView([8192, 8192, 256], () => true)
      .then((got: unknown[]) => charts = got)
    await tick()
    assertEquals(waiting.length, 2 * page.capacity)
    // A chunk for play is sent at once, past the charts still to ask for.
    let land = page.template('oak', 1, 0, true)
    await tick()
    assertEquals('template' in waiting.at(-1)!.ask, true)
    while (waiting.length) {
      for (let { reply } of waiting.splice(0)) reply()
      await tick()
    }
    await land
    assertEquals(charts?.length, 256)
  } finally {
    globalThis.Worker = WorkerWas
  }
})
