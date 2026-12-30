// The object a call outlasts its caller in (outlast-object.ts), behind the
// door (@yaks/connector/outlasted-call), running a stand-in for a release: it prepares, marks
// that its effect begins, and answers what it released, as app_deploy does.
import { clock, equal, test, throws } from '@yaks/testing'
import { texts } from '@yaks/tools'
import { valueIn } from '@yaks/tools/value'
import { PATIENCE } from '@yaks/tools/outlast'
import { outlasted, resultOf } from '@yaks/connector/outlasted-call'
import { seal } from '@yaks/platform/seal'
import { type Options, outlasts, reset } from './outlast-testing.ts'
import { running } from './agent.ts'
import { type Ctx, type Tool } from './tool.ts'
import type { Env } from './env.ts'

let SECRET = 'a secret of at least thirty-two characters'
let who = { person: 'ada', space: 'home' } as Ctx['who']

// The stand-in, counting its runs and what each released. The run `cut`
// names stops before its effect or after it, as one whose object was
// replaced there does, and never goes on.
let releases = () => {
  let runs = 0
  let released: string[] = []
  let reached = Promise.withResolvers<void>()
  let at: 'before' | 'after' | undefined
  let stop = async (where: typeof at) => {
    if (at != where) return
    at = undefined
    reached.resolve()
    await new Promise(() => {})
  }
  let release: Tool = {
    name: 'release',
    title: 'Release',
    description: 'Releases what it is asked to.',
    inputSchema: { type: 'object', properties: {} },
    outlasts: { resumable: true },
    run: async (ctx, args) => {
      runs++
      await stop('before')
      await ctx.beforeEffect?.()
      released.push(String(args.message))
      await stop('after')
      return { text: `released ${args.message}` }
    },
  }
  return {
    release,
    runs: () => runs,
    released,
    /** Stop the next run at `where`, answered once it is there. */
    cut: (where: typeof at) => (at = where, reached.promise),
  }
}

// The door to a release's object on a clock the test moves, with its tool
// the stand-in, `recover` beside it when said.
let door = (
  invoke?: Options['invoke'],
  recover?: Tool['recover'],
) => {
  let time = clock()
  let env = { SESSION_SECRET: SECRET, CLOCK: time } as unknown as Env
  let r = releases()
  let tool = { ...r.release, ...recover ? { recover } : {} }
  let restart = outlasts(env, {
    time,
    invoke,
    tool: (name) => name == 'release' ? tool : undefined,
  })
  let asked = (message: string) => ({
    tool: 'release',
    args: { message },
    person: 'ada',
    who,
  })
  let call = (message: string) =>
    outlasted(
      env.OUTLAST!,
      `ada|release|${message}`,
      asked(message),
      undefined,
      SECRET,
      undefined,
      time,
    )
  let ask = async (message: string) => texts(await call(message)).join('')
  let pick = (handle: string, by = who) =>
    resultOf(
      env.OUTLAST!,
      SECRET,
      handle,
      'ada',
      by,
      undefined,
      undefined,
      time,
    )
  return { ...r, time, restart, call, ask, pick }
}

// The first send's reply, lost as the object is replaced under it.
let losing = () => {
  let keys: string[] = []
  let lost = Promise.withResolvers<never>()
  return {
    keys,
    lose: () => lost.reject(reset()),
    invoke: ((send, key) => {
      keys.push(key)
      return keys.length == 1 ? Promise.race([send(), lost.promise]) : send()
    }) satisfies Options['invoke'],
  }
}

test('a call cut before its effect runs again in the object made in its place, under its key', async () => {
  let l = losing()
  let d = door(l.invoke)
  let cut = d.cut('before')
  let answer = d.ask('v1')
  await cut
  d.restart()
  l.lose()
  await d.time.advance(100)
  equal(await answer, 'released v1')
  equal([d.runs(), d.released], [2, ['v1']])
  equal(l.keys, [l.keys[0], l.keys[0]])
})

test('a call whose reply is lost once its run ended answers from the object made in its place, without running again', async () => {
  let keys: string[] = []
  let restart = () => {}
  let d = door((send, key) => {
    keys.push(key)
    let reply = send()
    return keys.length == 1
      ? reply.then(() => (restart(), Promise.reject(reset())))
      : reply
  })
  restart = d.restart
  let answer = d.ask('v1')
  await d.time.advance(0)
  await d.time.advance(100)
  equal(await answer, 'released v1')
  equal([d.runs(), d.released], [1, ['v1']])
  equal(keys, [keys[0], keys[0]])
})

test('a call cut after its effect began is never run again, and a handle to it recovers what it committed', async () => {
  let l = losing()
  let d = door(l.invoke)
  let cut = d.cut('after')
  let answer = d.ask('v1')
  await cut
  d.restart()
  l.lose()
  await d.time.advance(100)
  await throws(() => answer, 'Check what changed before asking again')
  equal([d.runs(), d.released], [1, ['v1']])

  let recovered = door(
    undefined,
    (_, args) =>
      Promise.resolve({
        text: `recovered ${args.message}`,
        value: { version: 1 },
      }),
  )
  let stopped = recovered.cut('after')
  let first = recovered.call('v1')
  await stopped
  await recovered.time.advance(PATIENCE)
  let handle = String(valueIn(await first)?.result_handle)
  recovered.restart()
  let picked = await recovered.pick(handle)
  equal([texts(picked), valueIn(picked)], [['recovered v1'], { version: 1 }])
  recovered.restart()
  equal(valueIn(await recovered.pick(handle)), { version: 1 })
  equal([recovered.runs(), recovered.released], [1, ['v1']])
})

test("a caller's calls to one tool share its object, each set of arguments a run of its own", async () => {
  let names: string[] = []
  let r = releases()
  let env = { SESSION_SECRET: SECRET } as unknown as Env
  outlasts(env, {
    named: (name) => void names.push(name),
    tool: () => r.release,
  })
  let ctx = { env, person: 'ada', who, outlast: true } as Ctx
  let release = (message: string) => running(ctx, r.release)({ message })
  equal(texts(await release('v1')), ['released v1'])
  // Another set of arguments is its own run, never told the first's answer.
  equal(texts(await release('v2')), ['released v2'])
  equal(names, ['ada|release|', 'ada|release|'])
  equal(r.released, ['v1', 'v2'])
})

test('a pending call is picked up by a short handle, only in the scope that asked, and by a sealed one', async () => {
  let d = door()
  let stopped = d.cut('before')
  let first = d.call('v1')
  await stopped
  await d.time.advance(PATIENCE)
  let { result_handle, asked } = valueIn(await first) as Record<string, string>
  equal(result_handle.length, 10)
  let elsewhere = { person: 'ada', space: 'away' } as Ctx['who']
  await throws(() => d.pick(result_handle, elsewhere), 'No pending tool result')
  d.restart()
  equal(texts(await d.pick(result_handle)), ['released v1'])
  let sealed = await seal('tool-result', {
    key: 'ada|release|v2',
    tool: 'release',
    asked,
    person: 'ada',
    scope: 'home',
  }, SECRET)
  await throws(() => d.pick(sealed), 'no longer pending')
})
