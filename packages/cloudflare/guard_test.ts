// Which build goes live when several race to one Worker.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { aheadOf, guard, seen } from './guard.ts'
import { runStep, stagedDeploy } from './steps.ts'

let malformed = (status: number) =>
  `Received a malformed response from the API\n<!DOCTYPE html>\nGET /accounts/a/workers/scripts/yak/subdomain -> ${status} Gateway Timeout`

test('deploy preflight starts Git reads while the serving version is pending', async () => {
  let live = Promise.withResolvers<string[]>()
  let calls: string[][] = []
  let head = 'a'.repeat(40)
  let inspection = seen(
    '/checkout',
    live.promise,
    (_root, ...args) => {
      calls.push(args)
      return Promise.resolve({ code: 0, out: head })
    },
  )
  assertEquals(calls, [
    ['rev-parse', 'HEAD'],
  ])
  live.resolve([head])
  assertEquals(await inspection, {
    head,
    live: [{ sha: head, ahead: false }],
  })
})

// A build of `a` with an older commit serving. The hooks read current live
// state for each upload; `main.at` advances without activating a version.
// A deploy's first `fail` upload attempts fail as Cloudflare's 504 does.
let build = async (main: { at: string | null; live?: string }) => {
  let [a, old] = ['a'.repeat(40), 'f'.repeat(40)]
  main.at = a
  let read = (_root: string, ...[op, , , sha]: string[]) =>
    Promise.resolve(
      op == 'ls-remote'
        ? { code: main.at ? 0 : 128, out: `${main.at}\trefs/heads/main` }
        : op == 'rev-parse'
        ? { code: 0, out: a }
        : {
          code: op == 'diff' || (op == 'merge-base' && sha != B) ? 1 : 0,
          out: '',
        },
    )
  let notes: string[] = [], uploads = 0
  let door = guard(
    () => seen('/c', [main.live ?? old], read),
    (line) => notes.push(line),
  )
  assert(await door.first())
  let deploy = (fail = 0, wait = () => Promise.resolve()) =>
    runStep(['deploy', '--message', a], () =>
      Promise.resolve({
        code: ++uploads <= fail ? 1 : 0,
        output: malformed(504),
      }), { allowed: door.still, wait })
  return { door, deploy, notes, uploads: () => uploads }
}

let B = 'b'.repeat(40)

test('a completed build deploys even when main advances while it prepares', async () => {
  for (let moved of [false, true]) {
    let main = { at: null as string | null }
    let b = await build(main)
    if (moved) main.at = B
    assertEquals([await b.deploy(), b.uploads()], [0, 1])
  }
})

test('a deploy retries when newer source is only on main', async () => {
  let main = { at: null as string | null }
  let b = await build(main)
  let moving = () => Promise.resolve(void (main.at = B))
  assertEquals([await b.deploy(1, moving), b.uploads()], [0, 2])
})

test('a build leaves a newer version live when it activates during preparation', async () => {
  let main = {
    at: null as string | null,
    live: undefined as string | undefined,
  }
  let b = await build(main)
  main.live = B
  assertEquals([await b.deploy(), b.uploads()], [0, 0])
  assertEquals(
    b.notes.at(-1),
    'not deploying: bbbbbbbb is live and ahead of aaaaaaaa',
  )
  main.live = undefined
  assertEquals(await b.door.still(), false)
})

test('a retry leaves a newer version live when it activates after an attempt', async () => {
  let main = {
    at: null as string | null,
    live: undefined as string | undefined,
  }
  let b = await build(main)
  let activating = () => Promise.resolve(void (main.live = B))
  assertEquals([await b.deploy(1, activating), b.uploads()], [0, 1])
})

// Two builds racing to one Worker, as on 2026-11-07: the parent's build (`a`)
// and its child's (`b`) both look while an older commit serves, and their
// uploads finish in `order`. Each build goes live through its staged steps,
// its guard looking right before its version does. What serves, newest first.
let race = async (order: string) => {
  let [a, b, old] = ['a'.repeat(40), 'b'.repeat(40), 'f'.repeat(40)]
  let cf = [old]
  let notes: string[] = []
  let turns = [...order].map(() => Promise.withResolvers<void>())
  let door = async (head: string) => {
    let read = (_root: string, ...args: string[]) =>
      Promise.resolve(
        args[0] == 'rev-parse'
          ? { code: 0, out: head }
          : { code: args[0] == 'merge-base' && args[3] == b ? 0 : 1, out: '' },
      )
    let g = guard(() => seen('/c', [cf[0]], read), (l) => notes.push(l))
    assert(await g.first())
    let turn = order.indexOf(head[0])
    let upload = async () => {
      if (turn) await turns[turn - 1].promise
      return {
        code: 0,
        output: `Worker Version ID: ${
          head.slice(0, 8)
        }-0000-4000-8000-000000000000`,
      }
    }
    let run = (args: string[]) =>
      runStep(args, () => {
        if (args[0] == 'versions') cf.unshift(head)
        else notes.push(`${head[0]} ${args.slice(0, 2).join(' ')}`)
        return Promise.resolve({ code: 0, output: '' })
      }, { allowed: g.still })
    let code = await stagedDeploy(['deploy'], upload, run, {
      declined: g.declined,
    })
    turns[turn].resolve()
    return code
  }
  assertEquals(await Promise.all([door(a), door(b)]), [0, 0])
  return { serving: cf.map((sha) => sha[0]).join(''), notes }
}

test('an older build that finishes last leaves the newer one serving', async () => {
  let late = await race('ba')
  assertEquals(late.serving, 'bf')
  assert(late.notes.includes(
    `not deploying: ${'b'.repeat(8)} is live and ahead of ${'a'.repeat(8)}`,
  ))
  assert(!late.notes.includes('a triggers deploy'))
  assertEquals((await race('ab')).serving, 'baf')
})

test('a retry can finish the gateway when its kernel commit already serves, but leaves a newer build alone', async () => {
  let head = 'a'.repeat(40), live = 'f'.repeat(40)
  let door = guard(
    () => Promise.resolve({ head, live: [{ sha: live, ahead: live == B }] }),
    () => {},
  )
  assert(await door.first())
  live = head
  assert(await door.still())
  let retry = guard(
    () => Promise.resolve({ head, live: [{ sha: live, ahead: false }] }),
    () => {},
  )
  assert(await retry.first())
  live = B
  assertEquals(await door.still(), false)
})

test('a failed ancestry fetch is counted once and the guard still asks merge-base', async () => {
  let calls: string[] = [], evidence: unknown[] = []
  let ahead = await aheadOf(
    '/checkout',
    'a',
    'b',
    (_root, op) => {
      calls.push(op)
      return Promise.resolve({
        code: 128,
        out: '',
        err: op == 'fetch' ? 'fatal: the remote end hung up unexpectedly' : '',
      })
    },
    (event) =>
      void evidence.push(event.kind == 'attempt-failed' && event.transient),
  )
  assertEquals([ahead, calls, evidence], [null, [
    'cat-file',
    'fetch',
    'merge-base',
  ], [true]])
})
