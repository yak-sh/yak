import { receive } from '@yaks/operator/operator-receive'
import { cleanup, test } from '@yaks/testing'
import type { Binding } from '@yaks/cloudflare-mail'
import {
  assert,
  assertEquals,
  assertMatch,
  assertStringIncludes,
} from '@std/assert'
import type { Item, Request } from '@yaks/model'
import { preparedPlatform as platform } from './testing.ts'
import { directoryOf, META, stamp } from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import { operatorModel, promptOf } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'
import { conversationOf } from '@yaks/operator/operator-host'
import { textSigned } from '@yaks/operator/operator-text-words'
import { rootOf } from '@yaks/operator/operator-root'
import { arrived, reading, Refused } from './mail-arrivals.ts'
import { arrived as textArrived } from './operator-texts.ts'
import { DISCLOSURE, REPLIES } from '@yaks/operator/operator-text-words'
import { endpoints } from './endpoints.ts'
import { codeOf } from '@yaks/member/referral'
import type { Env, Inbound } from './env.ts'
import { fetch as identity } from './identity.ts'
import { meta } from './speaks.ts'
import { line } from '@yaks/query'

let operatorService = await hostedOperatorService()

// A stranger signs up by sending one letter to the sign-up address
// (D-136811): its domain vouches for them, and they are a person with their
// own space, whose Operator answers in the letter's thread (T-138776).
let { env } = platform('signup', { MAIL_VIA: 'binding' })
let dir = directoryOf(env.STORE)

type Letter = Parameters<Binding['send']>[0]
let letters: Letter[] = []
let sent = 0
env.MAIL = {
  send: (letter) => {
    letters.push(letter)
    return Promise.resolve({ messageId: `sent-${++sent}` })
  },
} satisfies Binding

// The space's Operator is made by the letter, so its object starts with the
// first request it is sent, as the Builder object does.
let asked: Request[] = []
let services = new Map<string, ReturnType<typeof operatorService>>()
let serviceOf = (space: string, person: string) => {
  let held = services.get(space)
  if (!held) {
    services.set(
      space,
      held = operatorService(
        env,
        { person, role: 'owner', space },
        operatorModel((req) => {
          asked.push(req)
          let items: Item[] = [{
            kind: 'assistant',
            text: 'Welcome to yaks.app! What would you like to make first?',
          }]
          return Promise.resolve({
            id: crypto.randomUUID(),
            model: req.model,
            items,
            cost: 0.001,
          })
        }),
      ),
    )
  }
  return held
}
env.BUILDER = {
  idFromName: (name) => name,
  get: (name) => ({
    fetch: (req: globalThis.Request) =>
      serviceOf(String(name), req.headers.get('x-yak-person') ?? '').binding
        .get(name).fetch(req),
  }),
} as Env['BUILDER']
let drained = () => Promise.all([...services.values()].map((s) => s.drain()))

// A letter to the sign-up address, as Email Routing hands one over, its
// domain's verdict in the receiving MTA's header.
let letter = (
  from: string,
  { id = crypto.randomUUID() as string, vouched = true, reply = '' } = {},
): Inbound => {
  let address = from.match(/<(.+)>/)?.[1] ?? from
  let domain = address.split('@')[1]
  let headers = new Headers({
    From: from,
    To: 'signup@yaks.app',
    Subject: 'Sign me up',
    'Message-ID': `<${id}>`,
    'Content-Type': 'text/plain',
    'Authentication-Results': vouched
      ? `mx.cloudflare.net; dmarc=pass header.from=${domain}; dkim=pass`
      : `mx.cloudflare.net; dmarc=fail header.from=${domain}; dkim=fail`,
  })
  if (reply) headers.set('In-Reply-To', `<${reply}>`)
  return {
    from: address,
    to: 'Signup@Yaks.App',
    headers,
    raw: new Response(
      [...headers].map(([k, v]) => `${k}: ${v}`).join('\r\n') +
        '\r\n\r\nHi yaks.app, sign me up! (invite from Jeff, k7q2)',
    ).body!,
    setReject: () => {},
  }
}

// Jeff, whose invite's code (referral.ts) every sign-up here carries.
let jeff = crypto.randomUUID()
await dir.stamp({
  entities: [{
    entity: { eid: jeff },
    person: {},
    email: { address: 'jeff@example.com' },
    doc: { title: 'Jeff' },
  }],
})
await codeOf(dir, jeff, () => 'k7q2')

let request = await arrived(
  await reading(letter('Dana Reyes <Dana@Example.com>', { id: 'dana-1' }), env),
  env,
)
await drained()
let person = (await dir.personAt('dana@example.com'))!
let [seat] = await dir.seats(person, 'owner')
let space = seat.space as Space
let said = asked.at(-1)!.items.at(-1)
let { html } = await conversationOf(
  services.get(space.eid)!.store,
  '/at',
  rootOf(space.eid, person),
)
let [reply] = letters.splice(0)

// Writing again, and two letters that make nobody.
await arrived(
  await reading(letter('dana@example.com', { id: 'dana-2' }), env),
  env,
)
await drained()
let again = {
  person: await dir.personAt('dana@example.com'),
  spaces: (await dir.seats(person, 'owner')).length,
  letters: letters.splice(0).length,
  heard: asked.at(-1)!.items.at(-1),
}
let refused = []
for (
  let [from, vouched] of [
    ['eve@example.com', false],
    ['noreply@example.com', true],
  ] as const
) {
  refused.push(
    await arrived(await reading(letter(from, { vouched }), env), env)
      .catch((e) => e),
    await dir.personAt(from),
  )
}
// The Operators the letters made, beside the platform's own space's, which a
// seat written there tells (@yaks/directory/seats-effects).
let platformSpace = (await dir.space(META.space))?.eid
let operators = [...services.keys()].filter((s) => s != platformSpace).length
let danaInvited = await dir.referral(person)

test('a letter to the sign-up address makes its sender a person with their own space and its Operator', async () => {
  assertEquals((await dir.known(person))?.name, 'Dana Reyes')
  assertEquals(space.slug, 'dana')
  assertEquals(seat.own, true)
  assertEquals(!!space.operator, true)
  assertEquals(typeof request, 'string')
})

test('the letter is their first words to the Operator, marked as signing up, and it answers in the thread', () => {
  assertEquals(said?.kind, 'user')
  assertMatch(
    said?.kind == 'user' ? said.text : '',
    /By email, signing up \(letter \S+;[^)]*\): Hi yaks\.app, sign me up!/,
  )
  assertStringIncludes(html, 'sign me up!')
  assertEquals(reply.to, 'dana@example.com')
  assertEquals(reply.subject, 'Re: Sign me up')
  assertEquals(reply.headers?.['In-Reply-To'], '<dana-1>')
  assertStringIncludes(reply.text!, 'What would you like to make first?')
  assertStringIncludes(reply.text!, space.operator!)
})

// They have a space now, so the Operator hears them write, not sign up.
test('a second letter from them reaches the same space, with no second person', () => {
  let { heard, ...rest } = again
  assertEquals(rest, { person, spaces: 1, letters: 1 })
  assertMatch(
    heard?.kind == 'user' ? heard.text : '',
    /By email \(letter \S+;[^)]*\): Hi yaks\.app, sign me up!/,
  )
})

test('a letter that carries an invite credits whoever invited them', () => {
  assertEquals(danaInvited?.inviter, jeff)
})

test('a letter its domain does not vouch for, or from a machine, signs nobody up', () => {
  assertEquals(refused.map((r) => r instanceof Refused || r), [
    true,
    null,
    true,
    null,
  ])
  assertStringIncludes(refused[0].message, 'signed nobody up')
  assertEquals(operators, 1)
})

let developer = 'developer@example.com'
let card = await identity(
  new globalThis.Request('https://yaks.app/login', {
    method: 'POST',
    headers: { origin: 'https://yak.sh' },
    body: new URLSearchParams({ address: developer }),
  }),
  env,
)
let codeCard = await card.text()
assertEquals(card.status, 200)
let devLetter = `sent-${sent}`
assertEquals(
  letters.at(-1)?.to,
  developer,
  codeCard.match(/never left: [^<]*/)?.[0],
)

let fromLetter = async (address: string, reply?: string) => {
  await arrived(await reading(letter(address, { reply }), env), env)
  await drained()
  let person = (await dir.personAt(address))!
  let [row] = await meta(env).query(
    line`.entity.eid=${person}&.person&?signup_source`,
  )
  return { person, source: row.signup_source, prompt: asked.at(-1)! }
}
let wrongRecipient = await fromLetter('different@example.com', devLetter)
let direct = await fromLetter('unthreaded@example.com')
let followed = await fromLetter(developer, devLetter)
let repeated = await fromLetter(developer, devLetter)

test('a verified reply carries the yak.sh source and opens developer guidance for the first answer', async () => {
  assertEquals(followed.source, { source: 'yak.sh' })
  let first = followed.prompt.items.at(-1)
  assertMatch(
    first?.kind == 'user' ? first.text : '',
    /Signed up from yak\.sh\. .*By email, signing up/,
  )
  assertMatch(
    JSON.stringify(followed.prompt.turnContext),
    /Install yak.+deno run -A jsr:@yaks\/cli\/install.+yak auth yaks\.app.+connector.+first app/,
  )
  assertEquals((await dir.referral(followed.person))?.inviter, jeff)
  let next = repeated.prompt.items.at(-1)
  assertMatch(next?.kind == 'user' ? next.text : '', /By email \(letter /)
  assertEquals(
    next?.kind == 'user' && next.text.includes('Signed up from yak.sh'),
    false,
  )
})

test('a different recipient or a standalone letter cannot inherit the yak.sh source', () => {
  assertEquals([wrongRecipient.source, direct.source], [undefined, undefined])
})

// A stranger signs up by texting the platform's number, once that is switched
// on (TEXT_SIGNUP): the text is their consent to be texted back, and the
// Operator's first answer carries the disclosure (T-136824).
let FREE = '+18885550100'
let texts: { from: string; to: string; text: string }[] = []
let telnyx = endpoints(globalThis).open(async (req) => {
  let path = new URL(req.url).pathname
  if (path == '/messaging_profiles') {
    return Response.json({ data: [{ id: 'profile-1' }] })
  }
  if (path.endsWith('/phone_numbers')) {
    return Response.json({ data: [{ phone_number: FREE }] })
  }
  let sent = await req.json()
  texts.push({ from: sent.from, to: sent.to, text: sent.text })
  return Response.json({ data: { id: `msg-${texts.length}` } })
})
cleanup(() => telnyx.stop())
Object.assign(env, {
  PHONE_SENDER: { via: 'telnyx' },
  TELNYX_API: telnyx.url,
  TELNYX_API_KEY: 'a-key',
})
let SAY = 'Hi yaks.app, sign me up! (invite from Jeff, k7q2)'
let texting = async (
  from: string,
  text: string,
  id: string = from + text,
  to = FREE,
) => {
  await textArrived(env, {
    id,
    from,
    to,
    text,
    at: '2026-11-05T15:00:00Z',
    rcs: false,
    media: [],
    via: 'telnyx',
  })
  await drained()
}

let ANA = '+12695550177', ABROAD = '+447700900123', BO = '+12695550188'
await texting(ANA, SAY)
let unread = { person: await dir.phoned(ANA), texts: texts.length }
env.TEXT_SIGNUP = 'on'
await texting(ANA, SAY, 'ana-1')
await texting(ANA, SAY, 'ana-1')
let ana = (await dir.phoned(ANA))!
let agreed = await dir.texting(ana)
let anaSpace = (await dir.seats(ana, 'owner'))[0].space as Space
let anaAsked = asked.at(-1)!.items.at(-1)
let anaInvited = await dir.referral(ana)
let firstText = texts.splice(0)
await texting(ANA, 'Make me a recipe box')
let secondText = texts.splice(0)
// A YES while she agrees to texts answers the Operator; after STOP it opts her
// in again, however often the provider posts it.
await texting(ANA, 'Yes', 'ana-yes')
let yesAsked = asked.at(-1)!.items.at(-1)
let yesTexts = texts.splice(0)
await texting(ANA, 'STOP', 'ana-stop')
let anaStopped = await dir.texting(ana)
let askedBefore = asked.length
await texting(ANA, 'YES', 'ana-back')
await texting(ANA, 'YES', 'ana-back')
let anaBack = await dir.texting(ana)
let backAsked = asked.length - askedBefore
let backTexts = texts.splice(0)
await texting(ABROAD, SAY)
// A number the platform is retiring still hears replies, and signs nobody up.
await texting(BO, SAY, 'bo-1', '+18665550111')
// A number yaks.app holds is a space's or an app's line: what it texts the
// platform's number answers the platform's own text, and signs nobody up.
let HELD = '+12695550199'
await stamp(env, {
  entities: [{
    entity: { eid: crypto.randomUUID() },
    phone_line: {
      number: HELD,
      via: 'telnyx',
      space: (await dir.space(META.space))!.eid,
    },
  }],
})
await texting(HELD, SAY, 'held-1')

test('a stranger who texts is left unread until signing up by text is switched on, and a number abroad, or a text to a number the platform does not send from, signs nobody up', async () => {
  assertEquals([unread.person ?? null, unread.texts], [null, 0])
  assertEquals(await dir.phoned(ABROAD), null)
  assertEquals(await dir.phoned(BO), null)
})

test('a text from a number yaks.app holds signs nobody up', async () => {
  assertEquals(await dir.phoned(HELD), null)
})

test('a text from a number nobody wears makes a person wearing it, their consent in their words, and their own space', () => {
  assertEquals(anaInvited?.inviter, jeff)
  assertEquals(agreed?.number, ANA)
  assertEquals(agreed?.consent, SAY)
  assertStringIncludes(anaSpace.slug, 'space-')
  assertEquals(!!anaSpace.operator, true)
})

test('the Operator hears the text as signing up and answers it once, with STOP and HELP after its sign-off; later answers leave them off', () => {
  assertEquals(anaAsked?.kind, 'user')
  assertStringIncludes(
    anaAsked?.kind == 'user' ? anaAsked.text : '',
    `By text, signing up from ${ANA}: ${SAY}`,
  )
  assertEquals(firstText, [{
    from: FREE,
    to: ANA,
    text: `Welcome to yaks.app! What would you like to make first?\n\n${
      textSigned(anaSpace)
    }\n${DISCLOSURE}`,
  }])
  assertEquals(secondText.length, 1)
  assertEquals(secondText[0].text.includes(DISCLOSURE), false)
})

test('a YES from someone who agrees to texts is a request to the Operator, not START', () => {
  assertStringIncludes(yesAsked?.kind == 'user' ? yesAsked.text : '', 'Yes')
  assertEquals(yesTexts.length, 1)
  assertEquals(yesTexts[0].text.includes(REPLIES.start), false)
})

test('a YES from someone who said STOP opts them in again, and posted twice is still no request', () => {
  assertEquals(anaStopped, null)
  assertEquals(anaBack?.consent, 'YES')
  assertEquals(backAsked, 0)
  assertEquals(backTexts.map((t) => t.text), [
    REPLIES.stop,
    REPLIES.start,
    REPLIES.start,
  ])
})

let firstChat = async (email: string, populated = false) => {
  let person = crypto.randomUUID()
  await dir.stamp({
    entities: [{
      entity: { eid: person },
      person: {},
      email: { address: email },
    }],
  })
  let space = await dir.own(person)
  if (populated) {
    await dir.stamp({
      entities: [{
        entity: { eid: '$app' },
        app: {
          space: space.eid,
          slug: 'garden',
          store: space.store + '/garden',
        },
        doc: { title: 'Garden' },
      }],
    })
  }
  let service = serviceOf(space.eid, person)
  let send = async (say: string) => {
    await receive(
      service.store,
      { space: space.eid, person, channel: 'chat' },
      say,
    )
    await service.drain()
    return promptOf(asked.at(-1)!)
  }
  return {
    first: await send('What can you do for me?'),
    next: await send('Tell me more.'),
  }
}

let custom = await firstChat('dana@work.example')
let shared = await firstChat('ana@gmail.com')
let established = await firstChat('jo@work.example', true)

test('first chats in empty home spaces provide only custom addresses for signup research', () => {
  for (let { first, next } of [custom, shared]) {
    assertStringIncludes(first, 'Someone signing up')
    assertStringIncludes(first, 'Their space has no apps yet.')
    assert(!next.includes("This is the person's first message"))
  }
  assertStringIncludes(custom.first, 'dana@work.example')
  assert(!shared.first.includes('ana@gmail.com'))
  assertStringIncludes(shared.first, 'There is no email domain to research.')
})

test('a first chat in a space with apps gets its app map', () => {
  assertStringIncludes(established.first, 'Garden')
  assert(!established.first.includes('Their space has no apps yet.'))
})
