/** The session runner over a graph in memory (./memory_testing.ts), for
 * checking what a turn writes with no pool or composed host. */

import { identityEid } from '@yaks/graph'
import { type Deps, settle, transcript } from '@yaks/session'
import { passing } from '../session/run.ts'
import { memory as host } from './memory_testing.ts'

/** The provider and model every input here asks for. */
export let using = {
  provider: identityEid('provider', ['openai']),
  model: identityEid('model', ['gpt-6-astra']),
}

/** A graph in memory holding that provider and model, and the holder a run
 * names. */
export let memory = async () => {
  let h = host()
  await h.g.apply([
    { entity: { eid: 'runner' } },
    { entity: { eid: using.provider }, provider: { name: 'openai' } },
    { entity: { eid: using.model }, model: { name: 'gpt-6-astra' } },
  ], { trusted: true })
  return h
}

/** `settle` called as a harness's effects call it: each line a person adds
 * runs its transcript. */
export let runner = (
  { h, ...deps }:
    & { h: Awaited<ReturnType<typeof memory>> }
    & Partial<Deps>
    & { model: Deps['model'] },
) => {
  let started = new Set<string>()
  let broke: unknown[] = []
  let run = (id: string) => {
    started.add(id)
    settle(h.g, id, { tools: [], ...deps, holder: 'runner' })
      .catch((error) => broke.push(error))
  }
  let send = async (id: string, body: string) => {
    await h.g.apply([{
      entity: { eid: crypto.randomUUID() },
      entry: { session: id },
      content: { body },
      using,
    }])
    run(id)
  }
  // Waits out the run over `id`; a run that threw fails the test.
  let idle = async (id: string) => {
    await passing(h.g, id)?.catch(() => {})
    if (broke.length) throw broke.shift()
  }
  return {
    send,
    idle,
    start: async (body: string) => {
      let id = crypto.randomUUID()
      await h.g.apply([{ entity: { eid: id }, session: { id } }])
      await send(id, body)
      return id
    },
    resume: async () => {
      for (let b of await h.g.read('.session&*')) run(b.entity.eid)
    },
    transcript: (id: string) => transcript(h.g, id),
    close: async () => {
      await Promise.all([...started].map(idle))
    },
  }
}
