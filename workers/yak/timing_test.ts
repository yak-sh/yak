import { clock as virtual, test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { clock, timed } from './timing.ts'
import { heavy, hop } from '@yaks/workerd/hops'

test('worker Server-Timing names wall time total', async () => {
  let time = virtual(1000)
  let c = clock(time.now)
  await time.advance(41)
  let response = timed(new Response('ok'), c)
  assertEquals(
    response.headers.get('server-timing'),
    'hops;dur=0, stmts;dur=0, r2;dur=0, total;dur=41',
  )
})

test('worker Server-Timing preserves native compiler durations', () => {
  let c = clock()
  c.include('compiler_total;dur=123.456, compiler_parse;dur=2.001')
  let res = timed(new Response('ok'), c)
  assertEquals(
    res.headers.get('server-timing')!.startsWith(
      'compiler_total;dur=123.456, compiler_parse;dur=2.001, ',
    ),
    true,
  )
})

test('an inner serving clock names its phases apart from the gateway', () => {
  let c = clock()
  c.include('file_total;dur=9, file_config;dur=3')
  assertEquals(
    timed(new Response('ok'), c, 'site_').headers.get('server-timing')!
      .startsWith(
        'site_file_total;dur=9, site_file_config;dur=3, site_hops;dur=0',
      ),
    true,
  )
})

test('a stage says the rows stores read while it ran', async () => {
  let c = clock(() => 0)
  await c.counting(async () => {
    await c.time('read', () => Promise.resolve(hop('rows', 40)))
    await c.time('scan', () => {
      heavy(900, () => 'select "a", "b" from "x"')
      return Promise.resolve(heavy(600, () => 'select 1'))
    })
    await c.time('quiet', () => Promise.resolve())
  })
  assertEquals(
    c.stages(),
    'read;dur=0, read_from;dur=0, read_to;dur=0, read_rows;dur=40, ' +
      'scan;dur=0, scan_from;dur=0, scan_to;dur=0, ' +
      `scan_heaviest;dur=900;desc="select 'a'  'b' from 'x'", ` +
      'quiet;dur=0, quiet_from;dur=0, quiet_to;dur=0',
  )
  assertEquals(
    c.header().match(/(?<=, )heaviest;[^,]*/)?.[0],
    `heaviest;dur=900;desc="select 'a'  'b' from 'x'"`,
  )
})

test("a stage's first run says when it began and ended", async () => {
  let time = virtual(1000)
  let c = clock(time.now)
  await time.advance(5)
  await c.time('read', () => time.advance(20))
  await c.time('read', () => time.advance(7))
  assertEquals(
    c.stages(),
    'read;dur=20, read_from;dur=5, read_to;dur=25, read;dur=7',
  )
})
