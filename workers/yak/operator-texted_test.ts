// A text's sender number is all that says who sent it, and anyone can show a
// member's number, but only the member's phone reads what is texted back
// (T-1864). So a member's SMS turn holds their tools, and a privileged act
// it asks for waits for a tap on a link texted to that number, where in chat
// it runs at their word (T-3155). RCS stays as
// it was: reads and their own alerts.
import { receive } from '@yaks/operator/operator-receive'
import { approvalPress, pressedOf } from '@yaks/operator/operator-press'
import { operatorApi } from '@yaks/operator/operator-api'
import { preparedPlatform as platform, state } from './testing.ts'
import { equal, test } from '@yaks/testing'
import type { Request as Ask } from '@yaks/model'
import { owned } from '../../packages/directory/testing.ts'
import { directoryOf } from './directory.ts'
import { sentRows } from '@yaks/operator/operator-view'
import { hostedOperatorMemory } from './testing.ts'
import {
  callable,
  operatorModel,
  overheard,
} from '@yaks/operator/operator-in-memory'
import { frameOf } from '@yaks/operator/operator-host'
import { drain } from '@yaks/operator/operator-drain'
import { operating } from './operator-lent.ts'
import { giving, handleChannels } from './channels-host.ts'
import { endpoints } from './endpoints.ts'
import { opened } from '@yaks/platform/seal'
import { line } from '@yaks/query'
import { inputOf } from '@yaks/session/intake'
import { type Approval, digestOf } from '@yaks/operator/operator-approval-card'
import type { Ctx } from './tools.ts'

let operatorMemory = await hostedOperatorMemory()

let store = operatorMemory()
let { env } = platform('operator-texted', { SESSION_SECRET: 'secret' })
let person = crypto.randomUUID()
let ctx: Ctx = { env, dir: directoryOf(env.STORE), person }
let space = await owned(ctx, 'texted-home')
let NUMBER = '+12695550143'
let wears = (phone: { number: string } | null) =>
  ctx.dir.apply({ entities: [{ entity: { eid: person }, phone }] }, {
    'x-yak-person': person,
  })
await wears({ number: NUMBER })
// Telnyx at its HTTP boundary, every text posted to it kept.
let texted: { to: string; text: string }[] = []
let telnyx = endpoints(globalThis).open(async (req) => {
  let path = new URL(req.url).pathname
  if (path == '/messaging_profiles') {
    return Response.json({ data: [{ id: 'profile-1' }] })
  }
  if (path.endsWith('/phone_numbers')) {
    return Response.json({ data: [{ phone_number: '+18885550100' }] })
  }
  let { to, text } = await req.json()
  texted.push({ to, text })
  return Response.json({ data: { id: `msg-${texted.length}` } })
})
Object.assign(env, {
  PHONE_SENDER: { via: 'telnyx' },
  TELNYX_API: telnyx.url,
  TELNYX_API_KEY: 'a-key',
  MAIL: { send: () => Promise.resolve({ messageId: 'sent' }) },
})

// The tools each turn held, deferred ones by their line in tool_load's list,
// and what the call it made answered, by the turn's channel. Words naming
// tools call each in turn with the arguments after its name; the rest load
// mail_send. What each channel's turn read of the words before it is kept
// too.
let held = new Map<string, string[]>()
let read = new Map<string, string[]>()
let answered = new Map<string, string>()
// What happens while the next step's model is answering.
let meanwhile: (() => Promise<unknown>) | undefined
let operator = operating(
  store,
  env,
  operatorModel(async (req: Ask) => {
    let happens = meanwhile
    meanwhile = undefined
    await happens?.()
    // The platform's own words end in no channel.
    let at = req.items.findLastIndex((i) =>
      i.kind == 'user' && /by \w+$/m.test(i.text)
    )
    let said = req.items[at]
    let words = said?.kind == 'user' ? said.text : ''
    // The turn's own words come last: before them, a turn by text or email
    // reads what its writer was sent and said (@yaks/operator/operator-sent).
    let channel = [...words.matchAll(/by (\w+)$/gm)].at(-1)?.[1] ?? ''
    let own = words.split(/by \w+$/m).at(-2) ?? ''
    let calls = [...own.matchAll(/Call (\w+) (\{.*\})/g)]
      .map(([, name, args]) => ({ name, args }))
    if (!calls.length) {
      calls = [{ name: 'tool_load', args: '{"names":["mail_send"]}' }]
    }
    let users = req.items.flatMap((i) => i.kind == 'user' ? [i.text] : [])
    read.set(channel, users)
    let item = req.items.at(-1)
    if (item?.kind == 'result') answered.set(channel, item.output)
    else held.set(channel, callable(req))
    let next = calls[
      req.items.slice(at).filter((i) => i.kind == 'result').length
    ]
    return {
      id: crypto.randomUUID(),
      model: req.model,
      items: next
        ? [{ kind: 'call', id: crypto.randomUUID(), ...next }]
        : [{ kind: 'assistant', text: 'Done.' }],
      cost: 0.001,
    }
  }),
)
let quiet = () => Promise.resolve({})
handleChannels(operator, env, {
  chat: quiet,
  text: quiet,
  rcs: quiet,
  texted: quiet,
  voice: quiet,
})
let asked = async (channel: string, words: string, attested?: boolean) => {
  await receive(store, {
    space,
    person,
    channel,
    address: NUMBER,
    reply_to: '+18445550100',
    ...attested ? { attested } : {},
  }, words)
  await drain(store)
}
for (let channel of ['chat', 'text', 'rcs', 'texted', 'voice']) {
  await asked(channel, `Mail the directory to someone, by ${channel}`)
}
await asked('voice', 'Mail the directory to someone, by vouched', true)

let DOORS = ['mail_send', 'phone_send', 'graph_apply', 'code_mode', 'fork']

for (let channel of ['chat', 'text', 'texted']) {
  test(`a member asking by ${channel} holds every tool`, () => {
    for (let door of DOORS) equal(held.get(channel)!.includes(door), true, door)
    equal(answered.get(channel)!.includes('can be faked'), false)
  })
}

test('every turn that can escalate asks for a tap by approval_request', () => {
  let asks = ['chat', 'text', 'texted', 'rcs', 'voice', 'vouched'].map((c) =>
    held.get(c)!.includes('approval_request')
  )
  equal(asks, [true, true, true, false, true, true])
})

test('words that came by a number alone stay marked so to every later turn', () => {
  let earlier = read.get('vouched')!
  let marked = (by: string) =>
    earlier.find((u) => u.includes(`by ${by}`))!.includes(
      'which anyone can show',
    )
  equal(
    ['chat', 'text', 'texted', 'rcs', 'voice'].map(marked),
    [false, true, true, true, true],
  )
})

test("a member's rcs holds reads and their own alerts, never a door that sends or writes", () => {
  let tools = held.get('rcs')!
  for (let door of DOORS) equal(tools.includes(door), false, door)
  for (let kept of ['graph_query', 'notification_send', 'text_send']) {
    equal(tools.includes(kept), true, kept)
  }
  equal(answered.get('rcs')!.includes('sender number can be faked'), true)
})

test('a member added by text waits for the tap on the link texted to that number, which adds them once', async () => {
  let invited = async () => (await ctx.dir.read('.invite.role=owner')).length
  await asked(
    'text',
    'Call member_add {"email":"eve@bot.yak.sh","role":"owner"}\nby text',
  )
  equal(answered.get('text')!.includes('Nothing has happened yet'), true)
  equal(await invited(), 0)
  let link = texted.at(-1)!
  equal(link.to, NUMBER)
  let t = link.text.match(/approve\?t=(\S+)/)![1]
  let [, approval, digest] = (await opened<[string, string, string]>(
    'approval',
    t,
    'secret',
  ))!
  let tap = (press: boolean) => operator.approve(approval, digest, { press })
  equal((await tap(false)).state, 'waiting')
  equal(await invited(), 0)
  equal((await tap(true)).state, 'done')
  equal(await invited(), 1)
  equal((await tap(true)).state, 'used')
  equal(await invited(), 1)
  await drain(store)
})

test('a texted act still waits for its tap when an approval settles mid-turn', async () => {
  let invited = async () => (await ctx.dir.read('.invite')).length
  let before = await invited()
  let told: boolean | undefined
  meanwhile = async () => {
    told = await giving(operator, env)(
      { person, channel: 'decision' },
      'They tapped Approve.',
      { entity: { eid: crypto.randomUUID() } },
    )
  }
  await asked(
    'text',
    'Call tool_load {"names":["mail_send"]}\n' +
      'Call member_add {"email":"bo@bot.yak.sh","role":"owner"}\nby text',
  )
  equal(told, true)
  equal(answered.get('text')!.includes('Nothing has happened yet'), true)
  equal(await invited(), before)
})

for (let channel of ['text', 'rcs', 'voice']) {
  test(`an act asked by ${channel} is not freed when its person writes in chat mid-turn`, async () => {
    let invited = async () => (await ctx.dir.read('.invite')).length
    let before = await invited()
    let joined = false
    meanwhile = async () => {
      let id = await receive(
        store,
        { space, person, channel: 'chat' },
        'Any news on the hall?',
      )
      for (let i = 0; i < 100 && !joined; i++) {
        await store.fx.work(store.g, undefined, { passes: 1 })
        joined = !!(await store.g.get([inputOf(id)], ['entry']))[0]?.entry
        if (!joined) await new Promise((r) => setTimeout(r, 5))
      }
    }
    await asked(
      channel,
      'Call tool_load {"names":["mail_send"]}\n' +
        'Call member_add {"email":"dee@bot.yak.sh","role":"owner"}\nby ' +
        channel,
    )
    equal(joined, true)
    equal(await invited(), before)
    if (channel != 'rcs') {
      equal(answered.get(channel)!.includes('Nothing has happened yet'), true)
    }
  })
}

test('a member the owner adds in chat at their own word is added at once', async () => {
  let invited = async () => (await ctx.dir.read('.invite')).length
  let before = await invited(), links = texted.length
  await asked(
    'chat',
    'Call member_add {"email":"cy@bot.yak.sh","role":"editor"}\nby chat',
  )
  equal(answered.get('chat')!.includes('Nothing has happened yet'), false)
  equal([await invited(), texted.length], [before + 1, links])
})

test('an act asked for approval in chat waits for a press on its card in the conversation, which only they can press', async () => {
  let invited = async () => (await ctx.dir.read('.invite')).length
  let before = await invited(), links = texted.length
  // Asked after reading someone else's words.
  await asked(
    'chat',
    `Call graph_query ${JSON.stringify(await overheard(store))}\n` +
      'Call approval_request {"tool":"member_add","args":{"email":"ann@bot.yak.sh","role":"editor"},"say":"Add ann@bot.yak.sh"}\nby chat',
  )
  let said = answered.get('chat')!
  equal([said.includes('Nothing has happened yet'), said.includes('http')], [
    true,
    false,
  ])
  equal([await invited(), texted.length], [before, links])
  let card = (await store.g.read(
    line`.operator_approval .entry .order=-created.at .limit=1`,
  ))[0]
  equal((card.operator_approval as Approval).args.email, 'ann@bot.yak.sh')
  let drawn = async () =>
    sentRows(
      (await frameOf(store, (card.entry as { session: string }).session))!.frame
        .operator.lines,
    ).map((r) => r.html).join('')
  equal(
    (await drawn()).includes(
      `data-approval="${card.entity.eid}"`,
    ),
    true,
  )
  let digest = digestOf(card.operator_approval as Approval)
  // Pressed on its card, through the store's `/apply` as the page writes it.
  let door = operatorApi(store, state(), {
    seat: () => Promise.resolve('owner'),
  })
  let armed = 0
  let press = async (who: string) => {
    let answer = await door.answer(
      new Request('https://builder/api/apply', {
        method: 'POST',
        body: JSON.stringify([
          approvalPress({ approval: card.entity.eid, digest, act: 'approve' }),
        ]),
      }),
      {
        person: who,
        space,
        arming: () => Promise.resolve(void armed++),
        press: ({ approval, digest, act }) =>
          operator.approve(approval, digest, {
            press: act == 'approve',
            decline: act == 'decline',
            own: true,
            who,
          }),
      },
    )
    equal(answer.status, 200)
    return pressedOf(await answer.json())
  }
  equal((await press(crypto.randomUUID())).state, 'theirs')
  equal(await invited(), before)
  equal((await press(person)).state, 'done')
  equal(armed, 2)
  equal(await invited(), before + 1)
  equal((await drawn()).includes('Approved.'), true)
})

test('the link to approve an act is not texted to a number its asker gave up', async () => {
  await wears(null)
  let before = texted.length
  await asked(
    'text',
    'Call member_add {"email":"fay@bot.yak.sh","role":"owner"}\nby text',
  )
  await wears({ number: NUMBER })
  equal(texted.length, before)
  equal(answered.get('text')!.includes('no link was texted'), true)
  let waiting = await store.g.read('.operator_approval&?decision&?decided')
  let held = waiting.filter((b) => JSON.stringify(b).includes('fay@'))
  equal(held.map((b) => [!!b.decision, !!b.decided]), [[true, false]])
})
