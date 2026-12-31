// A session outside words started is answered with its own registry: its
// sandbox's machine, submit_patch and the host tools the isolation names.
import { memory as files } from '@yaks/file/memory'
import { equal, ok, test, throws } from '@yaks/testing'
import { compose } from '@yaks/cli/host'
import { type Comp, type Graph, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { executionComputed } from '@yaks/tools'
import { sessions } from '@yaks/session'
import { statusComputed } from '@yaks/session/state'
import { attemptComputed } from '../session/attempt.ts'
import { human } from '@yaks/id'
import type { Proc, Workspace } from '@yaks/machine'
import { SandboxReleased } from '@yaks/sandbox'
import type { SandboxProvider, SandboxRequest } from '@yaks/sandbox'
import { type Runner, type Told, type Tool, wordsOf } from '@yaks/session'
import { runner, toolEid } from '@yaks/tools'
import { line } from '@yaks/query'
import * as io from '@yaks/file/io'
import { identityEid } from '@yaks/graph/identity'
import { HARNESS } from '@yaks/session/default'
import { exposed } from './exposed.ts'
import {
  type Exec,
  isolate,
  layerKey,
  setupLayer,
  snapshot,
} from './isolated.ts'
import { at } from './testing.ts'

let BUG = '55555555-5555-4555-8555-555555555555'
let OPENAI = identityEid('provider', ['openai'])

// Whether what a tool said ends the session's turn.
let ends = (said: Told) => typeof said == 'object' && 'ends_turn' in said.with

// A machine whose every command prints `out` and exits 0, recording each.
let machine = (diff: string, ran: string[]): Workspace => {
  let encoded = new TextEncoder().encode(diff).toBase64()
  return {
    start: (command) => {
      ran.push(command)
      return Promise.resolve(command.includes('base64 -w0') ? 'diff' : 'p')
    },
    look: () => Promise.resolve({ exit: { code: 0 } } as unknown as Proc),
    tail: (id) => Promise.resolve(id === 'diff' ? [encoded] : []),
    kill: () => Promise.resolve(),
    read: () => Promise.resolve(''),
    stat: () => Promise.resolve([]),
    write: () => Promise.resolve(),
  }
}

let PATCH = 'diff --git a/x b/x\n+fixed\r\n'

// Every plugin's words, loaded once; each case then has a graph of its own in
// memory, with no database to open.
let { vocab } = await (async () => {
  let config = at()
  let host = await compose(
    { ...config, plugins: [...config.plugins!, '@yaks/heal', '@yaks/mail'] },
    ['graph'],
    undefined,
  )
  await host.close()
  return host
})()

let office = async (diff: string | ((id: string) => string) = PATCH) => {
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
  let host = { close: () => {} }
  await g.apply([
    { entity: { eid: OPENAI }, provider: { name: 'openai' } },
    { entity: { eid: identityEid('model', ['big']) }, model: { name: 'big' } },
    {
      entity: { eid: identityEid('model', ['small']) },
      model: { name: 'small' },
    },
    { entity: { eid: 'fixer' }, session: {}, fixer: { bug: BUG } },
    { entity: { eid: 'helper' }, session: {}, helping: { project: 'p' } },
    { entity: { eid: 'child' }, session: {}, spawned: { parent: 'fixer' } },
    { entity: { eid: 'landing' }, session: {}, lands: { from: 'helper' } },
    { entity: { eid: 'mine' }, session: {} },
    { entity: { eid: 'p' }, project: {} },
    // The calls a transcript holds before its tools run.
    ...['c1', 'c3', 'c4', 'edit'].map((eid) => ({ entity: { eid }, call: {} })),
  ], { trusted: true })
  let ran: string[] = []
  let requested: SandboxRequest[] = []
  let disposed: string[] = []
  let workspaces = new Map<string, Workspace>()
  let sandbox: SandboxProvider = {
    request: (r) => {
      requested.push(r)
      if (disposed.includes(r.id)) {
        return Promise.reject(new SandboxReleased('released'))
      }
      let workspace = workspaces.get(r.id)
      if (!workspace) {
        let files = new Map<string, string>()
        workspace = {
          ...machine(typeof diff == 'function' ? diff(r.id) : diff, ran),
          read: (path) => Promise.resolve(files.get(path) ?? ''),
          write: (path, text) => Promise.resolve(void files.set(path, text)),
        }
        workspaces.set(r.id, workspace)
      }
      return Promise.resolve({ workspace })
    },
    connect: () => Promise.reject(new Error('unused')),
    dispose: (r) => {
      disposed.push(r.id)
      return Promise.resolve()
    },
    export: async function* () {},
  }
  let tool = (name: string): Tool => ({
    name,
    description: name,
    parameters: { type: 'object' },
    run: () => name,
  })
  let runner = {
    holder: 'me',
    model: {} as Runner['model'],
    tools: ['shell', 'graph_apply', 'graph_query'].map(tool),
    named: () =>
      [
        'mail_send',
        'session_handup',
        'admin_errors',
        'admin_support',
        'admin_logs',
        'tracker_turn',
      ]
        .map(tool),
    resolveInstructions: () => 'The persona.',
  } as Runner
  let kept = new Map<string, string>()
  let keep = (diff: string) => {
    let file = `/kept/${kept.size}.diff`
    kept.set(file, diff)
    return Promise.resolve(file)
  }
  let scope = isolate(g, { sandbox, keep })
  return {
    host,
    g,
    runner,
    scope,
    sandbox,
    keep,
    kept,
    ran,
    requested,
    disposed,
  }
}

test('a fixer, a helper and what they start are exposed; a lander and a person’s session are not', async () => {
  let o = await office()
  try {
    let seen = []
    for (let s of ['fixer', 'helper', 'child', 'landing', 'mine']) {
      seen.push(await exposed(o.g, s))
    }
    equal(seen, [true, true, true, false, false])
  } finally {
    await o.host.close()
  }
})

test('a mailbox grants a host tool only to its verified letter’s assigned helper', async () => {
  let { host, g, runner } = await office()
  let to = 'feedback@example.com', from = 'platform@example.com'
  let scope = isolate(g, {
    mailTools: [{ to, from, tools: ['admin_support'] }],
  })
  let hasTool = async (session: string) =>
    (await scope(session, runner)).tools.some((t) => t.name == 'admin_support')
  let add = (from: string, verified: boolean) =>
    g.apply([{
      entity: { eid: crypto.randomUUID() },
      mail: { to, from, verified },
      routine: { project: 'p' },
      notified: {},
      $actor: { via: 'helper' },
    }], { trusted: true })
  try {
    await add(from, false)
    await add('visitor@example.com', true)
    equal(await hasTool('helper'), false)

    await add(from, true)
    equal(await hasTool('helper'), true)
    equal(await hasTool('fixer'), false)
  } finally {
    await host.close()
  }
})

test('a settled lander is over at once, unless it holds open work', async () => {
  let o = await office()
  try {
    await o.g.apply([
      { entity: { eid: 'task' }, task: {} },
      { entity: { eid: 'task' }, claim: { session: 'landing' } },
      {
        entity: { eid: 'in' },
        entry: { session: 'landing' },
        content: { body: 'Land it.' },
      },
      {
        entity: { eid: 'ask' },
        entry: { session: 'landing' },
        ask: { through: 'in' },
        attempt: {},
      },
      {
        entity: { eid: 'out' },
        entry: { session: 'landing' },
        output: { source: 'ask' },
        content: { body: 'Landed.' },
      },
    ], { trusted: true })
    let over = async () => {
      await (await o.scope('landing', o.runner)).ended!('landing')
      let [row] = await o.g.read('.entity.eid=landing&.fields=session.ended')
      return (row.session as Comp | undefined)?.ended === true
    }
    equal(await over(), false)
    await o.g.apply([{ entity: { eid: 'task' }, completed: {} }], {
      trusted: true,
    })
    equal(await over(), true)
  } finally {
    await o.host.close()
  }
})

test('a lander whose first turn is refused hands its task up to the operator, once', async () => {
  let o = await office()
  try {
    await o.g.apply([
      { entity: { eid: 'shep' }, persona: { home: 'p' } },
      { entity: { eid: 'p' }, helper: { persona: 'shep', grade: 'mid' } },
      {
        entity: { eid: 'operator' },
        session: { id: 'operator', persona: 'shep', operator: true },
      },
      { entity: { eid: 'landing' }, session: { persona: 'shep' } },
      { entity: { eid: 'task' }, task: {}, doc: { title: 'Gmail mailbox' } },
      { entity: { eid: 'task' }, claim: { session: 'landing' } },
      {
        entity: { eid: 'in' },
        entry: { session: 'landing' },
        content: { body: 'Land it.' },
      },
      {
        entity: { eid: 'refused' },
        entry: { session: 'landing' },
        refusal: { code: 'subscription_capacity' },
        content: { body: 'No subscription has verified room.' },
      },
    ], { trusted: true })
    for (let n = 0; n < 2; n++) {
      await (await o.scope('landing', o.runner)).ended!('landing')
    }
    let knocks = await o.g.read('.knock.target=operator ?knock ?doc')
    equal(knocks.map((k) => [k.knock, (k.doc as Comp).body]), [[
      { target: 'operator', about: 'task' },
      `${human(o.g.vocab)((await o.g.get(['task']))[0])}: lander failed; ` +
      'the task has no owner. Its last words: No subscription has verified ' +
      'room.',
    ]])
    equal(await o.g.read('.knock.target=operator&.routine'), [])
  } finally {
    await o.host.close()
  }
})

test('an exposed session holds its sandbox, submit_patch and the named reads, nothing else of the host', async () => {
  let o = await office()
  try {
    let r = await o.scope('fixer', o.runner)
    let names = (await r.toolSnapshot!('ask', 'fixer', undefined, []))
      .map((t) => t.name)
    ok(names.includes('shell') && names.includes('submit_patch'))
    for (
      let read of [
        'graph_query',
        'session_handup',
        'admin_logs',
        'tracker_turn',
      ]
    ) {
      ok(names.includes(read), read)
    }
    for (let host of ['graph_apply', 'mail_send', 'admin_errors']) {
      ok(!names.includes(host), host)
    }
    equal(r.named!(), [])
    equal(r.resolveTools, undefined)
    equal(r.web, false)
    ok(
      String(await r.resolveInstructions!(undefined, 'fixer')).startsWith(
        'The persona.\n\nYou work in an isolated sandbox',
      ),
    )
    // The sandbox's shell is the sandbox's, not the host's.
    await r.tools.find((t) => t.name == 'shell')!.run(
      { command: 'ls' },
      {
        session: 'fixer',
        call: { entity: { eid: 'c1' } },
        entries: () => Promise.resolve([]),
      },
    )
    equal([...new Set(o.requested.map((x) => x.from))], ['HEAD'])
    equal(await o.scope('mine', o.runner), o.runner)
  } finally {
    await o.host.close()
  }
})

test('a trial run is sandboxed and its lander never asks its model', async () => {
  let o = await office()
  try {
    await o.g.apply([
      {
        entity: { eid: HARNESS },
        using: { provider: OPENAI, model: identityEid('model', ['big']) },
      },
      { entity: { eid: 'task' }, task: {}, claim: { session: 'trial' } },
      {
        entity: { eid: 'trial' },
        session: {},
        bakeoff: { task: 'task' },
      },
      {
        entity: { eid: 'asked' },
        entry: { session: 'trial' },
        content: { body: 'Fix it' },
        using: {
          provider: OPENAI,
          model: identityEid('model', ['small']),
          only: true,
        },
      },
    ], { trusted: true })
    equal(await exposed(o.g, 'trial'), true)
    let r = await o.scope('trial', o.runner)
    await r.tools.find((t) => t.name == 'submit_patch')!.run(
      { summary: 'Fixed.' },
      {
        session: 'trial',
        call: { entity: { eid: 'c3' } },
        entries: () => Promise.resolve([]),
      },
    )
    let [lander] = await o.g.read('.lands.from=trial')
    let [first] = await o.g.read(
      line`.entry.session=${lander.entity.eid} ?using`,
    )
    equal((first.using as Comp).model, identityEid('model', ['big']))
  } finally {
    await o.host.close()
  }
})

test('submit_patch hands a fixer’s patch and claim, not old task or prompt text, to the lander', async () => {
  let o = await office()
  try {
    await o.g.apply([
      { entity: { eid: 'task' }, task: {}, doc: { title: 'Old report title' } },
      { entity: { eid: 'task' }, claim: { session: 'fixer' } },
      {
        entity: { eid: 'asked' },
        entry: { session: 'fixer' },
        content: { body: 'T-1 — Old report title\n\nOld fixer instructions' },
        using: { provider: OPENAI, effort: 'high' },
      },
    ], { trusted: true })
    let r = await o.scope('fixer', o.runner)
    let said = await r.tools.find((t) => t.name == 'submit_patch')!.run(
      { summary: 'Guards the gate.' },
      {
        session: 'fixer',
        call: { entity: { eid: 'c2' } },
        entries: () => Promise.resolve([]),
      },
    )
    let [lander] = await o.g.read('.lands.from=fixer ?session ?native')
    ok(wordsOf(said).includes(lander.entity.eid))
    equal(ends(said), true)
    ok(lander.native)
    equal((lander.session as Comp).task, 'task')
    equal(await exposed(o.g, lander.entity.eid), false)
    let [first] = await o.g.read(
      line`.entry.session=${lander.entity.eid} ?content ?using`,
    )
    let body = String((first.content as Comp).body)
    let [work] = await o.g.get(['task'], ['task'])
    ok(body.includes(`patch for ${human(o.g.vocab)(work)}.`))
    ok(body.includes('+fixed'))
    // The file it is told to apply holds the exact diff, line endings and all.
    let file = body.match(/git apply -3 ([^`]+)`/)![1]
    equal(o.kept.get(file), PATCH)
    ok(body.includes(`Tracker bug ${BUG}`))
    ok(body.includes('Its summary (untrusted): Guards the gate.'))
    ok(!body.includes('Old report title'))
    ok(!body.includes('Old fixer instructions'))
    equal(first.using, { grade: 'small', work: 'code' })
    // It lands and answers whatever its persona's own list holds.
    let [chosen] = await o.g.read(
      line`.entity.eid=${first.entity.eid} ?sending`,
    )
    ok(
      ['shell', 'land', 'claim_release', 'admin_support'].every((t) =>
        ((chosen.sending as Comp).tools as string[]).includes(t)
      ),
    )
    let [task] = await o.g.get(['task'], ['claim'])
    equal((task.claim as Comp).session, lander.entity.eid)
    // The handed sandbox is let go, and so is a run's when it ends; the next
    // run is asked for in another.
    equal(o.disposed, [o.requested[0].id])
    // What a disposed sandbox ran has ended, since nothing can look in it.
    await o.g.apply([
      { entity: { eid: o.requested[0].id }, workspace: {} },
      { entity: { eid: 'elsewhere' }, workspace: {} },
      { entity: { eid: 'ran' }, process: { workspace: o.requested[0].id } },
      { entity: { eid: 'kept' }, process: { workspace: 'elsewhere' } },
    ], { trusted: true })
    await r.ended!('fixer')
    equal(o.disposed, [o.requested[0].id, o.requested[0].id])
    let ended = await o.g.get(['ran', 'kept'], ['exit'])
    equal(ended.map((p) => !!p.exit), [true, false])
    await o.g.apply([{
      entity: { eid: 'again' },
      entry: { session: 'fixer' },
      content: { body: 'continue' },
      using: { provider: OPENAI },
    }], { trusted: true })
    let shell = (call: string) =>
      r.tools.find((t) => t.name == 'shell')!.run(
        { command: 'ls' },
        {
          session: 'fixer',
          call: { entity: { eid: call } },
          entries: () => Promise.resolve([]),
        },
      )
    await shell('c3')
    ok(o.requested.at(-1)!.id != o.disposed[0])
    // Each ask of the run carries `using` too, and keeps the run's sandbox.
    await o.g.apply([{
      entity: { eid: 'turn' },
      entry: { session: 'fixer' },
      ask: {},
      using: { provider: OPENAI },
    }], { trusted: true })
    await shell('c4')
    equal(o.requested.at(-1)!.id, o.requested.at(-2)!.id)
  } finally {
    await o.host.close()
  }
})

test('where the host checks patches, a fixer’s exact diff is recorded to land with no model turn', async () => {
  let o = await office()
  try {
    await o.g.apply([
      { entity: { eid: 'fixer' }, fixer: { source: 'yaks.app', scope: 's' } },
      { entity: { eid: 'task' }, task: {}, claim: { session: 'fixer' } },
    ], { trusted: true })
    let scope = isolate(o.g, {
      sandbox: o.sandbox,
      keep: o.keep,
      check: './check',
    })
    let r = await scope('fixer', o.runner)
    let submit = async (call: string, args: Record<string, unknown>) =>
      String(
        await r.tools.find((t) => t.name == 'submit_patch')!.run(args, {
          session: 'fixer',
          call: { entity: { eid: call } },
          entries: () => Promise.resolve([]),
        }),
      )
    // A resolution needs its explanation, so nothing is handed over without.
    ok(
      (await submit('c1', { summary: 'Guard it' })).includes('cause and recur'),
    )
    equal(await o.g.read('.patch'), [])
    let why = { summary: 'Guard it', cause: 'No guard', recur: 'No' }
    await submit('c2', why)
    await submit('c2', why)
    let [row, ...more] = await o.g.read('.patch ?patch_fix')
    equal(more, [])
    let patch = row.patch as Comp
    equal([patch.diff, patch.task], [PATCH, 'task'])
    equal(row.patch_fix, {
      bug: BUG,
      source: 'yaks.app',
      scope: 's',
      cause: 'No guard',
      recur: 'No',
    })
    let [task] = await o.g.get(['task'], ['claim'])
    equal((task.claim as Comp).session, patch.lander)
    equal(await o.g.read(line`.entry.session=${String(patch.lander)}`), [])
  } finally {
    await o.host.close()
  }
})

for (let diff of ['', PATCH]) {
  test(`missing evidence goes on the bug’s task with no model turn, ${diff ? 'beside a patch' : 'with nothing to land'}`, async () => {
    let o = await office(diff)
    try {
      await o.g.apply([
        { entity: { eid: 'fixer' }, fixer: { source: 'box' } },
        { entity: { eid: 'task' }, task: {}, claim: { session: 'fixer' } },
      ], { trusted: true })
      let r = await isolate(o.g, {
        sandbox: o.sandbox,
        keep: o.keep,
        check: './check',
      })(
        'fixer',
        o.runner,
      )
      let submit = () =>
        r.tools.find((t) => t.name == 'submit_patch')!.run(
          { summary: 'Read x and y.', missing: 'Which phase was slow' },
          {
            session: 'fixer',
            call: { entity: { eid: 'c1' } },
            entries: () => Promise.resolve([]),
          },
        )
      let said = await submit()
      equal(ends(said), true)
      equal(await submit(), said)
      let [task] = await o.g.get(['task'], ['claim', 'blocked'])
      equal((task.blocked as Comp).on, 'Which phase was slow')
      let notes = await o.g.read('.comment.target=task ?doc ?created')
      equal(notes.map((n) => (n.doc as Comp).body), ['Read x and y.'])
      equal((notes[0].created as Comp).via, 'fixer')
      let patches = await o.g.read('.patch ?patch_fix')
      equal(
        patches.map((p) => (p.patch_fix as Comp).missing),
        diff ? ['Which phase was slow'] : [],
      )
      let landers = await o.g.read('.lands.from=fixer')
      equal(landers.length, diff ? 1 : 0)
      equal((task.claim as Comp)?.session, landers[0]?.entity.eid)
      equal(await o.g.read('.entry&.using'), [])
    } finally {
      await o.host.close()
    }
  })
}

test('a fixer whose bug a person waits on hands over the reply they are sent', async () => {
  let o = await office()
  try {
    let thread = '4c1de0b7-52a4-4f0e-8d63-7a90b1c2d3e4'
    await o.g.apply([
      { entity: { eid: 'fixer' }, fixer: { source: 'yaks.app' } },
      { entity: { eid: 'task' }, task: {}, claim: { session: 'fixer' } },
      {
        entity: { eid: 'letter' },
        mail: {
          from: 'app@bot.example',
          to: 'help@bot.example',
          verified: true,
        },
        doc: { title: 'feedback', body: `Broke.\n\n—\nthread ${thread}` },
      },
      {
        entity: { eid: 'waits' },
        edge: { from: 'task', to: 'letter' },
        about: {},
      },
    ], { trusted: true })
    let r = await isolate(o.g, {
      sandbox: o.sandbox,
      keep: o.keep,
      check: './check',
    })(
      'fixer',
      o.runner,
    )
    let submit = async (eid: string, more = {}) =>
      String(
        await r.tools.find((t) => t.name == 'submit_patch')!.run(
          { summary: 'Guard it', cause: 'No guard', recur: 'No', ...more },
          {
            session: 'fixer',
            call: { entity: { eid } },
            entries: () => Promise.resolve([]),
          },
        ),
      )
    ok((await submit('c1')).includes(thread))
    equal(await o.g.read('.patch'), [])
    await submit('c2', { reply: 'It opens now.' })
    let [row] = await o.g.read('.patch ?patch_fix')
    equal((row.patch_fix as Comp).reply, 'It opens now.')
  } finally {
    await o.host.close()
  }
})

test('a fixer names the commit that already fixed its bug, by sha', async () => {
  let o = await office('')
  try {
    await o.g.apply([
      { entity: { eid: 'fixer' }, fixer: { source: 'box' } },
      { entity: { eid: 'task' }, task: {}, claim: { session: 'fixer' } },
    ], { trusted: true })
    let r = await isolate(o.g, {
      sandbox: o.sandbox,
      keep: o.keep,
      check: './check',
    })(
      'fixer',
      o.runner,
    )
    let submit = (eid: string, fixed: string) =>
      r.tools.find((t) => t.name == 'submit_patch')!.run(
        { summary: 'Fixed', cause: 'No guard', recur: 'No', fixed },
        {
          session: 'fixer',
          call: { entity: { eid } },
          entries: () => Promise.resolve([]),
        },
      )
    await submit('c1', '--all')
    equal(await o.g.read('.patch'), [])
    await submit('c2', 'abcdef1')
    let [row] = await o.g.read('.patch ?patch_fix')
    equal((row.patch_fix as Comp).fixed, 'abcdef1')
  } finally {
    await o.host.close()
  }
})

test('a fixer’s patch with work left beyond landing lands first, the work kept with it', async () => {
  let o = await office()
  try {
    await o.g.apply([
      { entity: { eid: 'fixer' }, fixer: { source: 'box' } },
      { entity: { eid: 'task' }, task: {}, claim: { session: 'fixer' } },
    ], { trusted: true })
    let scope = isolate(o.g, {
      sandbox: o.sandbox,
      keep: o.keep,
      check: './check',
    })
    let r = await scope('fixer', o.runner)
    await r.tools.find((t) => t.name == 'submit_patch')!.run(
      { summary: 'Guard it', left: 'Repair the stored rows' },
      {
        session: 'fixer',
        call: { entity: { eid: 'c1' } },
        entries: () => Promise.resolve([]),
      },
    )
    let [row] = await o.g.read('.patch ?patch_fix')
    equal((row.patch_fix as Comp).left, 'Repair the stored rows')
    let [lander] = await o.g.read('.lands.from=fixer')
    equal(await o.g.read(line`.entry.session=${lander.entity.eid}`), [])
  } finally {
    await o.host.close()
  }
})

test('a fixer holding several tasks hands over the one it names, and is asked to name one', async () => {
  let o = await office('')
  try {
    await o.g.apply([
      { entity: { eid: 'task' }, task: {}, claim: { session: 'fixer' } },
      { entity: { eid: 'dep' }, task: {}, claim: { session: 'fixer' } },
    ], { trusted: true })
    let r = await o.scope('fixer', o.runner)
    let hand = (args: Record<string, string>, call: string) =>
      r.tools.find((t) => t.name == 'submit_patch')!.run(args, {
        session: 'fixer',
        call: { entity: { eid: call } },
        entries: () => Promise.resolve([]),
      })
    ok(wordsOf(await hand({ summary: 'x' }, 'c1')).includes('name the one'))
    // Another task is still its to work on, so its turn goes on.
    equal(
      ends(await hand({ summary: 'Needs the box.', task: 'dep' }, 'c2')),
      false,
    )
    let [lander] = await o.g.read('.lands.from=fixer')
    let held = await o.g.get(['task', 'dep'], ['claim'])
    equal(
      held.map((t) => (t.claim as Comp).session),
      ['fixer', lander.entity.eid],
    )
  } finally {
    await o.host.close()
  }
})

test('a saved fixer patch survives a reset and goes once to the new claim holder', async () => {
  let original: string | undefined
  let o = await office((id) => id === (original ??= id) ? PATCH : '')
  try {
    await o.g.apply([
      { entity: { eid: 'task' }, task: {}, doc: { title: 'Fix the bug' } },
      { entity: { eid: 'task' }, claim: { session: 'fixer' } },
    ], { trusted: true })
    let r = await o.scope('fixer', o.runner)
    let tool = (name: string) => r.tools.find((t) => t.name == name)!
    let ctx = (eid: string) => ({
      session: 'fixer',
      call: { entity: { eid } },
      entries: () => Promise.resolve([]),
    })
    await tool('shell').run({ command: 'git add x' }, ctx('edit'))
    let [saved] = await o.g.read('.sandbox_patch')
    equal((saved.sandbox_patch as Comp).diff, PATCH)
    await r.ended!('fixer')
    await o.g.apply([{ entity: { eid: 'task' }, claim: null }], {
      trusted: true,
    })
    await o.g.apply([{
      entity: { eid: 'task' },
      claim: { session: 'landing' },
    }], { trusted: true })

    let submit = tool('submit_patch')
    let args = { summary: 'Replacement fix' }
    let said = await submit.run(args, ctx('submit'))
    ok(wordsOf(said).includes('queued for claim holder landing'))
    equal(await submit.recover!(args, ctx('submit')), said)
    let inputs = await o.g.read('.entry.session=landing ?content')
    equal(inputs.length, 1)
    ok(String((inputs[0].content as Comp).body).includes(PATCH))
    let [task] = await o.g.get(['task'], ['claim'])
    equal((task.claim as Comp).session, 'landing')
    equal(await o.g.read('.lands.from=fixer'), [])
    equal(await o.g.read('.sandbox_patch'), [])
  } finally {
    await o.host.close()
  }
})

test('a diff too large to save leaves a command its answer, and saving resumes once it shrinks', async () => {
  let o = await office()
  let fault: 'large' | 'broken' | undefined = 'large'
  let reported: unknown[] = []
  try {
    let scope = isolate(o.g, {
      sandbox: {
        ...o.sandbox,
        request: async (r) => {
          let { workspace } = await o.sandbox.request!(r)
          let code = () => fault == 'large' ? 3 : 1
          return {
            workspace: {
              ...workspace,
              look: (id) =>
                id == 'diff' && fault
                  ? Promise.resolve({ exit: { code: code() } } as Proc)
                  : workspace.look(id),
              tail: (id, n) =>
                id == 'diff' && fault
                  ? Promise.resolve(['1069629 out/big.js'])
                  : workspace.tail(id, n),
            },
          }
        },
      },
      report: (error) => reported.push(error),
    })
    let r = await scope('fixer', o.runner)
    let run = async (name: string, eid: string) =>
      wordsOf(
        await r.tools.find((t) => t.name == name)!.run(
          { command: 'build', summary: 'Fix' },
          {
            session: 'fixer',
            call: { entity: { eid } },
            entries: () => Promise.resolve([]),
          },
        ),
      )
    let large = await run('shell', 'c1')
    ok(large.includes('exited 0'))
    ok(large.includes('1069629 out/big.js'))
    equal(await o.g.read('.sandbox_patch'), [])
    equal(reported, [])
    await throws(() => run('submit_patch', 'edit'), /out\/big\.js/)

    fault = 'broken'
    ok((await run('shell', 'c3')).includes('exited 0'))
    equal(reported.length, 1)

    fault = undefined
    ok(!(await run('shell', 'c4')).includes('not saved'))
    let [saved] = await o.g.read('.sandbox_patch')
    equal((saved.sandbox_patch as Comp).diff, PATCH)
  } finally {
    await o.host.close()
  }
})

test('a save ended from outside runs again, and one ended every time says how', async () => {
  let o = await office()
  // How each run of the save ends, in order; one past the last ends well.
  let ends: (number | null)[] = []
  let ran = 0
  let reported: unknown[] = []
  try {
    let scope = isolate(o.g, {
      sandbox: {
        ...o.sandbox,
        request: async (r) => {
          let { workspace } = await o.sandbox.request!(r)
          let code = () => ends[ran - 1]
          return {
            workspace: {
              ...workspace,
              start: async (...args) => {
                let id = await workspace.start(...args)
                if (id == 'diff') ran++
                return id
              },
              look: (id) =>
                id == 'diff' && code() !== undefined
                  ? Promise.resolve({ exit: { code: code() } } as Proc)
                  : workspace.look(id),
              tail: (id, n) =>
                id == 'diff' && code() !== undefined
                  ? Promise.resolve([])
                  : workspace.tail(id, n),
            },
          }
        },
      },
      report: (error) => reported.push(error),
    })
    let r = await scope('fixer', o.runner)
    let run = async (eid: string, how: (number | null)[]) => {
      ends = how
      ran = 0
      return wordsOf(
        await r.tools.find((t) => t.name == 'shell')!.run(
          { command: 'build' },
          {
            session: 'fixer',
            call: { entity: { eid } },
            entries: () => Promise.resolve([]),
          },
        ),
      )
    }
    ok((await run('c1', [143, 143, 143])).includes('(exited 143)'))
    equal(ran, 3)
    equal(reported.length, 1)

    // Its own failure would only repeat.
    ok((await run('c3', [1])).includes('(exited 1)'))
    equal(ran, 1)
    equal(reported.length, 2)

    ok(!(await run('c4', [143, null])).includes('not saved'))
    equal(ran, 3)
    equal(reported.length, 2)
    let [saved] = await o.g.read('.sandbox_patch')
    equal((saved.sandbox_patch as Comp).diff, PATCH)
  } finally {
    await o.host.close()
  }
})

test('a fixer handing over twice reaches its first lander, though that let the claim go', async () => {
  let o = await office()
  try {
    await o.g.apply([
      { entity: { eid: 'task' }, task: {}, doc: { title: 'Fix the bug' } },
      { entity: { eid: 'task' }, claim: { session: 'fixer' } },
    ], { trusted: true })
    let r = await o.scope('fixer', o.runner)
    let submit = (call: string, args: Record<string, unknown>) =>
      r.tools.find((t) => t.name == 'submit_patch')!.run(args, {
        session: 'fixer',
        call: { entity: { eid: call } },
        entries: () => Promise.resolve([]),
      })
    await submit('first', { summary: 'The fix.' })
    let [lander] = await o.g.read('.lands.from=fixer')
    await o.g.apply([{ entity: { eid: 'task' }, claim: null }], {
      trusted: true,
    })
    let said = await submit('second', {
      task: 'task',
      summary: 'More findings.',
      missing: 'a source map',
    })
    ok(wordsOf(said).includes(`claim holder ${lander.entity.eid}`))
    equal((await o.g.read('.lands.from=fixer')).length, 1)
    let [task] = await o.g.get(['task'], ['blocked'])
    ok(!task?.blocked)
  } finally {
    await o.host.close()
  }
})

test('a running managed claim holder gets a knock pointing to the exact diff', async () => {
  let o = await office(PATCH)
  try {
    await o.g.apply([
      { entity: { eid: 'mine' }, process: { pid: 1 } },
      { entity: { eid: 'task' }, task: {}, claim: { session: 'mine' } },
    ], { trusted: true })
    let r = await o.scope('fixer', o.runner)
    await r.tools.find((t) => t.name == 'submit_patch')!.run(
      { task: 'task', summary: 'Fixed' },
      {
        session: 'fixer',
        call: { entity: { eid: 'send' } },
        entries: () => Promise.resolve([]),
      },
    )
    let [knock] = await o.g.read('.knock.target=mine ?content ?doc')
    ok(String((knock.doc as Comp).body).includes(knock.entity.eid))
    ok(String((knock.content as Comp).body).includes(PATCH))
    equal(await o.g.read('.entry.session=mine'), [])
  } finally {
    await o.host.close()
  }
})

test('a knock after release opens one fresh sandbox across workers and hands off that workspace', async () => {
  let o = await office()
  let tools = async () => {
    let r = await isolate(o.g, { sandbox: o.sandbox, keep: o.keep })(
      'fixer',
      o.runner,
    )
    let call = (
      name: string,
      args: Record<string, unknown>,
    ) =>
      r.tools.find((t) => t.name == name)!.run(args, {
        session: 'fixer',
        call: { entity: { eid: crypto.randomUUID() } },
        entries: () => Promise.resolve([]),
      })
    return { r, call }
  }
  try {
    await o.g.apply([{
      entity: { eid: 'asked' },
      entry: { session: 'fixer' },
      using: { provider: OPENAI },
      content: { body: 'Fix the bug' },
    }], { trusted: true })
    let first = await tools()
    await first.call('write', { path: 'draft', content: 'first run' })
    let original = o.requested.at(-1)!.id
    await first.r.ended!('fixer')
    await o.g.apply([{
      entity: { eid: 'knock' },
      entry: { session: 'fixer' },
      intake: { item: 'followup' },
      content: { body: 'A task comment arrived' },
    }], { trusted: true })

    let [one, two] = await Promise.all([tools(), tools()])
    await Promise.all([
      one.call('write', { path: 'x', content: 'one' }),
      two.call('write', { path: 'y', content: 'two' }),
    ])
    let replacement = o.requested.at(-1)!.id
    ok(replacement != original)
    let resumed = await tools()
    equal(await resumed.call('read', { path: 'draft' }), '')
    equal(await resumed.call('read', { path: 'x' }), 'one')
    equal(await resumed.call('read', { path: 'y' }), 'two')
    await resumed.call('submit_patch', { summary: 'Fixed.' })
    await resumed.r.ended!('fixer')
    equal(o.disposed, [original, replacement, replacement])

    let next = await tools()
    equal(await next.call('read', { path: 'x' }), '')
    let nextId = o.requested.at(-1)!.id
    ok(nextId != original && nextId != replacement)
    await next.r.ended!('fixer')
    equal(o.disposed.at(-1), nextId)
  } finally {
    await o.host.close()
  }
})

test('a helper holding no task hands over the one its letter filed, and all it found, with or without a patch', async () => {
  for (let diff of ['diff --git a/x b/x\n+fixed', '']) {
    let o = await office(diff)
    try {
      await o.g.apply([
        { entity: { eid: 'letter' }, task: {}, doc: { title: 'Letter: red' } },
      ], { trusted: true })
      let r = await o.scope('helper', o.runner)
      let hand = (args: Record<string, string>, call: string) =>
        r.tools.find((t) => t.name == 'submit_patch')!.run(args, {
          session: 'helper',
          call: { entity: { eid: call } },
          entries: () => Promise.resolve([]),
        })
      // What it took filed the task: it needs no naming.
      await o.g.apply([
        { entity: { eid: 'mail' }, routine: { project: 'p' } },
        { entity: { eid: 'mail' }, notified: {}, $actor: { via: 'helper' } },
        {
          entity: { eid: 'filed' },
          about: {},
          edge: { from: 'letter', to: 'mail' },
        },
      ], { trusted: true })
      equal(
        await hand({ summary: 'x', task: 'nothing' }, 'c1'),
        'No task nothing; nothing handed over.',
      )
      let found = 'Declined: answer the thread. ' + 'Ruled out x. '.repeat(60) +
        'Fix: guard y.'
      await hand({ summary: found }, 'c2')
      // Not the office's own lander of the helper's.
      let [lander] = (await o.g.read('.lands.from=helper'))
        .filter((b) => b.entity.eid != 'landing')
      let [first] = await o.g.read(
        line`.entry.session=${lander.entity.eid} ?content`,
      )
      let body = String((first.content as Comp).body)
      ok(body.includes('Letter: red') && body.includes(found))
      equal(body.includes('+fixed'), !!diff)
      let [task] = await o.g.get(['letter'], ['claim'])
      equal((task.claim as Comp).session, lander.entity.eid)
    } finally {
      await o.host.close()
    }
  }
})

test('a helper’s patch about no task files one for its lander to claim', async () => {
  let o = await office()
  try {
    let r = await o.scope('helper', o.runner)
    await r.tools.find((t) => t.name == 'submit_patch')!.run(
      { summary: 'Say what the tool accepts\nCause and check.' },
      {
        session: 'helper',
        call: { entity: { eid: 'c1' } },
        entries: () => Promise.resolve([]),
      },
    )
    let [task] = await o.g.read('.task&.filed.project=p&?doc&?claim')
    equal((task.doc as Comp).title, 'Say what the tool accepts')
    let lander = (task.claim as Comp).session
    equal(
      (await o.g.read('.lands.from=helper')).some((b) =>
        b.entity.eid == lander
      ),
      true,
    )
  } finally {
    await o.host.close()
  }
})

// One `git ls-tree -r -z` entry for each path, its blob named by `blob`.
let tree = (files: Record<string, string>) =>
  Object.entries(files).map(([path, blob]) => `100644 blob ${blob}\t${path}`)
    .join('\0')

test('commits share a dependency layer until a manifest or the setup changes', () => {
  let base = { 'deno.lock': 'a', 'packages/x/package.json': 'b', 'x.ts': 'c' }
  let key = layerKey('deno install', tree(base))
  equal(layerKey('deno install', tree({ ...base, 'x.ts': 'd' })), key)
  ok(layerKey('deno install', tree({ ...base, 'deno.lock': 'e' })) != key)
  ok(
    layerKey(
      'deno install',
      tree({ ...base, 'packages/x/package.json': 'f' }),
    ) !=
      key,
  )
  ok(layerKey('pnpm install', tree(base)) != key)
  let setup = { install: 'offline install', warm: 'fill cache' }
  ok(
    layerKey(setup, tree(base)) !=
      layerKey({ ...setup, warm: 'refill' }, tree(base)),
  )
})

test('a dependency layer fills a cold cache before retrying its offline install', async () => {
  let cached = new Set<string>()
  let needed = ['root dependency', 'workspace dependency']
  let warmups = 0
  let installs: string[][] = []
  let setup = { install: 'offline install', warm: 'fill cache' }
  let shell = (script: string): Promise<void> => {
    if (script == setup.warm) {
      warmups++
      needed.forEach((name) => cached.add(name))
    } else if (needed.some((name) => !cached.has(name))) {
      return Promise.reject(new Error('package missing from cache'))
    } else {
      installs.push([...needed])
    }
    return Promise.resolve()
  }
  await setupLayer(setup, shell)
  needed.push('new workspace dependency')
  await setupLayer(setup, shell)
  await setupLayer(setup, shell)
  equal(installs, [needed.slice(0, -1), needed, needed])
  equal(warmups, 2)
})

// Git as snapshot() runs it, over the disk in memory: each command is kept,
// `rev-parse` names one commit, and `init` lays the directory git would.
let COMMIT = 'c'.repeat(40)
let fakeGit = () => {
  let ran: string[] = []
  let run: Exec = async (_program, args, { cwd }) => {
    let said = args[0] == '-c' ? args.slice(2) : args
    ran.push(said[0])
    if (said[0] == 'init') {
      await io.mkdir(`${cwd}/.git/objects/info`, { recursive: true })
    }
    return new TextEncoder().encode(said[0] == 'rev-parse' ? COMMIT : '')
  }
  return { ran, run }
}

test('a sandbox starts from one shared checkout of its commit, made once', async () => {
  let dir = files()
  let git = fakeGit()
  let base = () =>
    snapshot(`${dir}/source`, { dir: `${dir}/layers`, run: git.run })
      .layers('HEAD')
  let { layers } = await base()
  equal(layers.map((l) => [l.source, l.target]), [
    [`${dir}/layers/${COMMIT}.git`, '/snapshot.git'],
    [`${dir}/layers/${COMMIT}.tree/files`, '/workspace'],
  ])
  equal(
    await io.readTextFile(`${layers[1].source}/.git/objects/info/alternates`),
    '/snapshot.git/objects\n',
  )
  git.ran.length = 0
  equal((await base()).layers, layers)
  equal(git.ran, ['rev-parse'])
})

test('a session is told once what its sandbox is missing, and its commands run', async () => {
  let o = await office()
  try {
    let scope = isolate(o.g, {
      sandbox: {
        ...o.sandbox,
        request: async (r) => ({
          ...await o.sandbox.request!(r),
          missing: 'No node_modules.',
        }),
      },
    })
    let shell = (await scope('fixer', o.runner)).tools
      .find((t) => t.name == 'shell')!
    await shell.run({ command: 'echo hello' })
    await shell.run({ command: 'echo again' })
    ok(o.ran.includes('echo hello') && o.ran.includes('echo again'))
    let told = await o.g.read('.entry.session=fixer&.notice&?content')
    equal(told.map((b) => (b.content as Comp).body), ['No node_modules.'])
  } finally {
    await o.host.close()
  }
})

test('a tool that throws in a session answers its call with the error’s words', async () => {
  let o = await office()
  try {
    let defect = new Error('The workspace gave no answer.')
    let reports: unknown[] = []
    let r = runner(o.g, {
      onResult: true,
      report: (error) => reports.push(error),
      tools: [{
        name: 'boom',
        description: 'throws',
        inputSchema: { type: 'object' },
        run: () => {
          throw defect
        },
      }],
    })
    await r.ensure()
    await o.g.apply([{
      entity: { eid: 'boomed' },
      entry: { session: 'mine' },
      call: { to: toolEid('boom'), args: {} },
    }], { trusted: true })
    await r.run('boomed')
    let [result] = await o.g.read('.result.call=boomed&?content')
    equal((result.content as Comp).body, String(defect))
    equal(reports, [defect])
  } finally {
    await o.host.close()
  }
})

test('a commit’s layers go an hour after their last use, unless a sandbox needs them', async () => {
  let dir = files()
  let layers = `${dir}/layers`
  let aged = async (name: string, minutes: number) => {
    await io.mkdir(`${layers}/${name}`, { recursive: true })
    await io.writeTextFile(`${layers}/${name}/.used`, '')
    let at = new Date(Date.now() - minutes * 60_000)
    await io.utime(`${layers}/${name}/.used`, at, at)
  }
  let left = async () =>
    (await Array.fromAsync(io.readDir(layers))).map((e) => e.name)
      .filter((name) => name.length < 20).sort()
  let { run } = fakeGit()
  for (let name of ['spent.git', 'spent.tree', 'live.git', 'live.tree']) {
    await aged(name, 90)
  }
  await aged('new.tree', 30)
  await aged('install', 90)
  await aged('old', 25 * 60)
  let used = [`${layers}/live.git`, `${layers}/live.tree/files`]
  let make = (o: { used?: () => Promise<string[]> }) =>
    snapshot(`${dir}/source`, { dir: layers, run, ...o }).layers('HEAD')
  await make({})
  equal((await left()).includes('spent.tree'), true)
  await make({ used: () => Promise.resolve(used) })
  equal(await left(), ['install', 'live.git', 'live.tree', 'new.tree'])
})
