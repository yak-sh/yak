// A session that names no model asks the offering the router chooses among
// those the harness routes, and records why; one that names a model keeps it.
import { line } from '@yaks/query'
import { equal, test, until } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import type { Model } from '@yaks/model'
import { type Comp, identityEid } from '@yaks/graph'
import { link } from '@yaks/edge'
import {
  defaultUsing,
  filledUsing,
  HARNESS,
  pin,
  usingFor,
} from '@yaks/session/default'
import { seed } from './agent.ts'
import { local } from './local.ts'
import { waiting } from './testing.ts'
import { memory } from './memory.ts'

let P = (name: string) => identityEid('provider', [name])
let M = (name: string) => identityEid('model', [name])

test('the default is the routed offering whose plan has the most usage left', async () => {
  let h = memory()
  let asked: string[] = []
  let fake = (provider: string): Model => (request) => {
    asked.push(`${provider} ${request.model}`)
    return Promise.resolve({
      id: 'r' + asked.length,
      model: request.model,
      items: [{ kind: 'assistant', text: 'ok' }],
    })
  }
  // Every provider the graph seeds is faked: a machine signed in to Codex
  // would otherwise lend its own `codex` beside them.
  let a = await local({
    h,
    providers: {
      openai: fake('openai'),
      claude: fake('claude'),
      codex: fake('codex'),
    },
  })
  // Two providers serve sol, so a session names the offering it wants.
  let sol = link(P('openai'), 'serves', M('sol')).entity.eid
  let week = (provider: string, used: number) => ({
    entity: { eid: provider + '-week' },
    rate_limit: {
      provider: P(provider),
      window: 10080,
      used,
      resets: '2999-01-01T00:00:00.000Z',
    },
  })
  // The first input of a session started with `o`: what it asks and why.
  let start = async (o?: { model: string }) => {
    let s = await a.start('hello', o)
    await a.idle(s)
    let [input] = await h.g.read(line`.entry.session=${s}&.using&!ask&*`)
    let [ask] = await h.g.read(line`.entry.session=${s}&.ask&*`)
    // The ask records what was served, and the reason stays on the input.
    equal(ask.using, {
      provider: (input.using as Comp).provider,
      model: (input.using as Comp).model,
    })
    return (input.using as Comp).why
  }
  try {
    await h.g.apply([
      ...seed({ provider: 'openai', model: 'sol' }),
      ...seed({ provider: 'claude', model: 'opus' }),
      ...seed({ provider: 'codex', model: 'sol' }),
      // openai, signed in with the ChatGPT grant, spends the plan codex reads.
      { entity: { eid: P('openai') }, provider: { plan: P('codex') } },
      link(HARNESS, 'routes', sol),
      link(
        HARNESS,
        'routes',
        link(P('claude'), 'serves', M('opus')).entity.eid,
      ),
    ], { trusted: true })
    // No plan has a reading: the harness's own `using` answers.
    equal(await start(), undefined)
    await h.g.apply([week('claude', 84), week('codex', 82)], { trusted: true })
    equal(
      await start(),
      'sol has 18% of its week left, opus has 16% of its week left',
    )
    await h.g.apply([week('codex', 90)], { trusted: true })
    equal(
      await start(),
      'opus has 16% of its week left, sol has 10% of its week left',
    )
    equal(await start({ model: sol }), undefined)
    // A project routes its own work, whatever the harness's default reads.
    await h.g.apply([
      { entity: { eid: 'p' }, project: {}, doc: { title: 'Project' } },
      link('p', 'routes', sol),
    ], { trusted: true })
    equal(await usingFor(h.g, 'p'), {
      provider: P('openai'),
      model: M('sol'),
      why: 'sol has 10% of its week left',
    })
    // A pin wins over usage: Astra, on the plan Sol spends, read after it.
    await h.g.apply([
      ...seed({ provider: 'openai', model: 'astra' }),
      link(
        HARNESS,
        'routes',
        link(P('openai'), 'serves', M('astra')).entity.eid,
        2,
      ),
    ], { trusted: true })
    equal(
      await start(),
      'opus has 16% of its week left, sol has 10% of its week left, ' +
        'astra has 10% of its week left',
    )
    await pin(h.g, 'astra')
    equal(await start(), 'astra is pinned')
    await pin(h.g, 'opus')
    equal(await start(), 'opus is pinned')
    await assertRejects(() => pin(h.g, 'luna'), Error, 'sol, opus, astra')
    // Cleared, routing resumes.
    await pin(h.g)
    await h.g.apply([week('claude', 95)], { trusted: true })
    equal(
      (await start())?.toString().split(',')[0],
      'sol has 10% of its week left',
    )
    equal(asked.map((line) => line.split(' ')[1]).slice(1), [
      'sol',
      'opus',
      'sol',
      'opus',
      'astra',
      'opus',
      'sol',
    ])

    // A tier config takes the automatic lane even with legacy offers on the
    // graph. The model pin remains an explicit choice.
    await h.g.apply([{
      entity: { eid: HARNESS },
      using: { grade: 'strong', work: 'code' },
    }], { trusted: true })
    equal(await defaultUsing(h.g), { grade: 'strong', work: 'code' })
    // With no subscription room, the turn waits for one, unasked.
    let s = await a.start('hello')
    equal(
      await until(() => waiting(h.g, s)),
      'No subscription has verified room.',
    )
    equal(await h.g.read(line`.entry.session=${s} .refusal`), [])
    equal(asked.at(-1), 'openai sol')
    await pin(h.g, 'opus')
    equal(await start(), 'opus is pinned')
    await pin(h.g)
    equal(await start({ model: sol }), undefined)
  } finally {
    await a.close()
  }
})

test('an entry whose using names no model asks what its session’s project routes', async () => {
  let h = memory()
  let asked: string[] = []
  let fake = (provider: string): Model => (request) => {
    asked.push(`${provider} ${request.model} ${request.effort}`)
    return Promise.resolve({
      id: 'r' + asked.length,
      model: request.model,
      items: [{ kind: 'assistant', text: 'ok' }],
    })
  }
  let a = await local({
    h,
    providers: {
      openai: fake('openai'),
      claude: fake('claude'),
      codex: fake('codex'),
    },
  })
  // Written as a workflow step writes a session: rows, through no tool.
  let write = async (s: string, using: Comp, project?: string) => {
    await h.g.apply([
      {
        entity: { eid: s },
        session: {},
        native: {},
        ...project ? { filed: { project } } : {},
      },
      {
        entity: { eid: s + '-1' },
        entry: { session: s, seq: 1 },
        content: { body: 'hello' },
        using,
      },
    ], { trusted: true })
    await until(async () =>
      (await h.g.read(line`.entry.session=${s}&.output`)).length > 0
    )
    let [ask] = await h.g.read(line`.entry.session=${s}&.ask&*`)
    return ask.using
  }
  try {
    await h.g.apply([
      ...seed({ provider: 'openai', model: 'sol' }),
      ...seed({ provider: 'openai', model: 'astra' }),
      { entity: { eid: 'p' }, project: {}, doc: { title: 'Project' } },
      // A route is weighed by what its plan has left, so it needs a reading.
      {
        entity: { eid: 'openai-week' },
        rate_limit: {
          provider: P('openai'),
          window: 10080,
          used: 10,
          resets: '2999-01-01T00:00:00.000Z',
        },
      },
      link(
        'p',
        'routes',
        link(P('openai'), 'serves', M('astra')).entity.eid,
      ),
      {
        entity: { eid: HARNESS },
        using: { provider: P('openai'), model: M('sol') },
      },
    ], { trusted: true })
    equal(await write('filed', { effort: 'low' }, 'p'), {
      provider: P('openai'),
      model: M('astra'),
      why: 'astra has 90% of its week left',
      effort: 'low',
    })
    equal(await write('unfiled', {}), {
      provider: P('openai'),
      model: M('sol'),
    })
    equal(asked, ['openai astra low', 'openai sol undefined'])
  } finally {
    await a.close()
  }
})

test('a project whose routes have no reading says the default answered', async () => {
  let h = memory()
  try {
    await h.g.apply([
      ...seed({ provider: 'openai', model: 'sol' }),
      ...seed({ provider: 'claude', model: 'opus' }),
      { entity: { eid: 'p' }, project: {}, doc: { title: 'Project' } },
      {
        entity: { eid: 's' },
        session: {},
        native: {},
        filed: { project: 'p' },
      },
      link('p', 'routes', link(P('claude'), 'serves', M('opus')).entity.eid),
      link(HARNESS, 'routes', link(P('openai'), 'serves', M('sol')).entity.eid),
      { entity: { eid: HARNESS }, using: { grade: 'strong', work: 'code' } },
    ], { trusted: true })
    let why = 'the project routes opus, but no plan there has a usage ' +
      'reading, so the harness default answers'
    equal(await usingFor(h.g, 'p'), { grade: 'strong', work: 'code', why })
    // A session whose entry names no model keeps the reason for its ask.
    equal(await filledUsing(h.g, { effort: 'low' }, 's'), {
      grade: 'strong',
      work: 'code',
      why,
      effort: 'low',
    })
    // The default's own reason follows.
    await pin(h.g, 'sol')
    equal((await usingFor(h.g, 'p')).why, `${why}: sol is pinned`)
    // The project's route answers once it can.
    await pin(h.g, 'opus', { of: 'p' })
    equal((await usingFor(h.g, 'p')).why, 'opus is pinned')
  } finally {
    await h.close()
  }
})
