// The stores, yak-letters and the kernel's senders, each reached only as its
// binding reaches it: a sign-in code is typed from the letter that arrived.
import { equal, test, until } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { consentEid, stash } from '@yaks/phone'
import { handing as texting } from '@yaks/phone/handed'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { appStore } from '../directory.ts'
import { meta } from '../speaks.ts'
import { handing } from '@yaks/mail/handed'
import type { Env } from '../env.ts'
import { platformPost } from '../mail-host.ts'
import { PILOT } from '@yaks/phone/app-texts'
import { appLetters } from '../metered.ts'
import { connector, fresh, seed, signIn } from '../probe.ts'
import { letters } from '../../../packages/cloudflare-mail/testing.ts'
import type { Handing as Apps } from '@yaks/store/app-letters-handed'
import worker from './index.ts'

let rig = async () => {
  let line = { cut: 0, rings: 0, sent: 0, apps: [] as string[] }
  let texts = stash()
  let env!: Env
  let k = await fresh({}, (given: Env) => {
    env = given
    let door = handing(platformPost(env))
    let bound = {
      STORE: env.STORE,
      ERRORS: env.ERRORS,
      TEXTS: texting(texts),
      APEX: env.APEX,
      APP_LETTERS: {
        send: async (...said: Parameters<Apps['send']>) => {
          line.apps.push(said[0].store)
          return (await appLetters(env)).send(...said)
        },
        once: async (...said: Parameters<Apps['once']>) =>
          (await appLetters(env)).once(...said),
        text: async (...said: Parameters<Apps['text']>) =>
          (await appLetters(env)).text(...said),
        went: async (...said: Parameters<Apps['went']>) =>
          (await appLetters(env)).went(...said),
        post: async (...said: Parameters<Apps['post']>) =>
          (await appLetters(env)).post(...said),
        unsubscribes: async (...said: Parameters<Apps['unsubscribes']>) =>
          (await appLetters(env)).unsubscribes(...said),
      },
      MAIL: {
        ...door,
        send: (
          m: Parameters<typeof door.send>[0],
        ) => (line.sent++, door.send(m)),
      },
    } as unknown as Parameters<typeof worker.fetch>[1]
    env.LETTERS = {
      fetch: (request: Request) => {
        line.rings++
        if (line.cut-- > 0) return Promise.reject(new Error('ring dropped'))
        return worker.fetch(request, bound, { waitUntil: () => {} })
      },
    } as unknown as Env['LETTERS']
  })
  return { k, line, texts, env }
}

test('a sign-in letter is sent by yak-letters, once', async () => {
  let { k, line } = await rig()
  line.sent = line.rings = 0
  let { email } = await signIn(k)
  equal(letters(k, email).length, 1)
  equal(line.sent, 1)
  equal(line.rings > 0, true)
})

test("a sign-in letter whose ring was dropped is sent by the alarm's ring", async () => {
  let { k, line } = await rig()
  Object.assign(line, { sent: 0, rings: 0, cut: 1 })
  let { email } = await signIn(k)
  equal(letters(k, email).length, 1)
  equal(line.sent, 1)
  equal(line.rings > 1, true)
})

test("the directory's text is sent by yak-letters, once", async () => {
  let { env, texts } = await rig()
  let person = mint(), eid = mint()
  await meta(env).apply([
    { entity: { eid: person }, phone: { number: '+12695550142' } },
    {
      entity: { eid: consentEid(person) },
      sms_consent: { person, consent: 'Text me.', at: '2026-12-01T00:00:00Z' },
    },
    {
      entity: { eid },
      doc: { body: 'Hello' },
      text: {},
      deliver: { to: person },
    },
  ], KERNEL)
  await until(() => texts.sent.length, { label: 'the text sent' })
  equal(texts.sent, [{ to: '+12695550142', text: 'Hello' }])
})

// Two apps in two spaces, whose stores one yak-letters serves.
let two = async () => {
  let r = await rig()
  let tag = crypto.randomUUID().slice(0, 6)
  let slugs = [`ada${tag}`, `bea${tag}`]
  let them = await seed(r.k, slugs.map((slug) => ({ slug, apps: ['club'] })))
  let agent = connector(r.k, them.cookie)
  let apply = (space: string, entities: unknown[]) =>
    agent.tool('graph_apply', { space, app: 'club', entities })
  let emails = async (slug: string) =>
    (await r.k.dir.at(them.eids[slug]))?.meter?.emails ?? 0
  // The club of `slug` as the kernel writes to its store.
  let store = async (slug: string) => {
    let space = (await r.k.dir.at(them.eids[slug]))!
    let app = (await r.k.dir.app(space, 'club'))!
    return metaOf(appStore(r.env.STORE, space, app, r.env), KERNEL)
  }
  return { ...r, slugs, agent, apply, emails, tag, store, eids: them.eids }
}

test("each app's letter leaves once from its own address, counted to its own space", async () => {
  let { k, line, slugs, apply, emails, tag } = await two()
  let to = (slug: string) => `reader-${slug}@example.com`
  await Promise.all(slugs.map((slug) => {
    let person = mint()
    return apply(slug, [
      { entity: { eid: person }, email: { address: to(slug) } },
      {
        entity: { eid: mint() },
        doc: { title: 'Potluck', body: `From ${slug}` },
        mail: {},
        deliver: { to: person },
      },
    ])
  }))
  await until(() => slugs.every((slug) => letters(k, to(slug)).length), {
    label: 'both letters',
  })
  await until(
    async () => (await Promise.all(slugs.map(emails))).every((n) => n),
    { label: 'both counted' },
  )
  await k.settled()
  equal(
    slugs.map((slug) => letters(k, to(slug)).map((l) => l.from)),
    slugs.map((slug) => [`${slug}.club@yaks.app`]),
  )
  equal(await Promise.all(slugs.map(emails)), [1, 1])
  equal(new Set(line.apps).size, 2)
  equal(line.apps.length, 2)
  equal(line.apps.every((store) => store.includes(tag)), true)
})

test("an app's text is judged by its own space's plan", async () => {
  let { slugs: [slug], agent, apply } = await two()
  let person = mint(), eid = mint()
  await apply(slug, [
    { entity: { eid: person }, phone: { number: '+12695550143' } },
    {
      entity: { eid: consentEid(person) },
      sms_consent: { person, consent: 'Text me.', at: '2026-12-01T00:00:00Z' },
    },
    { entity: { eid }, doc: { body: 'Hi' }, text: {}, deliver: { to: person } },
  ])
  let reason = ''
  await until(async () => {
    let { rows } = await agent.answer('graph_query', {
      space: slug,
      app: 'club',
      query: `.entity.eid=${eid} ?bounced`,
    }) as unknown as { rows: { bounced?: { reason: string } }[] }
    return reason = rows?.[0]?.bounced?.reason ?? ''
  }, { label: 'the text refused' })
  equal(reason, PILOT)
})

test("an app's posted notice reaches its subscriber with a link that ends it", async () => {
  let { k, line, slugs: [slug], agent, apply } = await two()
  let write = (path: string, content: string) =>
    agent.tool('app_files', {
      space: slug,
      app: 'club',
      op: 'write',
      path,
      content,
    })
  await write(
    'vocab.json',
    JSON.stringify({
      $defs: { club_notice: { notice: true, properties: {} } },
    }),
  )
  await agent.tool('app_deploy', { space: slug, app: 'club' })
  let host = `${slug}.${k.host}`, to = `member-${slug}@example.com`
  let click = (body: string, action: string) => {
    let u = new URL(
      body.match(
        new RegExp(`https://[^\\s)]+/api/notices/${action}\\?t=[^\\s)]+`),
      )![0],
    )
    return k.at(u.host, u.pathname + u.search)
  }
  equal(
    (await k.at(host, '/club/api/notices/subscribe', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: to }),
    })).status,
    200,
  )
  await until(() => letters(k, to).length == 1, { label: 'the confirmation' })
  equal((await click(letters(k, to)[0].body, 'confirm')).status, 200)
  await apply(slug, [{
    entity: { eid: mint() },
    club_notice: {},
    doc: { title: 'Meeting', body: 'At 7pm.' },
  }])
  await until(() => letters(k, to).length == 2, { label: 'the notice' })
  equal(letters(k, to)[1].subject, 'Meeting')
  equal((await click(letters(k, to)[1].body, 'unsubscribe')).status, 200)
  equal(line.apps.length, 2)
})

test("a reply to an app's letter is copied to its owner, once", async () => {
  let { k, env, slugs: [slug], eids, store } = await two()
  let owner = `owner-${slug}@example.com`, to = `reader-${slug}@example.com`
  await meta(env).apply([{
    entity: { eid: eids[`${slug}/club`] },
    bcc: { address: owner },
  }], KERNEL)
  let person = mint(), letter = mint()
  await (await store(slug)).apply([
    { entity: { eid: person }, email: { address: to } },
    {
      entity: { eid: letter },
      doc: { title: 'Potluck', body: 'Friday at six.' },
      mail: {},
      deliver: { to: person },
    },
  ])
  await until(() => letters(k, to).length, { label: 'the letter' })
  await (await store(slug)).apply([{
    entity: { eid: mint() },
    doc: { title: 'Re: Potluck', body: 'I will bring soup.' },
    mail: { from: to, to: `${slug}.club@yaks.app`, reply_to: letter },
  }])
  let copies = () =>
    letters(k, owner).filter((l) => l.body.includes('I will bring soup.'))
  await until(() => copies().length, { label: 'the copy' })
  await k.settled()
  equal(copies().length, 1)
})

test("a sign-up's thanks leave from its app through yak-letters, once", async () => {
  let { k, slugs: [slug], store } = await two()
  let form = mint(), question = mint(), to = `ann-${slug}@example.com`
  await (await store(slug)).apply([
    {
      entity: { eid: form },
      form: { thanks: 'See you Sunday.' },
      doc: { title: 'Kids' },
    },
    {
      entity: { eid: question },
      question: { form, label: 'Email', kind: 'email' },
    },
  ])
  await (await store(slug)).apply([{
    entity: { eid: mint() },
    registration: { form, answers: { [question]: to } },
    completed: {},
  }])
  await until(() => letters(k, to).length, { label: 'the thanks' })
  await k.settled()
  equal(
    letters(k, to).map((l) => [l.from, l.body.includes('See you Sunday.')]),
    [[`${slug}.club@yaks.app`, true]],
  )
})

test("an app's chat message is judged by its own connections", async () => {
  let { slugs: [slug], store } = await two()
  let room = mint(), eid = mint(), connection = mint()
  let club = await store(slug)
  await club.apply([
    {
      entity: { eid: room },
      chat_room: { via: 'discord', id: 'general', server: 'barn' },
    },
    {
      entity: { eid },
      chat_message: { via: 'discord', connection },
      doc: { body: 'See you there.' },
      deliver: { to: room },
    },
  ])
  let reason = ''
  await until(async () => {
    let [row] = await club.query(line`.entity.eid=${eid}&*`, { trusted: true })
    return reason = String(
      (row?.bounced as { reason?: string } | undefined)?.reason ?? '',
    )
  }, { label: 'the message refused' })
  equal(reason, `connection ${connection} posts into no server here`)
})
