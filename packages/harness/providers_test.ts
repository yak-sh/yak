import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import type { Mark, Model, Request } from '@yaks/model'
import { type Comp, identityEid } from '@yaks/graph'
import { link } from '@yaks/edge'
import { toolEid } from '@yaks/tools'
import { sessionTools } from '@yaks/session'
import { agent, seed } from './agent.ts'
import { local } from './local.ts'
import { memory } from './memory.ts'

const P = (name: string) => identityEid('provider', [name])
const M = (name: string) => identityEid('model', [name])
test('OpenRouter provider uses UUIDs and is selected per session/ask, including switched context', async () => {
  const h = memory()
  const seen: [string, Request][] = []
  const fake = (provider: string): Model =>
    Object.assign((req: Request) => {
      seen.push([provider, req])
      return Promise.resolve({
        id: provider + seen.length,
        model: req.model,
        items: [{ kind: 'assistant' as const, text: provider }],
      })
    }, {
      mark: (): Mark =>
        provider === 'openai'
          ? { openai: { response_id: 'oa' } }
          : { openrouter: { response_id: 'or' } },
      anchor: (b: Record<string, unknown>) =>
        provider === 'openai' && b.openai ? 'oa' : undefined,
    })
  const a = agent({
    h,
    name: 'gpt-6-astra',
    provider: 'openai',
    providers: { openai: fake('openai'), openrouter: fake('openrouter') },
  })
  try {
    await h.g.apply(seed({ provider: 'openrouter', model: 'vendor/model' }))
    const s = await a.start('initial')
    await a.idle(s)
    await h.g.apply([{
      entity: { eid: crypto.randomUUID() },
      entry: { session: s },
      content: { body: 'switch' },
      using: { provider: P('openrouter'), model: M('vendor/model') },
    }])
    await a.idle(s)
    assertEquals(seen.map(([p]) => p), ['openai', 'openrouter'])
    assertEquals(seen[1][1].anchor, undefined)
    assert(
      seen[1][1].items.some((i) =>
        i.kind === 'user' && i.text.endsWith('initial')
      ),
    )
    const transcript = await a.transcript(s)
    assert(transcript.some((b) => b.openrouter))
    await h.g.apply([{
      entity: { eid: crypto.randomUUID() },
      entry: { session: s },
      content: { body: 'mismatch' },
      using: { provider: P('openai'), model: M('vendor/model') },
    }])
    await a.idle(s)
    // The explicit provider is asked even before it has confirmed an offering.
    assertEquals(seen.at(-1)?.[0], 'openai')
  } finally {
    await a.close()
  }
})
test('explicit default provider seeds correctly and custom model override remains usable', async () => {
  const a = agent({
    h: memory(),
    provider: 'openrouter',
    name: 'vendor/model',
    model: (req) => Promise.resolve({ id: 'r', model: req.model, items: [] }),
  })
  try {
    const s = await a.start('work')
    await a.idle(s)
    const entries = await a.transcript(s)
    assertEquals(
      (entries.find((b) => b.ask)?.ask as { to: string }).to,
      M('vendor/model'),
    )
  } finally {
    await a.close()
  }
})

test('fork and spawn selecting an existing model are served by a provider that serves it', async () => {
  const h = memory()
  const seen: string[] = []
  const a = await local({
    h,
    name: 'gpt-6-astra',
    providers: {
      openai: (req) => {
        seen.push('openai')
        return Promise.resolve({
          id: 'oa',
          model: req.model,
          items: [{ kind: 'assistant', text: 'parent' }],
        })
      },
      openrouter: (req) => {
        seen.push('openrouter')
        return Promise.resolve({
          id: 'or',
          model: req.model,
          items: [{ kind: 'assistant', text: 'child' }],
        })
      },
    },
  })
  try {
    await h.g.apply(seed({ provider: 'openai', model: 'gpt-6-astra' }))
    await h.g.apply(seed({ provider: 'openrouter', model: 'vendor/child' }))
    const parent = await a.start('parent')
    await a.idle(parent)
    for (const kind of ['fork', 'spawn']) {
      const entries = await a.transcript(parent)
      const tool = a.tools.find((t) => t.name === kind)!
      const eid = crypto.randomUUID()
      await h.g.apply([{
        entity: { eid },
        entry: { session: parent },
        call: { to: toolEid(kind), id: eid, args: {} },
      }])
      const child = await tool.run({
        prompt: 'child task',
        model: M('vendor/child'),
      }, {
        session: parent,
        entries: () => Promise.resolve(entries),
        call: { entity: { eid } },
      })
      await a.idle(String(child))
      const input = (await a.transcript(String(child))).find((b) =>
        (b.content as { body?: string })?.body === 'child task'
      )!
      // openai does not serve the child's model, so the provider is left to
      // the one that does
      assertEquals((input.using as Comp).provider, undefined)
    }
    assertEquals(seen.filter((p) => p == 'openrouter').length, 2)
  } finally {
    await a.close()
  }
})

test('helpers asking for a model nobody has answered yet each ask the provider in force', async () => {
  const h = memory()
  const a = agent({
    h,
    tools: sessionTools(h.g),
    name: 'gpt-6-astra',
    provider: 'openai',
    model: (req) => Promise.resolve({ id: 'r', model: req.model, items: [] }),
  })
  try {
    const parent = await a.start('parent')
    await a.idle(parent)
    const spawn = a.tools.find((t) => t.name === 'spawn')!
    const using = async () => {
      const entries = await a.transcript(parent)
      const eid = crypto.randomUUID()
      await h.g.apply([{
        entity: { eid },
        entry: { session: parent },
        call: { to: toolEid('spawn'), id: eid, args: {} },
      }])
      const child = String(
        await spawn.run({ prompt: 'child', model: 'gpt-7-new' }, {
          session: parent,
          entries: () => Promise.resolve(entries),
          call: { entity: { eid } },
        }),
      )
      const input = (await a.transcript(child)).find((b) => b.using)!
      return (input.using as Comp).provider
    }
    // the first asks for the name, which stays pending until answered
    assertEquals([await using(), await using()], [P('openai'), P('openai')])
  } finally {
    await a.close()
  }
})

test('provider sign-ins are not MCP authorization targets', async () => {
  let h = memory()
  await h.g.apply(seed({ provider: 'openrouter', model: 'vendor/model' }))
  let a = await local({ h })
  try {
    assertEquals((await a.authorizeMCP('list')).servers, [])
  } finally {
    await a.close()
  }
})

test('a model two providers serve is asked by the named one, by its name for it', async () => {
  const h = memory()
  const seen: [string, string][] = []
  const fake = (provider: string): Model => (req) => {
    seen.push([provider, req.model])
    return Promise.resolve({ id: 'r', model: req.model, items: [] })
  }
  const a = agent({
    h,
    name: 'gpt-6-astra',
    provider: 'openai',
    providers: { openai: fake('openai'), openrouter: fake('openrouter') },
  })
  const ask = async (using: Comp) => {
    const s = await a.start('go')
    await a.idle(s)
    await h.g.apply([{
      entity: { eid: crypto.randomUUID() },
      entry: { session: s },
      content: { body: 'again' },
      using,
    }])
    await a.idle(s)
  }
  try {
    await h.g.apply([{
      ...link(P('openrouter'), 'serves', M('gpt-6-astra')),
      serves: { name: 'openai/gpt-6-astra' },
    }, { entity: { eid: P('openrouter') }, provider: { name: 'openrouter' } }])
    await ask({ provider: P('openrouter'), model: M('gpt-6-astra') })
    // two reachable providers serve it and none is named: refused, not asked
    await ask({ model: M('gpt-6-astra') })
    assertEquals(seen, [
      ['openai', 'gpt-6-astra'],
      ['openrouter', 'openai/gpt-6-astra'],
      ['openai', 'gpt-6-astra'],
    ])
  } finally {
    await a.close()
  }
})
