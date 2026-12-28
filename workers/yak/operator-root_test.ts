import {
  receive,
  type Request as Intake,
} from '@yaks/operator/operator-receive'
import { line } from '@yaks/query'
import { appRecap } from '@yaks/operator/operator-replies'
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { parseHTML } from 'linkedom'
import type { Item, Request } from '@yaks/model'
import type { Message } from '@yaks/mail'
import { type Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import {
  deliverChild,
  forkAnswer,
  INHERITED,
  kindOf,
  textOf,
} from '@yaks/session'
import { preparedPlatform as platform } from './testing.ts'
import { directoryOf } from './directory.ts'
import { operatorMemory, operatorModel } from '@yaks/operator/testing'
import { drain } from '@yaks/operator/operator-drain'
import { operating } from './operator-lent.ts'
import { handleChannels } from './channels-host.ts'
import { rootOf } from '@yaks/operator/operator-root'
import { conversationOf, frameOf, workOf } from '@yaks/operator/operator-host'

// A person's messages reach their one conversation with the Operator, which
// forks for the work: a word back at once, and the outcome when the fork
// comes back, each on the channel the message came by (D-137704).
let owner = crypto.randomUUID()
let { env } = platform('operator-root')
let dir = directoryOf(env.STORE)
let id = await dir.mint(owner, 'home', 'Home', {
  'x-yak-person': owner,
  'x-yak-role': 'owner',
})
let space = (await dir.at(id))!
let letters: Message[] = []
let store = operatorMemory(undefined, {}, {
  operator: {
    send: (letter) => {
      letters.push(letter)
      return Promise.resolve({ id: `sent-${letters.length}` })
    },
  },
})
let asked: Request[] = []
let reply = (text: string): Item[] => [{ kind: 'assistant', text }]
let instruction =
  `You are a fork of this conversation; do the work the latest message asks for, then report. ${INHERITED}`
let forked = (r: Request) =>
  r.items.some((i) => i.kind == 'instruction' && i.text.includes(instruction))
let check = 'Tell my helper that the word is basil.'
let photo = 'Move the recipe photo.'
let plan = 'I’ll check the recipe layout.'
let progress = 'I found the photo.'
let report = 'I moved it above the ingredients.\n\n[See the photo](/photo).'
let note = 'The photo affects the ingredients layout.'
let photoSteps = 0
let follow = 'Add lemon to the helper’s work.'
let call = (name: string, args: object): Item[] => [{
  kind: 'call',
  id: crypto.randomUUID(),
  name,
  args: JSON.stringify(args),
}]
let operator = operating(
  store,
  env,
  operatorModel((req) => {
    asked.push(req)
    let last = req.items.at(-1)
    let latest = req.items.filter((i) => i.kind == 'user').findLast((i) =>
      i.text.includes(check) || i.text.includes(follow)
    )
    let previous = req.items.flatMap((i) => {
      let body = i.kind == 'user' ? i.text : i.kind == 'result' ? i.output : ''
      return body.match(/Fork (\S+) started for message (\S+)/)?.[1] ?? []
    }).at(-1)
    let aboutPhoto = last?.kind == 'user' && last.text.includes(photo)
    let photoFork = forked(req) && req.items.some((i) =>
      i.kind == 'user' && i.text.includes(photo)
    ) &&
      !req.items.some((i) => i.kind == 'assistant' && i.text.includes(report))
    let items = photoFork
      ? photoSteps++ == 0
        ? [...reply(plan), ...call('graph_query', { self: true, q: '.task' })]
        : photoSteps == 2
        ? [
          ...reply(progress),
          ...call('tool_load', { names: ['session_send'] }),
        ]
        : photoSteps == 3
        ? call('session_send', { session: 'parent', say: note })
        : reply(report)
      : !forked(req) && aboutPhoto
      ? call('fork', { title: 'Move the recipe photo' })
      : last?.kind == 'user' &&
          last.text.includes('What happened with the photo?')
      ? reply('It is above the ingredient list.')
      : forked(req) && latest?.text.includes(follow) &&
          !latest.text.startsWith('From your session ')
      ? req.items.some((i) => i.kind == 'call' && i.name == 'session_send')
        ? reply('I’ll include lemon.')
        : req.tools.some((t) => t.name == 'session_send')
        ? call('session_send', { session: previous, say: follow })
        : call('tool_load', { names: ['session_send'] })
      : forked(req) &&
          req.items.some((i) => i.kind == 'user' && i.text.includes(check))
      ? reply(
        latest?.text.includes('lemon')
          ? 'The words are basil and lemon.'
          : 'The word is basil.',
      )
      : forked(req)
      ? last?.kind == 'result' ? reply('Added: dentist, Tuesday at 3.') : [
        ...reply("I'm on it."),
        ...call('graph_query', { self: true, q: '.task' }),
      ]
      : last?.kind == 'user' && /(Wednesday|Thursday|Friday)/.test(last.text)
      ? reply(`Moving the dentist to ${RegExp.$1}.`)
      : last?.kind != 'user'
      ? reply('(listening)')
      : [{
        kind: 'call' as const,
        id: crypto.randomUUID(),
        name: 'fork',
        args: JSON.stringify(
          last?.kind == 'user' && last.text.includes(check)
            ? { title: 'Check the word' }
            : last?.kind == 'user' && last.text.includes(follow)
            ? { title: 'Relay the addition' }
            : { title: 'Add dentist reminder' },
        ),
      }]
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items,
      cost: 0.001,
    })
  }),
)
let sent: { channel: string; text: string; to?: string }[] = []
let channel = (name: string) => (request: Intake, answer: { text: string }) => {
  sent.push({ channel: name, text: answer.text, to: request.address })
  return Promise.resolve({})
}
handleChannels(operator, env, {
  text: channel('text'),
  chat: channel('chat'),
  voice: channel('voice'),
})

let first = await receive(
  store,
  { space: space.eid, person: owner, channel: 'chat' },
  'Remind me about the dentist Tuesday at 3',
)
await drain(store)
let root = rootOf(space.eid, owner)
let [fork] = await store.g.read(line`.spawned.parent=${root}`)
let atFork = asked.find(forked)!
let atRoot = asked.find((r) => !forked(r))!
let answered = sent.splice(0)

let byText = await receive(store, {
  space: space.eid,
  person: owner,
  channel: 'text',
  address: '+12695550142',
}, 'Make it Wednesday')
await drain(store)
let later = asked.at(-1)!
let sessions = await store.g.read('.session')
let tasks = await store.g.read('.task')
let listed = await workOf(store, space.eid, owner)
let byRequest = await conversationOf(store, '/at', first)
let wednesday = await conversationOf(store, '/at', byText)
let ofFork = await conversationOf(store, '/at', fork.entity.eid)
let opening = (await store.g.read(line`.entry.session=${fork.entity.eid}&*`))
  .filter((b) => kindOf(b) == 'input')

// Then by email, and on a call: the Operator reads each with all that came
// before, and the page shows the four as one conversation.
let texted = sent.splice(0)
for (let [channel, say] of [['email', 'Or Thursday'], ['voice', 'Friday']]) {
  await receive(
    store,
    {
      space: space.eid,
      person: owner,
      channel,
      address: channel == 'email' ? 'jo@example.com' : '+12695550142',
    },
    say,
    channel == 'email'
      ? {
        title: 'Dentist reminder',
        mail: { from: 'jo@example.com', message_id: 'dentist-thursday' },
      }
      : {},
  )
  await drain(store)
}
let atCall = asked.at(-1)!
let replied = sent.splice(0)
let page = parseHTML(
  `<main>${(await conversationOf(store, '/at', root)).html}</main>`,
).document
let lines = [...page.querySelectorAll('.Transcript_Bubble')].map((p) => ({
  via: p.closest('.Transcript_Entry')!
    .querySelector('.Transcript_Via')?.getAttribute('data-tip'),
  said: p.textContent,
}))
let checkRequest = await receive(
  store,
  { space: space.eid, person: owner, channel: 'chat' },
  check,
)
await drain(store)
let notices = await store.g.read(
  line`.entry.session=${root} .notice .delivery *`,
)
let notice = notices.find((b) => textOf(b) == 'The word is basil.')!
let started = await store.g.read(
  line`.entry.session=${root} .result *`,
)
let checkFork = String((notice.notice as { child: string }).child)
let [checkWords] = await store.g.read(line`.intake.item=${checkRequest}`)
let sentBeforeFollow = sent.length
await receive(
  store,
  { space: space.eid, person: owner, channel: 'chat' },
  follow,
)
await drain(store)
let [, , laterFork] = await store.g.read(
  line`.fork .spawned.parent=${root} .order=created.at *`,
)
let sentToFirst = await store.g.read(
  line`.entry.session=${checkFork} .system .content.body=${follow} *`,
)
let laterReplies = await store.g.read(
  line`.entry.session=${root} .output .delivery.child=${checkFork} *`,
)

test('the fork sends its acknowledgment and result directly on the original channel', () => {
  assertEquals(answered, [
    {
      channel: 'chat',
      text: "I'm on it.",
      to: undefined,
    },
    {
      channel: 'chat',
      text: 'Added: dentist, Tuesday at 3.',
      to: undefined,
    },
  ])
  assertEquals(
    String(atRoot.instructions).includes('introduce yourself'),
    false,
  )
  assertEquals(
    String(page.querySelector('main')?.textContent).includes('(listening)'),
    false,
  )
})

test('the fork reads the conversation and can start a fresh helper', () => {
  assertEquals(atFork.instructions, atRoot.instructions)
  let root = atRoot.tools.map((t) => t.name)
  assertEquals(root.includes('fork'), true)
  assertEquals(
    atFork.tools.map((t) => t.name),
    root.filter((n) => n != 'fork'),
  )
  assertEquals(atFork.tools.some((t) => t.name == 'spawn'), true)
  assertEquals(opening.map(textOf), [instruction])
  assertEquals(opening[0].system, {})
  assertEquals(
    atFork.items.some((item) =>
      item.kind == 'user' &&
      item.text.endsWith('Remind me about the dentist Tuesday at 3')
    ),
    true,
  )
  // A fork takes no brief: a title, and at most the person's own words of
  // the ask it takes when several wait.
  let params = atRoot.tools.find((t) => t.name == 'fork')!.parameters
  assertEquals(Object.keys(params.properties as object).sort(), [
    'ask',
    'title',
  ])
})

test('a fork can return its report as a passive notice', () => {
  assertStringIncludes(textOf(notice), 'The word is basil.')
  assertEquals(notice.output, {})
  assertEquals(sentBeforeFollow, 1)
})

test('a later fork sees which fork took the original words and can relay the follow-up', () => {
  assertEquals(
    started.some((b) =>
      textOf(b).includes(
        `Fork ${checkFork} started for message ${checkWords.entity.eid}`,
      )
    ),
    true,
  )
  assertEquals(sentToFirst.length, 1)
  assertStringIncludes(
    (sentToFirst[0].entry as { from: string }).from,
    laterFork.entity.eid,
  )
  assertEquals(
    laterReplies.some((b) =>
      textOf(b) == `On “${check}”\n\nThe words are basil and lemon.`
    ),
    true,
  )
})

test('the next message, by any channel, is the same conversation, and files no task', () => {
  assertEquals(
    sessions.map((s) => s.entity.eid).sort(),
    [root, fork.entity.eid].sort(),
  )
  assertEquals(tasks.length, 0)
  assertStringIncludes(
    JSON.stringify(later.items),
    'Added: dentist, Tuesday at 3.',
  )
  assertEquals(texted, [{
    channel: 'text',
    text: 'Moving the dentist to Wednesday.',
    to: '+12695550142',
  }])
})

test('the chat app lists the conversation first and the work it started, and opens either', () => {
  assertEquals(listed.map((w) => w.open), [root, fork.entity.eid])
  assertEquals(listed[1].title, 'Add dentist reminder')
  assertEquals(listed[1].standing, 'done')
  assertEquals(byRequest.task, root)
  assertStringIncludes(byRequest.html, 'Remind me about the dentist')
  assertStringIncludes(wednesday.html, 'data-tip="By text"')
  assertStringIncludes(wednesday.html, '>Make it Wednesday</p>')
  assertEquals(wednesday.html.includes('By text:'), false)
  assertEquals(ofFork.task, fork.entity.eid)
  // A piece of work shows what it did, not the conversation it came from.
  assertEquals(ofFork.html.includes('Remind me about the dentist'), false)
  assertStringIncludes(ofFork.html, 'Added: dentist, Tuesday at 3.')
})

test('texts, chat, email and calls are one conversation with their channel icons and a shared time', () => {
  let items = JSON.stringify(atCall.items)
  for (
    let said of ['dentist Tuesday at 3', 'Make it Wednesday', 'Or Thursday']
  ) {
    assertStringIncludes(items, said)
  }
  assertEquals(replied.map((r) => r.channel), ['voice'])
  assertEquals(
    letters.map((l) => ({
      to: l.to,
      subject: l.subject,
      replyTo: l.replyTo,
    })),
    [{
      to: 'jo@example.com',
      subject: 'Re: Dentist reminder',
      replyTo: 'dentist-thursday',
    }],
  )
  assertStringIncludes(letters[0].text, 'Moving the dentist to Thursday.')
  assertEquals(lines, [
    {
      via: undefined,
      said: 'Remind me about the dentist Tuesday at 3',
    },
    { via: 'By text', said: 'Make it Wednesday' },
    { via: 'By email', said: 'Or Thursday' },
    { via: 'By phone', said: 'Friday' },
  ])
  let dates = [...page.querySelectorAll(
    '.Transcript > .Transcript_Lines > .Transcript_Row > .Transcript_Divider',
  )].map((d) => d.textContent)
  assert(dates.length > 0)
  assertEquals(dates.filter((day, i) => day == dates[i - 1]), [])
})

let photoRequest = await receive(store, {
  space: space.eid,
  person: owner,
  channel: 'chat',
  app: 'recipes',
  threaded: true,
}, photo)
await drain(store)
let [photoInput] = await store.g.read(line`.intake.item=${photoRequest}`)
let photoReplies = await store.g.read(
  line`.entry.session=${root}&.operator_reply.to=${photoInput.entity.eid}&.order=entry.seq&*`,
)
let photoPage = await conversationOf(store, '/at', root, {
  root,
  threaded: true,
})
let next = asked.length
let followPhoto = await receive(store, {
  space: space.eid,
  person: owner,
  channel: 'chat',
  app: 'recipes',
  threaded: true,
}, 'What happened with the photo?')
await drain(store)
let [followInput] = await store.g.read(line`.intake.item=${followPhoto}&*`)
let recalled = await appRecap(
  store.g,
  followInput,
  new Set([photoInput.entity.eid]),
)
let held = await appRecap(
  store.g,
  followInput,
  new Set([
    photoInput.entity.eid,
    photoReplies.at(-1)!.entity.eid,
  ]),
)

test('threaded replies retain each message and give the root only the plan, parent note and report', () => {
  assertEquals(photoReplies.map(textOf), [plan, progress, report])
  let context = asked[next].items.flatMap((item) =>
    'text' in item ? [item.text] : []
  ).join('\n')
  for (let text of [plan, note, report]) assertStringIncludes(context, text)
  assertEquals(context.includes(progress), false)
  assertEquals(
    photoPage.lines()?.lines.filter((l) => l.chat?.to == photoInput.entity.eid)
      .map((l) => l.chat?.app),
    ['recipes', 'recipes'],
  )
})

let finished = photoReplies.at(-1)!
let delivered = finished.delivery as { child: string; through: string }
let checkpoint = {
  entity: { eid: crypto.randomUUID() },
  entry: { session: delivered.child },
  checkpoint: { through: delivered.through },
  notice: {},
  content: { body: 'Private context summary' },
}
let receipts = () =>
  store.g.read(
    line`.entry.session=${root}&.delivery.child=${delivered.child}&.order=entry.seq&*`,
  )

test('a context checkpoint after an answer does not produce another fork receipt', async () => {
  await store.g.apply([checkpoint], { trusted: true })
  let [fork] = await store.g.get([delivered.child])
  assertEquals(
    (await forkAnswer(store.g, fork))?.mark.entity.eid,
    delivered.through,
  )
  await deliverChild(store.g, delivered.child)
  assertEquals(
    (await receipts()).map((b) => b.entity.eid),
    photoReplies.map((b) => b.entity.eid),
  )
})

test('the full fork report is in its card, not a parent reply, on read and on the socket', async () => {
  let echo = {
    ...finished,
    entity: {
      eid: derivedEid(`delivery:${delivered.child}:${checkpoint.entity.eid}`),
    },
    entry: { session: root },
    delivery: { ...delivered, through: checkpoint.entity.eid },
  } as Bundle
  await store.g.apply([echo], { trusted: true })
  let page = await conversationOf(store, '/at', root, { root, threaded: true })
  let shown = parseHTML(page.html).document
  let card = shown.querySelector(
    `[data-help="${delivered.child}"] [data-report]`,
  )
  assertEquals(card?.querySelector('a')?.textContent, 'See the photo')
  assertEquals(
    shown.querySelectorAll(`[data-help="${delivered.child}"] [data-report]`)
      .length,
    1,
  )
  assertEquals(shown.querySelector(`#row-${finished.entity.eid}`), null)
  assertEquals(shown.querySelector(`#row-${echo.entity.eid}`), null)
  assertEquals(
    page.lines()?.lines.find((l) => l.chat?.report)?.chat?.app,
    'recipes',
  )
  let frame = await frameOf(
    store,
    delivered.child,
    undefined,
    undefined,
    undefined,
    '/at',
    true,
  )
  assertEquals(
    frame?.frame.operator.lines.lines.find((l) => l.chat?.report)?.chat?.app,
    'recipes',
  )
  assert(
    frame?.own?.operator.lines.entries.some((b) =>
      b.entity.eid == delivered.through
    ),
  )
})

test("the work that answers an app's words is marked with that app, as no message", () => {
  let work = photoPage.lines()?.lines.filter((l) => l.chat?.work) ?? []
  assert(work.length > 0)
  assertEquals([...new Set(work.map((l) => l.chat?.app))], ['recipes'])
  assertEquals(work.some((l) => l.chat?.to || l.chat?.quote), false)
})

test('an app recap uses the original request and missing report from that root', () => {
  assertStringIncludes(recalled ?? '', 'Earlier in recipes')
  assertStringIncludes(
    recalled ?? '',
    `Person:
${photo}`,
  )
  assertStringIncludes(
    recalled ?? '',
    `Operator report:
${report}`,
  )
  assertEquals(held, undefined)
})

test('app recaps leave archived requests out of model context', async () => {
  await store.g.apply([{ entity: photoInput.entity, archived: {} }], {
    trusted: true,
  })
  assertEquals(await appRecap(store.g, followInput, new Set()), undefined)
})
