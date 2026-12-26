import { link } from '@yaks/edge'
import { kernel } from '@yaks/kernel'
import type { Comp } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { accountEid, limitRows, type Model, ModelError } from '@yaks/model'
import { line } from '@yaks/query'
import { equal, test, until } from '@yaks/testing'
import { tick, wakes } from '@yaks/wake'
import { wakeDoc } from '@yaks/wake/vocab'
import { effects } from '@yaks/workflow/effects'
import { plugins as workflows } from '@yaks/workflow/graph'
import { workflowDoc } from '@yaks/workflow/vocab'
import { seed } from './agent.ts'
import { HARNESS } from '@yaks/session/default'
import { local } from './local.ts'
import { hosted } from './store.ts'
import { memoryHost } from './memory_host.ts'
import { waiting } from './testing.ts'

let provider = (name: string) => identityEid('provider', [name])
let model = (name: string) => identityEid('model', [name])

test('a scheduled native turn selects a measured subscription, over pace when none is under, and waits while every one would spend money', async () => {
  let host = memoryHost({
    docs: [wakeDoc, workflowDoc],
    plugins: () => [kernel(), wakes(), ...workflows({})],
  })
  let g = host.graph
  host.fx.handle(effects(host))
  let asked: string[] = []
  let shouldFail = false
  let unexpected: Model = () => {
    asked.push('paid')
    throw new Error('Scheduled work reached the ordinary provider')
  }
  let plan = (name: 'claude' | 'codex'): Model =>
    Object.assign(
      () => unexpected({ model: '', items: [], tools: [] }),
      {
        subscription: {
          plan: name,
          model: (req: Parameters<Model>[0]) => {
            asked.push(`${req.account}/${req.model}`)
            if (shouldFail) throw new ModelError('limit', 'Plan limit reached')
            return Promise.resolve({
              id: crypto.randomUUID(),
              model: req.model,
              items: [{ kind: 'assistant' as const, text: 'probe ok' }],
            })
          },
        },
      },
    )
  let a = await local({
    h: hosted(host, host.close),
    providers: { codex: plan('codex'), claude: plan('claude') },
  })
  let claudeHome = '/fixture/claude', codexHome = '/fixture/codex'
  let now = Date.now()
  let fromNow = (hours: number) =>
    new Date(now + hours * 3_600_000).toISOString()
  let metered = (
    name: 'claude' | 'codex',
    used: number,
    overage: boolean | undefined,
  ) =>
    limitRows([{
      provider: name,
      account: accountEid(name == 'claude' ? claudeHome : codexHome),
      window: 10080,
      used,
      overage,
      resets: fromNow(96),
    }], fromNow(-1))
  let write = (bundles: Parameters<typeof g.apply>[0]) =>
    g.apply(bundles, { trusted: true })
  let fire = async (grade: string, work: string, realtime = false) => {
    let eid = crypto.randomUUID()
    await write([{
      entity: { eid },
      step: {
        match: `$w&.entity.eid=${eid}`,
        write: [
          {
            entity: { eid: '$probe' },
            native: {},
            session: { operator: false },
            doc: { title: eid },
          },
          {
            entity: { eid: '$input' },
            entry: { session: '$probe', seq: 1 },
            content: { body: 'Synthetic routing fixture' },
            using: { grade, work, ...realtime ? { realtime } : {} },
            sending: { tools: [] },
          },
        ],
      },
      wake: { at: fromNow(0) },
    }])
    await tick(g, now)
    await host.fx.work(g)
    // The turn ends, or waits for a subscription with room.
    let [{ entity: { eid: s } }] = await g.read(
      line`.native .doc.title=${eid}`,
    )
    let done = false
    let waited = until(async () => done || await waiting(g, s))
    await Promise.race([a.idle(s).then(() => done = true), waited])
    done = true
    await waited
    return await g.read(line`.entry.session=${s} *`)
  }
  try {
    await write([
      ...seed({ provider: 'openai', model: 'sol' }),
      ...seed({ provider: 'openai', model: 'astra' }),
      ...seed({ provider: 'openai', model: 'api-only' }),
      ...seed({ provider: 'codex', model: 'sol' }),
      ...seed({ provider: 'codex', model: 'astra' }),
      ...seed({ provider: 'claude', model: 'opus' }),
      ...seed({ provider: 'claude', model: 'fable' }),
      {
        entity: { eid: provider('openai') },
        provider: { plan: provider('codex') },
      },
      { entity: { eid: provider('codex') }, provider: { work: ['code'] } },
      link(
        HARNESS,
        'routes',
        link(provider('openai'), 'serves', model('sol')).entity.eid,
      ),
      ...['sol', 'api-only', 'opus', 'fable', 'astra'].map((name) => ({
        entity: { eid: model(name) },
        model: {
          grade: ['fable', 'astra'].includes(name) ? 'frontier' : 'strong',
        },
      })),
      ...[['claude', claudeHome], ['codex', codexHome]].map(([name, home]) => ({
        entity: { eid: accountEid(home) },
        account: { provider: provider(name), home, offered: true },
      })),
      ...metered('claude', 100, false),
      ...metered('codex', 100, true),
    ])
    // With none, the turn waits for one, unasked and unrefused.
    let waits = await fire('strong', 'code')
    equal(waits.filter((e) => e.ask || e.refusal).length, 0)
    equal(asked, [])

    // Over pace, work nobody waits on waits; realtime work runs on the
    // account with the most room.
    await write(metered('claude', 50, false))
    await fire('strong', 'code')
    equal(asked, [])
    await fire('strong', 'code', true)
    equal(asked, [`${claudeHome}/opus`])

    await write(metered('codex', 10, true))
    let routed = (await fire('strong', 'code')).find((e) => e.ask)
    equal((routed?.using as Comp)?.account, accountEid(codexHome))
    equal(asked.at(-1), `${codexHome}/sol`)
    equal((await fire('frontier', 'design')).filter((e) => e.ask).length, 0)
    equal(asked.length, 2)

    await write([
      ...metered('claude', 30, false),
      ...limitRows([{
        provider: 'claude',
        account: accountEid(claudeHome),
        window: 10080,
        used: 49,
        model: model('fable'),
        resets: fromNow(96),
      }], fromNow(-1)),
    ])
    await fire('frontier', 'design')
    equal(asked.at(-1), `${claudeHome}/fable`)

    // A provider's quota failure never moves the transcript onto the
    // ordinary model route, even while a different plan advertises room.
    // Leave both under pace, with more weekly room on Claude.
    await write(metered('codex', 35, true))
    shouldFail = true
    let exhausted = await fire('strong', 'code')
    equal(exhausted.filter((e) => e.ask).length, 1)
    equal(asked.at(-1), `${claudeHome}/opus`)
    equal(exhausted.filter((e) => (e.notice as Comp)?.moved_from).length, 0)
    equal(asked.length, 4)
  } finally {
    await a.close()
  }
})
