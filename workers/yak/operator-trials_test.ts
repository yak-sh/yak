// A space's trial round run in its Operator's store: asked of the space's
// providers and paid from its budget, stopped when the budget is spent, the
// conversation it was capped from told once it is over, and a member's pick
// written as theirs.
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { type Bundle, mint } from '@yaks/graph'
import type { Model } from '@yaks/model'
import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { load } from '@yaks/trial/round'
import type { RoundFile } from '@yaks/trial/skill'
import { own } from '@yaks/operator/operator-own'
import { directoryOf, stamp } from './directory.ts'
import { monthOf } from '@yaks/billing/meter'
import { operatorMemory } from '@yaks/operator/testing'
import { drain } from '@yaks/operator/operator-drain'
import { publicity, spaceTrials } from '@yaks/operator/operator-trials'
import { r2RawObjects } from '@yaks/platform/bucket'
import { accountOf } from './meter.ts'
import { platform } from './testing.ts'

let p = platform('operator trials')
let dir = directoryOf(p.env.STORE)

let file: RoundFile = {
  key: 'r1',
  title: 'Shorter pitches',
  skill: 'pitching',
  output: ['headline'],
  using: { provider: 'fake', model: 'fake-1' },
  writers: { task: 'Pitch $case', skilled: 'Follow:\n$skill\nPitch $case' },
  variants: [
    { key: 'now', title: 'As it is', body: 'write long' },
    { key: 'short', title: 'Shorter', body: 'write short', from: 'now' },
  ],
  cases: [{ key: 'bakery', title: 'Bakery', body: 'a bakery' }],
  plan: {
    variants: ['now', 'short'],
    cases: ['bakery'],
    personas: [false],
    paired: true,
  },
}

// A space with `dollars` to spend, its store with the round planned and its
// cap set by the space, and a model at a tenth of a cent a call.
let ran = async (dollars: number) => {
  let eid = mint()
  await stamp(p.env, {
    entities: [{
      entity: { eid },
      space: { slug: 'trials-' + eid, store: eid },
      budget: { dollars },
      starter: { dollars: 0 },
      meter: { month: monthOf(new Date()), models: 0 },
    }],
  })
  let asked: string[] = []
  let price = { input: 1, output: 10 }
  let fake: Model = Object.assign((req: Parameters<Model>[0]) => {
    let text = (req.items[0] as { text: string }).text
    asked.push(text)
    return Promise.resolve({
      id: mint(),
      model: req.model,
      items: [{
        kind: 'assistant' as const,
        text: '```json\n' +
          JSON.stringify({
            headline: text.includes('short') ? 'Short' : 'Long',
          }) + '\n```',
      }],
      usage: { input_tokens: 100, output_tokens: 20 },
    })
  }, {
    // What a provider lists of its model: its window and its price.
    info: (name: string) => Promise.resolve({ name, context: 100_000, price }),
  })
  let store = operatorMemory()
  let [session, person] = [mint(), mint()]
  store.fx.handle(
    spaceTrials({
      store,
      directory: () => dir,
      account: accountOf(p.env),
      objects: () => r2RawObjects(p.env.BLOBS),
      site: p.env,
      lent: {
        models: { fake },
        priced: () => Promise.resolve(price),
        provider: 'fake',
        name: 'fake-1',
      },
      conversing: () => Promise.resolve({ session }),
    }).handlers,
  )
  await store.g.apply([{
    entity: { eid: session },
    session: {},
    operator_session: { space: eid, person, conversation: true },
  }], { trusted: true })
  let space = { by: eid, via: session }
  let { round } = await load(store.g, file, space)
  await store.g.apply([{
    entity: { eid: round },
    capped: { dollars: 1 },
    $actor: space,
  }], { trusted: true })
  await drain(store)
  let written = (await store.g.read('.writing *'))
    .filter((b) => (b.writing as { output?: unknown }).output)
  let told = await store.g.read(line`.entry.session=${session}&*`)
  assertEquals(await store.g.read('.notification'), [])
  return { store, eid, asked, written, told, round }
}

test("a round is asked of the space's providers and paid from its budget", async () => {
  let { eid, asked, written, told } = await ran(1)
  assertEquals(asked.length, 2)
  assertEquals(written.length, 2)
  let used = (await dir.at(eid))!.meter!.models
  // 100 tokens in at $1 and 20 out at $10 a million, twice.
  assert(Math.abs(used - 0.0006) < 1e-9, String(used))
  assertEquals(told.map((b) => !!b.notice), [true])
  assertStringIncludes(
    String((told[0].content as { body: string }).body),
    '“Shorter pitches” ran: 2 of its writers and judges came back, for under a cent.',
  )
})

test('a space whose budget is spent asks nothing, and its conversation hears why', async () => {
  let { asked, written, told } = await ran(0)
  assertEquals([asked.length, written.length], [0, 0])
  assertStringIncludes(
    String((told[0].content as { body: string }).body),
    '2 left unasked, stopped by',
  )
})

test('a member picks through the tools as themselves, though the space writes the calls, and picking again changes it', async () => {
  let { store, eid, round } = await ran(1)
  let person = mint()
  let kept = own(store, { person, member: true }, {
    with: { '@yaks/trial': { picker: person } },
  })
  let use = async (name: string, args: Record<string, unknown>) => {
    let out = await kept.tools.find((t) => t.name == name)!.run({
      entity: { eid: mint() },
      call: { args },
      $actor: { by: eid },
    }, kept.graph) as Bundle[]
    return String(
      (out.find((b) => b.content)?.content as { body: string }).body,
    )
  }
  let shown = await use('trial_pairs', { round })
  assertStringIncludes(shown, 'Pair 1 of 1 (Bakery)')
  assert(!shown.includes('Shorter'), 'a pair never says which variant wrote it')
  for (let chose of ['first', 'second']) {
    await use('trial_pick', { round, pair: 1, chose, why: 'clearer' })
  }
  let taps = await store.g.read('.preference *')
  assertEquals(taps.length, 1)
  let [tap] = taps
  assertEquals((tap.created as { by: string }).by, person)
  assertEquals(
    (tap.preference as { chose: string }).chose,
    (tap.preference as { second: string }).second,
  )
  assertStringIncludes(await use('trial_pairs', { round }), 'every pair')
})

test("whoever brings a round's cases hears they go public, on the skill's page once it has one", async () => {
  let { store, eid, round } = await ran(1)
  let [row] = await store.g.get([round])
  let skill = String((row.round as { skill: string }).skill)
  let before = await publicity(dir, p.env, row)
  assertStringIncludes(before, 'once a member picks in this round')
  assertStringIncludes(before, 'if it is ever published')
  await stamp(p.env, {
    entities: [{
      entity: { eid: skill },
      skill: {},
      doc: { title: 'pitching', body: 'Use for pitches.' },
      published: { name: 'pitching-' + eid, version: 1, space: eid },
    }],
  })
  assertStringIncludes(
    await publicity(dir, p.env, row),
    `show on the skill's public page, https://yaks.app/skills/pitching-${eid}`,
  )
})
