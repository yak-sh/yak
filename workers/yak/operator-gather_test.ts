// A burst of news is given together, so it costs one turn.
import { equal, ok, test } from '@yaks/testing'
import { system } from '@yaks/fp'
import { GATHER } from '@yaks/operator/operator-event'
import { directoryOf } from './directory.ts'
import { told } from './channels-host.ts'
import { hostedOperatorMemory } from './testing.ts'
import { operatorModel, promptOf } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'
import { platform } from './testing.ts'

let operatorService = await hostedOperatorService()

let operatorMemory = await hostedOperatorMemory()

let ahead = 0
let time = { ...system, now: () => Date.now() + ahead }
let p = platform('operator-gather', { SESSION_SECRET: 'secret' })
p.env.CLOCK = time
let [person, space] = [crypto.randomUUID(), crypto.randomUUID()]
let as = { 'x-yak-person': person, 'x-yak-role': 'owner' }
await directoryOf(p.env.STORE).apply({
  entities: [
    { entity: { eid: person }, person: {}, doc: { title: 'Ada' } },
    { entity: { eid: space }, space: { slug: 'books', store: 'books' } },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person, space, role: 'owner' },
    },
  ],
}, as)

let asked: string[] = []
let during: (() => Promise<unknown>) | undefined
let service = operatorService(
  p.env,
  { person, role: 'owner', space },
  operatorModel(async (req) => {
    asked.push(promptOf(req))
    let more = during
    during = undefined
    await more?.()
    return {
      id: crypto.randomUUID(),
      model: 'test-model',
      items: [{ kind: 'assistant', text: 'Noted.' }],
      cost: 0,
    }
  }),
  operatorMemory(undefined, { clock: time }),
)
// The space this store is, as its first session names it.
await service.store.g.apply([{
  entity: { eid: crypto.randomUUID() },
  session: {},
  operator_session: { person, space },
}], { trusted: true })
let note = (words: string) =>
  told(
    service.store,
    p.env,
    space,
    { id: words, to: person, words, needs: true, gather: 'feedback' },
    // What may need the person is kept as an event, never a line in a
    // conversation begun here.
    () => Promise.reject(new Error('no conversation begins here')),
  )
let work = () => service.drain(time.now() + 10_000)
let later = async () => {
  ahead += GATHER
  await work()
}

test('a burst costs one turn that reads all of it; what comes while it works joins it', async () => {
  let burst = Array.from({ length: 30 }, (_, i) => `note ${i}.`)
  await Promise.all(burst.map(note))
  await note(burst[3])
  await work()
  equal(asked.length, 0)

  during = () => note('while it works.')
  await later()
  for (let words of burst) ok(asked[0].includes(words))
  ok(asked.at(-1)!.includes('while it works.'))
  ok(asked.length <= 2)

  // Told again, a note costs nothing; a new one waits and starts another turn.
  let before = asked.length
  await note(burst[3])
  await later()
  equal(asked.length, before)
  await note('the next day.')
  await work()
  equal(asked.length, before)
  await later()
  equal(asked.length, before + 1)
  ok(asked.at(-1)!.includes('the next day.'))
})
