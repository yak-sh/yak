// Reader teardown finishes before telemetry drains, including close failures.
import { equal, test } from '@yaks/testing'
import { files } from '@yaks/tracker/file'
import { comp } from '../tracker/model.ts'
import { compose } from './host.ts'
import { reporter } from './report.ts'
import type { Overrun } from './read_thread.ts'

let closing = await (async () => {
  let dir = await Deno.makeTempDir()
  let log = console.error
  console.error = () => {}
  try {
    let spool = `${dir}/spool`
    let host = await compose(
      { db: ':memory:', tracker: { spool, commit: 'a'.repeat(40) } },
      ['graph'],
      undefined,
      {
        reader: {
          read: () => [],
          rows: () => [],
          get: () => [],
          close: () => {
            throw new Error('reader teardown failed')
          },
        },
      },
    )
    await host.close()
    let rows = (await Array.fromAsync(files(spool).source()))
      .flatMap((record) => record.rows)
    return rows.filter((row) => row.error)
  } finally {
    console.error = log
    await Deno.remove(dir, { recursive: true })
  }
})()

test('an unexpected reader teardown failure is durable before host close returns', () => {
  equal(closing.length, 1)
  equal(comp(closing[0], 'exception').value, 'reader teardown failed')
  equal(comp(closing[0], 'error').tags, {
    source: 'box',
    command: 'yak',
    roles: 'graph',
    step: 'close reader',
  })
})

let overrun = await (async () => {
  let dir = await Deno.makeTempDir()
  try {
    let spool = `${dir}/spool`, tell: Overrun | undefined
    let host = await compose(
      { db: ':memory:', tracker: { spool, commit: 'a'.repeat(40) } },
      ['graph'],
      undefined,
      {
        reader: {
          read: () => [],
          rows: () => [],
          get: () => [],
          overrun: (report) => void (tell = report),
        },
      },
    )
    tell!(Error('a read is still running'), { door: 'graph_query' }, 'warning')
    await host.close()
    let [record] = await Array.fromAsync(files(spool).source())
    return record.rows.find((row) => row.error)
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})()

test('the host spools a slow-read warning with its caller', () => {
  let error = comp(overrun, 'error')
  equal(error.level, 'warning')
  equal(error.tags, {
    source: 'box',
    command: 'yak',
    roles: 'graph',
    step: 'read',
    door: 'graph_query',
  })
})

let reporting = await (async () => {
  let dir = await Deno.makeTempDir(), log = console.error
  console.error = () => {}
  try {
    let commit = Promise.withResolvers<string>()
    let report = reporter(
      { tracker: { spool: `${dir}/spool` } },
      undefined,
      commit.promise,
    )
    let first = report(new Error('first failure'))
    let finished = false
    let second = first.then(async () => {
      await report(new Error('failure while draining'))
      finished = true
    })
    let closing = report.close()
    commit.resolve('a'.repeat(40))
    await closing
    let drained = finished
    await second
    return drained
  } finally {
    console.error = log
    await Deno.remove(dir, { recursive: true })
  }
})()

let disposal = await (async () => {
  let dir = await Deno.makeTempDir(), log = console.error
  console.error = () => {}
  try {
    let spool = `${dir}/spool`
    let host = await compose(
      { db: ':memory:', tracker: { spool, commit: 'a'.repeat(40) } },
      ['graph'],
    )
    let released = false
    host.defer(() => {
      released = true
    })
    host.defer(() => {
      throw new Error('plugin teardown failed')
    })
    let closing = host.close()
    let same = closing === host.close()
    await closing
    let errors = (await Array.fromAsync(files(spool).source()))
      .flatMap((record) => record.rows).filter((row) => row.error)
    return { released, same, errors }
  } finally {
    console.error = log
    await Deno.remove(dir, { recursive: true })
  }
})()

test('plugin cleanup failures are durable and remaining resources close once', () => {
  equal(disposal.released, true)
  equal(disposal.same, true)
  equal(disposal.errors.length, 1)
  equal(comp(disposal.errors[0], 'exception').value, 'plugin teardown failed')
  equal(comp(disposal.errors[0], 'error').tags, {
    source: 'box',
    command: 'yak',
    roles: 'graph',
    step: 'dispose plugins',
  })
})

test('reporter close includes failures reported while it is already draining', () => {
  equal(reporting, true)
})
