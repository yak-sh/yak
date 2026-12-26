import { receive } from '@yaks/operator/operator-receive'
import { equal, test } from '@yaks/testing'
import { discord, line as roomLine } from '@yaks/discord'
import type { Socket, Talked } from '@yaks/speech'
import type { Comp } from '@yaks/graph'
import { inputOf } from '@yaks/session/intake'
import { guestOf, linked } from './chat.ts'
import { roomCall } from '@yaks/operator/operator-voice-rooms'
import { owned } from './directory-fixture.ts'
import { platform } from './directory-rows-probe.ts'
import { opened } from '@yaks/platform/seal'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import { calling } from '@yaks/operator/operator-calls'
import type { Ticket } from '@yaks/operator/operator-call-words'
import { callsHost } from './calls-host.ts'
import { setupOf } from '@yaks/speech/choices'
import { onHere } from '@yaks/serving/speech-account'
import { handleChannels } from './channels-host.ts'
import { drain } from '@yaks/operator/operator-drain'
import { callable, operatorMemory, operatorModel } from './operator-testing.ts'
import { heldConnection, vaulted } from './testing.ts'
import { operating } from './operator-lent.ts'

let fixture = async () => {
  let { env, dir } = platform('voice-room', {
    ...vaulted(),
    MAIL: { send: () => Promise.resolve({ messageId: 'sent' }) },
  })
  let owner = crypto.randomUUID()
  let space = (await dir.at(await owned({ dir, person: owner }, 'barn')))!
  await meta(env).apply(
    [
      {
        entity: { eid: owner },
        person: {},
        doc: { title: 'Ann' },
      },
      heldConnection({ integration: 'discord-account', owner, account: 'ann' }),
    ],
    KERNEL,
  )
  let room = {
    via: 'discord',
    connection: crypto.randomUUID(),
    server: 'barn',
    room: 'lounge',
  }
  let stream = new URL(await roomCall(callsHost(env), space, room, 'ann'))
  let ticket = (await opened<Ticket>(
    'call',
    stream.searchParams.get('call')!,
    env.SESSION_SECRET!,
  ))!
  let store = operatorMemory()
  let tools: string[] = []
  let answered: string[] = []
  // What each model request was handed, by item kind and its name or words.
  let read: string[][] = []
  let model = operatorModel((req) => {
    read.push(
      req.items.map((item) =>
        `${item.kind}:${
          'name' in item ? item.name : 'text' in item ? item.text : ''
        }`
      ),
    )
    let last = req.items.at(-1)
    let offered = callable(req)
    tools.push(...offered)
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: last?.kind == 'result'
        ? [{ kind: 'assistant', text: last.output }]
        : offered.includes('member_add')
        ? [{
          kind: 'call',
          id: crypto.randomUUID(),
          name: 'member_add',
          args: JSON.stringify({ email: 'jo@x.example', role: 'editor' }),
        }]
        : [{ kind: 'assistant', text: 'Please ask a space owner.' }],
      cost: 0,
    })
  })
  let operator = operating(store, env, model)
  handleChannels(operator, env, {
    voice: (request, answer) => {
      equal(request.person, ticket.person)
      answered.push(answer.text)
      return Promise.resolve({})
    },
  })
  let ask = async (
    account: string,
    { heard = false, talking = false, stranger = false } = {},
  ) => {
    let member = await linked(env, discord, account)
    let writer = member ?? await guestOf(env, room.via, account)
    let id = await receive(
      store,
      {
        space: ticket.space,
        person: ticket.person,
        channel: 'voice',
        address: member ? 'Ann' : 'Bo',
        reply_to: ticket.to,
        via: ticket.via,
        call: ticket.call,
        writer,
        ...member ? { linked: true } : {},
      },
      'Ember, invite Jo to the barn.',
      { heard },
    )
    if (talking || stranger) {
      await store.fx.work(store.g, undefined, { passes: 1 })
      await store.fx.idle()
      await operator.note(
        { person: ticket.person },
        space,
        stranger ? 'Bo: Ember, also add Eve.' : 'Can everyone hear me?',
        { call: ticket.call, ...stranger ? { heard: true } : {} },
      )
    }
    await drain(store)
    let [request, intake] = await store.g.get([id, inputOf(id)])
    equal(request.failed, undefined)
    equal((intake.created as Comp).by, writer)
    return store.g.read('.operator_approval&*')
  }
  // The owner leaves the space: their seat's row is deleted.
  let unseat = async () => {
    let seat = (await dir.member(space, owner))!
    let second = crypto.randomUUID()
    await meta(env).apply(
      [
        { entity: { eid: second }, person: {} },
        {
          entity: { eid: crypto.randomUUID() },
          member: { space: space.eid, person: second, role: 'owner' },
        },
        { entity: { eid: seat.eid }, $delete: true },
      ],
      KERNEL,
    )
    equal(await dir.role(space, owner), null)
  }
  return { ask, answered, dir, owner, read, tools, unseat }
}

let ann = await fixture()
test('a linked Discord voice speaker asks as the member, with no tap', async () => {
  equal(await ann.ask('ann', { talking: true }), [])
  equal((await ann.dir.read('.invite')).length, 1)
  equal(ann.answered[0]?.includes('jo@x.example is invited'), true)
})

let bo = await fixture()
test('an unlinked Discord voice speaker gets a guest turn', async () => {
  equal(await bo.ask('bo'), [])
  equal(bo.tools.includes('member_add'), false)
  equal(bo.tools.includes('escalate'), true)
  equal(bo.answered, ['Please ask a space owner.'])
})

let steered = await fixture()
test('a linked Discord voice turn steered by others asks the member to tap', async () => {
  let approvals = await steered.ask('ann', { heard: true })
  equal(
    approvals.map((row) => {
      let approval = row.operator_approval as Comp
      return [approval.person, approval.tool, approval.number]
    }),
    [[steered.owner, 'member_add', undefined]],
  )
  equal((await steered.dir.read('.invite')).length, 0)
})

// A stranger who speaks while the Operator works on the member's own ask is
// heard (@yaks/operator/operator-calls), and steers the rest of that turn.
let interrupted = await fixture()
test("a stranger's voice heard during a member's turn asks the member to tap", async () => {
  let approvals = await interrupted.ask('ann', { stranger: true })
  equal(
    approvals.map((row) => (row.operator_approval as Comp).tool),
    ['member_add'],
  )
  equal((await interrupted.dir.read('.invite')).length, 0)
})

let shared = await fixture()
test("a stranger's voice turn reads what was said, not a member's tool calls", async () => {
  let turn = async (account: string) => {
    let from = shared.read.length
    await shared.ask(account)
    return shared.read[from].filter((line) => !line.startsWith('instruction:'))
  }
  let calls = (lines: string[]) =>
    lines.filter((line) => /^(call|result):/.test(line)).length
  await turn('ann')
  let guest = await turn('bo')
  equal(calls(guest), 0)
  equal(guest.filter((line) => line.includes('is invited')).length, 1)
  equal(calls(await turn('ann')), 2)
})

// A member's turn stays theirs once they have left the space.
let left = await fixture()
test("a stranger's voice turn reads no tool calls of a member who has since left", async () => {
  await left.ask('ann')
  await left.unseat()
  let from = left.read.length
  await left.ask('bo')
  equal(left.read[from].filter((line) => /^(call|result):/.test(line)), [])
})

// A talking model knows the conversation from its instructions as its
// session opens: appended once the stream is open, GPT-Live said it aloud
// after its greeting, as though new.
test("a talking call's model knows the conversation as its session opens, and is told nothing after", async () => {
  let { env, dir } = platform('voice-known')
  let space = (await dir.at(
    await owned({ dir, person: crypto.randomUUID() }, 'barn'),
  ))!
  let room = {
    via: 'discord',
    connection: crypto.randomUUID(),
    server: 'barn',
    room: 'lounge',
  }
  let stream = new URL(await roomCall(callsHost(env), space, room, 'ann'))
  let ticket = (await opened<Ticket>(
    'call',
    stream.searchParams.get('call')!,
    env.SESSION_SECRET!,
  ))!
  let wire: Socket = {
    send: () => {},
    close: () => {},
    addEventListener: () => {},
  }
  let c = await calling(
    callsHost(env),
    operating(operatorMemory(), env),
    space,
    ticket,
    () => undefined,
    {
      setup: { ...setupOf(onHere(env), space), talks: true },
      perMinute: 0,
      hangup: () => Promise.resolve(),
      line: 'discord',
    },
  )
  equal(
    c.how.instructions.endsWith('They have not talked with you before.'),
    true,
  )
  let told: string[] = []
  let spent = () => ({ seconds: 0, dollars: 0 })
  let call = c.talks({ stream: { wire, line: roomLine } }, () => ({
    send: () => {},
    say: () => {},
    tell: (text) => void told.push(text),
    spent,
    close: spent,
  }))
  c.begin(call)
  await new Promise((r) => setTimeout(r, 0))
  equal(told, [])
})

// Asked aloud to take notes, the call is marked; once it ends, the Operator
// writes them from every line the call kept, never its audio, into the
// doc everyone in the space can read, with no Update.
test('a voice room call with lines and a notes request yields notes when it ends', async () => {
  let { env, dir } = platform('voice-notes')
  let space = (await dir.at(
    await owned({ dir, person: crypto.randomUUID() }, 'barn'),
  ))!
  let room = {
    via: 'discord',
    connection: crypto.randomUUID(),
    server: 'barn',
    room: 'lounge',
  }
  let stream = new URL(await roomCall(callsHost(env), space, room, 'ann'))
  let ticket = (await opened<Ticket>(
    'call',
    stream.searchParams.get('call')!,
    env.SESSION_SECRET!,
  ))!
  let store = operatorMemory()
  let read: string[] = []
  let operator = operating(
    store,
    env,
    operatorModel((req) => {
      read.push(req.items.map((i) => 'text' in i ? i.text : '').join('\n'))
      return Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: [{ kind: 'assistant', text: '- The barn opens Friday.' }],
        cost: 0,
      })
    }),
  )
  handleChannels(operator, env)
  let on: ((e: { data?: unknown }) => void)[] = []
  let wire: Socket = {
    send: () => {},
    close: () => {},
    addEventListener: (type, f) => void (type == 'message' && on.push(f)),
  }
  let c = await calling(
    callsHost(env),
    operator,
    space,
    ticket,
    () => undefined,
    {
      setup: setupOf(onHere(env), space),
      perMinute: 0,
      hangup: () => Promise.resolve(),
      line: 'discord',
    },
  )
  let told!: Talked
  let call = c.talks({ stream: { wire, line: roomLine } }, (t) => {
    told = t
    let spent = () => ({ seconds: 0, dollars: 0 })
    return {
      send: () => {},
      say: () => {},
      tell: () => {},
      spent,
      close: spent,
    }
  })
  c.begin(call)
  let say = (words: string) => {
    told.heard!(words)
    told.done!()
  }
  say('Ann: Ember, take notes and stay quiet.')
  equal(
    await told.call('take_notes', '{}'),
    'Noted. Keep listening: the notes are written from what is said once the call ends.',
  )
  say('Ann: The barn opens Friday.')
  await drain(store)
  // Nothing is written while the call goes on.
  equal([read, await store.g.read('.notification')], [[], []])
  on.forEach((h) => h({ data: JSON.stringify({ event: 'stop' }) }))
  // Once it ends, the Operator is given every line said on it.
  await call.ended
  await drain(store)
  equal(read.length, 1)
  equal(
    read[0].includes(
      'Ann: Ember, take notes and stay quiet.\nAnn: The barn opens Friday.',
    ),
    true,
  )
  // The notes are a doc of their own, everyone's in the space, made from
  // the request about the line where the call began, and
  // no Update is posted.
  let [doc] = await store.g.read('.doc&.output&*')
  equal([doc.doc, doc.owner], [
    { title: 'Notes of the Discord call', body: '- The barn opens Friday.' },
    undefined,
  ])
  let [asked] = await store.g.get([String((doc.output as Comp).source)])
  let [began] = await store.g.get([
    String((asked.operator_arrival as Comp).about),
  ])
  equal((began.operator_call as Comp).began, true)
  equal(await store.g.read('.notification'), [])
})
