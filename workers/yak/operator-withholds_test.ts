// What a directory listing withholds (@yaks/connector/listings `withholdsOf`) holds
// for the Operator work it asks for, and for what that work leaves behind.
import { equal, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { line } from '@yaks/query'
import type { Item, Request } from '@yaks/model'
import { withholdsOf } from '@yaks/connector/listings'
import { agentEid } from '@yaks/platform/instrument'
import { preparedPlatform as platform } from './testing.ts'
import { callable, operatorModel } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'
import { calls } from '../../packages/operator/testing-kernel.ts'

let operatorService = await hostedOperatorService()

let p = platform('operator-withholds')
let person = mint()
let eid = await p.dir.mint(person, 'easel', 'Easel', {
  'x-yak-person': person,
  'x-yak-role': 'owner',
})
let space = (await p.dir.at(eid))!
let asked: Request[] = []
let service = operatorService(p.env, { person, space: eid, role: 'owner' }, {
  directory: () => p.dir,
  ...operatorModel((req) => {
    asked.push(req)
    let last = req.items.at(-1)
    let items: Item[] = last?.kind == 'user' && last.text.includes('Later')
      ? [{
        kind: 'call',
        id: mint(),
        name: 'wake_new',
        args: JSON.stringify({ note: 'Draw the yak.', at: '10m' }),
      }]
      : [{ kind: 'assistant', text: 'Done.' }]
    return Promise.resolve({ id: mint(), model: req.model, items, cost: 0 })
  }),
})
let withholds = withholdsOf('/mcp/claude')
let talk = async (prompt: string, by: { withholds?: typeof withholds }) => {
  let who = {
    person,
    role: 'owner' as const,
    actor: agentEid(person, 'Claude'),
  }
  let answer = await calls(
    service.binding,
    space,
    { ...who, ...by },
    'conversation_start',
    { prompt },
  )
  equal(answer.status, 200)
  await answer.body?.cancel()
  await service.drain()
  return asked.at(-1)!
}
let media = (req: Request) =>
  callable(req).filter((n) =>
    ['image_new', 'speech_new', 'voice_design'].includes(n)
  ).sort()
let ALL = ['image_new', 'speech_new', 'voice_design']

let withheld = await talk('Draw a yak. Later too.', { withholds })
let free = await talk('Draw a yak.', {})
let [wake] = await service.store.g.read(line`.wake.for=${person}&*`)
let before = asked.length
await service.store.g.apply([{
  entity: wake.entity,
  wake: { at: new Date().toISOString() },
}], { trusted: true })
await service.drain()
let woken = asked.slice(before)

test('a conversation an agent begins holds no tool making what it withholds', () => {
  equal(media(withheld), [])
  equal(withheld.withholds, withholds)
  equal(media(free), ALL)
  equal(free.withholds, undefined)
})

test('its Operator is told why, and where the person can do it', () => {
  let told = (req: Request) =>
    JSON.stringify([req.items, req.turnContext]).includes(withholds!.why)
  equal([withheld, free].map(told), [true, false])
  equal(woken.every(told), true)
})

test('a wake set in it withholds the same when it fires', () => {
  equal(wake.withholds, withholds)
  equal(woken.length > 0, true)
  equal(woken.map(media), woken.map(() => []))
})
