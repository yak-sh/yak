import { mint } from '@yaks/graph'
import { equal, test, throws } from '@yaks/testing'
import { CallError } from '@yaks/tools/errors'
import type { Space } from '@yaks/platform/directory-types'
import type { Across } from './operator-handoff-door.ts'
import { sendReach } from './operator-session-send.ts'
import { operatorMemory } from './testing.ts'

let store = operatorMemory()
let space = mint()
let person = mint()
let other = mint()
let from = mint()
let own = mint()
let stranger = mint()

await store.g.apply([
  { entity: { eid: from }, session: {}, operator_session: { space, person } },
  { entity: { eid: own }, session: {}, operator_session: { space, person } },
  {
    entity: { eid: stranger },
    session: {},
    operator_session: { space, person: other },
  },
], { trusted: true })

let send = (session: string) =>
  sendReach(
    {} as Across,
    new Map([['chat', {}]]),
    store,
    { eid: space } as Space,
    person,
    { handoff: false, member: false },
    () => Promise.resolve(false),
  )({
    from,
    session,
    text: 'A note',
    call: { entity: { eid: mint() }, call: { args: {} } },
  })

let refusal = async (session: string) => {
  let error = await throws(() => send(session)) as CallError
  return { code: error.code, message: error.message }
}

test('session_send accepts another of this person’s conversations', async () => {
  let reached = await send(own)
  equal('session' in reached ? reached.session : null, own)
})

test('session_send does not reveal whether an inaccessible session exists', async () => {
  let absent = mint()
  let [existing, missing] = await Promise.all([
    refusal(stranger),
    refusal(absent),
  ])
  equal(existing, missing)
  equal(existing, {
    code: 'access',
    message:
      'Use your own conversations, the threads listed to you as Operator, or a session listed by operator_handoffs.',
  })
})
