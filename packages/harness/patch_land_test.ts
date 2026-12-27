import { type Graph, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { executionComputed } from '@yaks/tools'
import { sessions } from '@yaks/session'
import { statusComputed } from '@yaks/session/state'
import { attemptComputed } from '../session/attempt.ts'
// Landing a fixer's patch without a model: each step through doors in memory,
// and the lander's first model turn only where one stops.
import { equal, ok, test } from '@yaks/testing'
import type { Comp } from '@yaks/graph'
import type { Attempt } from '@yaks/effects'
import type { Ran } from '@yaks/git/land'
import { line } from '@yaks/query'
import {
  type Answer,
  type Doors,
  patchLanding,
  PATIENCE,
} from './patch_land.ts'
import { compose } from '@yaks/cli/host'
import { at } from './testing.ts'

let DIFF = 'diff --git a/x.ts b/x.ts\n+fixed\r\n'
let SHA = 'a'.repeat(40), MAIN = 'b'.repeat(40)
let BUG = '55555555-5555-4555-8555-555555555555'

let ran = (out = '', ok = true): Ran => ({
  ok,
  code: ok ? 0 : 1,
  out: ok ? out : '',
  err: ok ? '' : out,
})

type Check = { ok: boolean; said: string }

type World = {
  fix?: Comp
  landed?: boolean
  source?: string
  apply?: Ran
  check?: Check | (() => Check)
  answers?: Record<string, Answer>
  waiting?: boolean
}

let THREAD = '4c1de0b7-52a4-4f0e-8d63-7a90b1c2d3e4'

// Every plugin's words, loaded once; each case then has a graph of its own in
// memory, with no database to open.
let { vocab } = await (async () => {
  let config = at()
  let host = await compose(
    { ...config, plugins: [...config.plugins!, '@yaks/mail'] },
    ['graph'],
    undefined,
    {},
  )
  await host.close()
  return host
})()

let office = async (world: World = {}) => {
  let g: Graph = graph({
    vocab,
    storage: ram(vocab, {
      number: true,
      computed: {
        ...attemptComputed,
        ...executionComputed,
        ...statusComputed,
      },
    }),
    plugins: [sessions()],
  })
  let h = { g, close: () => {} }
  await h.g.apply([
    { entity: { eid: 'fixer' }, session: {} },
    {
      entity: { eid: 'lander' },
      session: {},
      native: {},
      lands: { from: 'fixer' },
    },
    { entity: { eid: 'task' }, task: {}, claim: { session: 'lander' } },
    {
      entity: { eid: 'patch' },
      patch: {
        diff: DIFF,
        lander: 'lander',
        task: 'task',
        summary: 'Guard the gate.\n\nIt was open.',
      },
      patch_fix: {
        bug: BUG,
        source: world.source ?? 'yaks.app',
        ...world.fix ?? { cause: 'No guard', recur: 'No: it is guarded' },
      },
    },
    ...world.waiting
      ? [
        {
          entity: { eid: 'letter' },
          mail: {
            from: 'app@bot.example',
            to: 'help@bot.example',
            verified: true,
          },
          doc: { title: 'feedback', body: `Broke.\n\n—\nthread ${THREAD}` },
        },
        {
          entity: { eid: 'waits' },
          edge: { from: 'task', to: 'letter' },
          about: {},
        },
      ]
      : [],
  ], { trusted: true })
  let calls: [string, Record<string, unknown>][] = []
  let did: string[] = []
  let message = 'main', landed = !!world.landed
  let time = Date.parse('2026-12-23T12:00:00Z')
  let answers: Record<string, Answer> = {
    admin_deploys: { said: 'live', value: { live: true } },
    restarted: { said: 'done', value: { live: true } },
    ...world.answers,
  }
  let doors: Doors = {
    checkout: () => Promise.resolve('/tree'),
    git: (args, cwd) => {
      if (args[0] == 'log') return Promise.resolve(ran(message))
      if (args[0] == 'worktree') return Promise.resolve(ran('worktree /root\n'))
      if (args[0] == 'rev-parse') {
        return Promise.resolve(
          ran(cwd == '/tree' && message != 'main' ? SHA : MAIN),
        )
      }
      if (args[0] == 'diff') {
        return Promise.resolve(
          ran(args.includes('--name-only') ? 'x.ts\0' : DIFF),
        )
      }
      // Where the branch forked from main, and whether main holds its commit.
      if (args[0] == 'merge-base') {
        return Promise.resolve(
          args[1] == '--is-ancestor' ? ran('', landed) : ran(MAIN),
        )
      }
      if (args.includes('commit')) {
        did.push('commit')
        message = args.filter((_, i) => args[i - 1] == '-m').join('\n\n')
      }
      return Promise.resolve(ran())
    },
    apply: (_cwd, diff) => {
      did.push('apply')
      equal(diff, DIFF)
      return Promise.resolve(world.apply ?? ran())
    },
    keep: (diff) => {
      equal(diff, DIFF)
      return Promise.resolve('/kept/patch.diff')
    },
    check: (from, diff, paths) => {
      did.push('check')
      equal([from, diff, paths], [MAIN, DIFF, ['x.ts']])
      let { check = { ok: true, said: '' } } = world
      return Promise.resolve(typeof check == 'function' ? check() : check)
    },
    call: (lander, tool, args) => {
      equal(lander, 'lander')
      did.push(tool)
      calls.push([tool, args])
      let answer = answers[tool] ?? { said: '' }
      if (tool == 'land' && !answer.failed) landed = true
      return Promise.resolve(answer)
    },
    landing: ['shell'],
    now: () => time,
  }
  let run = patchLanding(h.g, doors)
  let deferred = 0
  let step = (last = false) =>
    run(
      { kind: 'created', name: 'patch', entity: { eid: 'patch' } } as never,
      undefined as never,
      undefined as never,
      {
        last: () => last,
        defer: () => Promise.resolve(void deferred++),
        progressed: () => Promise.resolve(),
      } as Attempt,
    )
  return {
    h,
    did,
    calls,
    step,
    answers,
    deferred: () => deferred,
    pass: (ms: number) => void (time += ms),
    message: () => message,
    turns: () =>
      h.g.read(line`.entry.session=lander&.using ?content ?using ?sending`),
    stopped: async () =>
      (await h.g.get(['patch'], ['patch_stopped']))[0]?.patch_stopped as
        | Comp
        | undefined,
  }
}

test('a patch is tested, landed, restarted and its bug resolved once live, with no model turn', async () => {
  let o = await office()
  try {
    await o.step()
    equal(o.did, ['apply', 'check', 'commit', 'land', 'restart'])
    ok(/^\S+ Guard the gate\n/.test(o.message()))
    equal(o.deferred(), 1)
    o.answers.admin_deploys = { said: 'not yet', value: { live: false } }
    await o.step()
    equal(o.deferred(), 2)
    ok(!o.did.includes('bug_resolve'))
    o.answers.admin_deploys = { said: 'live', value: { live: true } }
    await o.step()
    let [tool, args] = o.calls.at(-1)!
    equal(tool, 'bug_resolve')
    equal(
      [args.bug, args.source, args.fix, args.cause, args.recur],
      [BUG, 'yaks.app', SHA, 'No guard', 'No: it is guarded'],
    )
    equal(await o.turns(), [])
    let [lander] = await o.h.g.get(['lander'], ['session'])
    equal((lander.session as Comp).ended, true)
  } finally {
    await o.h.close()
  }
})

test('a support thread waiting on the bug is answered once the fix is live, before the bug resolves', async () => {
  let fix = { cause: 'No guard', recur: 'No', reply: 'It opens now.' }
  let o = await office({ fix, waiting: true })
  try {
    await o.step()
    ok(!o.did.includes('admin_support'))
    await o.step()
    equal(o.did.slice(-2), ['admin_support', 'bug_resolve'])
    equal(o.calls.at(-2)![1], {
      thread: THREAD,
      text: 'It opens now.',
      fix: SHA,
      complete: true,
    })
  } finally {
    await o.h.close()
  }
})

test('the automated lander gives an existing support answer to a writer for review', async () => {
  let review =
    'Not sent yet. To send, call again with seen="1234". We are checking.'
  let o = await office({
    fix: { cause: 'No guard', recur: 'No', reply: 'It opens now.' },
    waiting: true,
    answers: { admin_support: { said: review, value: { review: true } } },
  })
  try {
    await o.step()
    await o.step()
    equal((await o.stopped())?.step, 'answer')
    let [turn] = await o.turns()
    ok(String((turn.content as Comp).body).includes(review))
    ok(!o.did.includes('bug_resolve'))
    equal(o.did.filter((tool) => tool == 'admin_support').length, 1)
  } finally {
    await o.h.close()
  }
})

test('a thread that came after the patch, with no reply for it, goes to a model', async () => {
  let o = await office({ waiting: true })
  try {
    await o.step()
    await o.step()
    equal((await o.stopped())?.step, 'answer')
    let [turn] = await o.turns()
    ok(String((turn.content as Comp).body).includes(THREAD))
    ok(!o.did.includes('bug_resolve'))
  } finally {
    await o.h.close()
  }
})

test('a bug a commit on main already fixed is resolved with it once live', async () => {
  let fix = { cause: 'No guard', recur: 'No', fixed: 'bbbbbbb' }
  let o = await office({ fix, landed: true })
  try {
    await o.step()
    await o.step()
    equal(o.did, ['restart', 'admin_deploys', 'bug_resolve'])
    equal(o.calls.at(-1)![1].fix, MAIN)
    equal(await o.turns(), [])
  } finally {
    await o.h.close()
  }
})

test('a commit named as the fix that is not on main goes to a model', async () => {
  let fix = { cause: 'No guard', recur: 'No', fixed: 'bbbbbbb' }
  let o = await office({ fix })
  try {
    await o.step()
    equal((await o.stopped())?.step, 'land')
    equal((await o.turns()).length, 1)
    equal(o.did, [])
  } finally {
    await o.h.close()
  }
})

test('a patch whose bug still lacks evidence lands and leaves the bug open', async () => {
  let o = await office({ fix: { missing: 'Which phase was slow' } })
  try {
    await o.step()
    equal(o.did, ['apply', 'check', 'commit', 'land', 'restart'])
    equal([o.deferred(), await o.turns()], [0, []])
    let [task, lander] = await o.h.g.get(['task', 'lander'], [
      'claim',
      'session',
    ])
    ok(!task.claim)
    equal((lander.session as Comp).ended, true)
  } finally {
    await o.h.close()
  }
})

test('a box bug is live once a restart begun after its landing has finished', async () => {
  let o = await office({ source: 'box' })
  try {
    await o.step()
    await o.step()
    equal(o.calls.find(([tool]) => tool == 'restarted')?.[1], {
      since: '2026-12-23T12:00:00.000Z',
    })
    ok(!o.did.includes('admin_deploys'))
    equal(o.did.at(-1), 'bug_resolve')
  } finally {
    await o.h.close()
  }
})

for (
  let [step, world] of Object.entries<World>({
    apply: { apply: ran('error: patch does not apply', false) },
    test: { check: { ok: false, said: '1 failed' } },
    land: { answers: { land: { said: 'CONFLICT in x.ts', failed: true } } },
  })
) {
  test(`a patch that stops at ${step} lands nothing and starts a small model once`, async () => {
    let o = await office(world)
    try {
      await o.step()
      await o.step()
      equal((await o.stopped())?.step, step)
      let turns = await o.turns()
      equal(turns.length, 1)
      equal(turns[0].using, { grade: 'small', work: 'code' })
      let body = String((turns[0].content as Comp).body)
      ok(body.includes('Nothing landed.') && body.includes(DIFF))
      ok(body.includes('git apply -3 /kept/patch.diff'))
      ok(!o.did.includes('restart') && !o.did.includes('bug_resolve'))
    } finally {
      await o.h.close()
    }
  })
}

test('a landed fix never seen live goes to a model, its bug still open', async () => {
  let o = await office({
    answers: { admin_deploys: { said: 'no', value: { live: false } } },
  })
  try {
    await o.step()
    o.pass(PATIENCE + 1)
    await o.step()
    equal((await o.stopped())?.step, 'live')
    let [turn] = await o.turns()
    ok(String((turn.content as Comp).body).includes(`on main as ${SHA}`))
    ok(!o.did.includes('bug_resolve'))
  } finally {
    await o.h.close()
  }
})

test('a landing that only asks for its tests again runs them and lands', async () => {
  let asked = 'land: rebased cleanly, not merged: main also changed x.ts.'
  let o = await office({
    answers: { land: { said: asked, failed: true } },
    check: () => {
      if (o.did.includes('land')) o.answers.land = { said: 'landed' }
      return { ok: true, said: '' }
    },
  })
  try {
    await o.step()
    equal(o.did, [
      'apply',
      'check',
      'commit',
      'land',
      'check',
      'land',
      'restart',
    ])
    equal(await o.stopped(), undefined)
  } finally {
    await o.h.close()
  }
})

test('work left for an agent starts it once the fix is live, its bug still open', async () => {
  let o = await office({
    fix: { cause: 'No guard', recur: 'No', left: 'Repair the stored rows' },
  })
  try {
    await o.step()
    equal((await o.turns()).length, 0)
    await o.step()
    equal((await o.stopped())?.step, 'left')
    let [turn] = await o.turns()
    let body = String((turn.content as Comp).body)
    ok(body.includes('Repair the stored rows') && body.includes(SHA))
    ok(!body.includes('```diff') && !o.did.includes('bug_resolve'))
  } finally {
    await o.h.close()
  }
})

test('an attempt cut short after landing goes on from the restart', async () => {
  let o = await office({ answers: { restart: { said: 'busy', failed: true } } })
  try {
    await o.step()
    await o.h.g.apply([{ entity: { eid: 'patch' }, patch_stopped: null }], {
      trusted: true,
    })
    o.answers.restart = { said: 'queued' }
    await o.step()
    equal(o.did, ['apply', 'check', 'commit', 'land', 'restart', 'restart'])
  } finally {
    await o.h.close()
  }
})
