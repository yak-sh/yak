import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { test } from '@yaks/testing'
import { brokerKey } from '@yaks/connections'
import type { D1Like } from '@yaks/d1'
import { fromBase64url, toBase64url } from '@yaks/fp'
import { mailboxId, mailboxQuery } from '@yaks/connections/gmail-mailbox'
import { line } from '@yaks/query'
import { counting } from '../../packages/d1/testing.ts'
import { connecting, connectionsOf, ownConnections } from './connections.ts'
import { KERNEL } from '@yaks/store/meta'
import { rootOf } from '@yaks/operator/operator-root'
import { meta } from './speaks.ts'
import { rfc822 } from '../../packages/cloudflare-mail/testing.ts'
import { directoryOf } from './directory.ts'
import { platform } from './testing.ts'
import { call } from './tools.ts'
import { packageTools } from './package-tools.ts'
import { post } from './agent.ts'
import { hostedOperatorMemory } from './testing.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'
import type { Binding } from '@yaks/cloudflare-mail'
import { CallError } from '@yaks/tools/errors'
import { mailSend } from './channels-host.ts'
import { markOf } from '@yaks/mail/sent'
import { operatorContext } from './operator-lent.ts'
import { metering, operatorPost } from './metered.ts'
import { written } from './reach.ts'
import { inAppRows } from './tool.ts'

let operatorService = await hostedOperatorService()

let operatorMemory = await hostedOperatorMemory()

/** A space whose Gmail mailbox is connected, polled once, and delivering
 * into its app `office`. */
let connected = async () => {
  let vault = counting()
  let primary = 'mailbox@workspace.example'
  let alias = 'office@workspace.example'
  let scopes = ['https://mail.google.com/']
  let signIn: Record<string, string> | undefined
  // Every space signs in through Nango's own verified Gmail app.
  let config = 'google-mail'
  let granted = false
  let settledAs = primary
  let send: string[] = []
  let content: string[] = []
  let ids: string[] = []
  let old = Date.now() - 60_000
  let raws: Record<string, string> = {}
  let arrive = (id: string, headers: Record<string, string>, text: string) => {
    raws[id] = toBase64url(new TextEncoder().encode(rfc822(headers, text)))
    // Gmail's history names what it holds more than once, and its own sent
    // letters and those before the mailbox started, which are never read.
    ids = ['old', 'sent', id, id]
  }
  let fetcher: typeof fetch = async (input, init) => {
    let req = new Request(input, init)
    let url = new URL(req.url)
    if (url.host == 'api.nango.dev') {
      if (url.pathname == '/connect/sessions') {
        let body = await req.json()
        assertEquals(body.allowed_integrations, [config])
        assertEquals(
          body.integrations_config_defaults[config].connection_config
            .oauth_scopes_override,
          scopes.join(','),
        )
        signIn = body.tags
        return Response.json({
          data: { connect_link: 'https://connect.nango.dev/test' },
        })
      }
      if (url.pathname == '/connections') {
        return Response.json({
          connections: granted && signIn
            ? [{
              provider_config_key: config,
              connection_id: 'test',
              tags: signIn,
            }]
            : [],
        })
      }
      return Response.json({
        credentials: {
          access_token: 'gmail-test',
          expires_at: new Date(Date.now() + 3_600_000).toISOString(),
          raw: { scope: scopes.join(' ') },
        },
      })
    }
    assertEquals(url.host, 'gmail.googleapis.com')
    assertEquals(req.headers.get('authorization'), 'Bearer gmail-test')
    let path = url.pathname.replace('/gmail/v1/users/me', '')
    if (path == '/profile') {
      return Response.json({ emailAddress: settledAs, historyId: '100' })
    }
    if (path == '/settings/sendAs') {
      return Response.json({
        sendAs: [
          { sendAsEmail: primary, isPrimary: true },
          { sendAsEmail: alias, verificationStatus: 'accepted' },
          {
            sendAsEmail: 'pending@workspace.example',
            verificationStatus: 'pending',
          },
        ],
      })
    }
    if (path == '/history') {
      assertEquals(url.searchParams.get('historyTypes'), 'messageAdded')
      return Response.json({
        historyId: '101',
        history: [{ messagesAdded: ids.map((id) => ({ message: { id } })) }],
      })
    }
    if (path == '/messages/send') {
      send.push(new TextDecoder().decode(fromBase64url((await req.json()).raw)))
      return Response.json({ id: 'sent' })
    }
    if (path.startsWith('/messages/')) {
      let id = path.split('/').at(-1)!
      if (url.searchParams.get('format') == 'raw') {
        content.push(id)
        return Response.json({ raw: raws[id] })
      }
      return Response.json({
        internalDate: String(id == 'old' ? old : Date.now()),
        labelIds: [id == 'sent' ? 'SENT' : 'INBOX'],
      })
    }
    throw new Error('Unexpected Gmail request ' + path)
  }
  let k = platform('gmail mailbox', {
    CONNECTION_FETCH: fetcher,
    VAULT: vault.db as unknown as D1Like,
    VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
  })
  let { env } = k
  let dir = directoryOf(env.STORE)
  let person = crypto.randomUUID()
  let slug = 'workspace-mail'
  let owner = { 'x-yak-person': person, 'x-yak-role': 'owner' }
  let eid = await dir.mint(person, slug, 'Workspace Mail', owner)
  let space = (await dir.at(eid))!
  let tool = (name: string, args: Record<string, unknown>) =>
    call({ env, dir, person }, name, { space: slug, ...args })
  await tool('app_new', { slug: 'office', title: 'Office' })
  await meta(env).apply([
    brokerKey('nango', 'broker-test'),
    {
      entity: { eid: person },
      person: {},
      doc: { title: 'Test Owner' },
      email: { address: 'owner@example.net' },
    },
  ], KERNEL)
  let configured = await tool('space_gmail_mailbox', {
    space: slug,
    address: primary,
    app: 'office',
  })
  assertStringIncludes(configured.text!, `Connect ${primary}`)
  let [row] = await meta(env).query(mailboxQuery(space.eid), {
    trusted: true,
  })
  let requested = row.gmail_mailbox as { connection: string }
  let form = new FormData()
  form.set('do', 'signin')
  form.set('connection', requested.connection)
  let signedIn = await connecting(
    new Request(`https://yaks.app/manage/${slug}/connections`),
    env,
    space,
    { person, role: 'owner' },
    form,
  )
  assert(signedIn instanceof Response, JSON.stringify(signedIn))
  assertEquals(
    signedIn.headers.get('location'),
    'https://connect.nango.dev/test',
  )
  assertEquals(signIn?.end_user_email, primary)
  let waiting = await tool('space_gmail_mailbox', { space: slug })
  assertStringIncludes(waiting.text, `Connect ${primary}`)
  granted = true
  let at = Date.now()
  let tick = async () => {
    await meta(env).apply([{
      entity: { eid: mailboxId(eid) },
      fired: { at: new Date(++at).toISOString() },
    }], KERNEL)
    await k.settled()
  }
  await tick()
  let status = await tool('space_gmail_mailbox', { space: slug })
  assertStringIncludes(status.text!, 'Receiving mail since')
  assertStringIncludes(status.text!, alias)
  assertEquals(content, [])
  let mailed: string[] = []
  env.MAIL = {
    send: (letter) => {
      mailed.push(String(letter.from))
      return Promise.resolve({ messageId: `mailed-${mailed.length}` })
    },
  } satisfies Binding
  let operator = operatorMemory(undefined, {}, {
    operator: operatorPost(env, undefined, () => space.eid),
  })
  let service = operatorService(
    env,
    { person, role: 'owner', space: eid },
    operatorModel(() =>
      Promise.resolve({
        id: crypto.randomUUID(),
        model: 'test-model',
        items: [{ kind: 'assistant', text: 'Thank you.' }],
        cost: 0,
      })
    ),
    operator,
  )
  env.BUILDER = service.binding
  let appMail = (name: string, args: Record<string, unknown>, who = person) => {
    let ctx = { env, dir, person: who }
    let tool = [...post(ctx).tools!, ...packageTools(ctx)]
      .find((entry) => entry.name == name)!
    return tool.run!({
      entity: { eid: crypto.randomUUID() },
      call: { args: { space: slug, app: 'office', ...args } },
    }, operator.g)
  }
  // A letter as the Operator writes it: shown what its recipient was sent,
  // then sent with the seen mark.
  let write = async (who: string, args: Record<string, unknown>) => {
    let tool = mailSend(
      env,
      await operatorContext(env, { person: who }, space),
      space,
      operator,
    )
    let seen = markOf(await tool.run(args))
    return seen ? await tool.run({ ...args, seen }) : await tool.run(args)
  }
  let join = async (role: 'editor' | 'viewer', address: string) => {
    let who = crypto.randomUUID()
    await meta(env).apply([
      {
        entity: { eid: who },
        person: {},
        doc: { title: `Test ${role}` },
        email: { address },
      },
      {
        entity: { eid: crypto.randomUUID() },
        member: { person: who, space: eid, role },
      },
    ], KERNEL)
    return who
  }
  return {
    k,
    env,
    dir,
    space,
    slug,
    person,
    primary,
    alias,
    send,
    content,
    mailed,
    operator,
    service,
    tick,
    tool,
    appMail,
    arrive,
    write,
    join,
    [Symbol.asyncDispose]: () => k[Symbol.asyncDispose](),
  }
}

test('a space connects a Gmail mailbox and sends and receives through its app', async () => {
  await using m = await connected()
  let {
    k,
    env,
    space,
    slug,
    person,
    primary,
    alias,
    send,
    content,
    operator,
    tick,
    tool,
    appMail,
    arrive,
    write,
  } = m
  arrive('arrived', {
    From: 'Test Sender <tester@example.net>',
    To: alias,
    Subject: 'Mailbox test',
    'Message-ID': '<delivered@example.net>',
  }, 'Hello from the test mailbox.')
  await tick()
  let letters = await appMail('mail_list', {
    app: 'office',
    direction: 'received',
  })
  assertEquals(content, ['arrived'])
  assertEquals(letters.length, 1)
  assertEquals((letters[0].mail as { to: string }).to, alias)
  assertEquals((letters[0].doc as { title: string }).title, 'Mailbox test')
  let editor = await m.join('editor', 'editor@example.net')
  let response = {
    app: 'office',
    from: alias,
    to: 'tester@example.net',
    subject: 'Mailbox response',
    body: 'A reply from the test space.',
  }
  // The tester wrote first, so the first call shows that letter and sends
  // nothing (@yaks/mail/sent); the second hands back its seen mark.
  let shown = await appMail('store_mail_send', response, editor)
  assertEquals(shown.some((b) => b.mail), false)
  let seen = markOf(
    shown.map((b) => (b.content as { body?: string } | undefined)?.body).join(
      '',
    ),
  )
  let posted = await appMail('store_mail_send', { ...response, seen }, editor)
  let sent = posted.find((b) => b.mail)!.mail as {
    from: string
    connection: string
  }
  assertEquals(sent.from, primary)
  await k.settled()
  assertEquals(send.length, 1)
  assertStringIncludes(send[0], `From: ${primary}\r\n`)
  assertStringIncludes(send[0], 'To: tester@example.net')

  let target = await inAppRows(
    { env, dir: m.dir, person: editor },
    { space: slug, app: 'office' },
    true,
  )
  let reply = await written(env, [target], target, [{
    entity: { eid: '$reply' },
    doc: { title: 'Re: Mailbox test', body: 'Thanks for writing.' },
    mail: {
      from: 'someone@else.example',
      name: 'Office',
      reply_to: letters[0].entity.eid,
    },
    deliver: {
      to: (posted.find((b) => b.deliver)!.deliver as { to: string }).to,
    },
  }])
  assertEquals(
    (reply.bundles.find((b) => b.mail)!.mail as { from: string }).from,
    primary,
  )
  await k.settled()
  assertEquals(send.length, 2)
  assertStringIncludes(send[1], `From: "Office" <${primary}>\r\n`)
  assertStringIncludes(send[1], 'In-Reply-To: <delivered@example.net>')

  await write(person, {
    to: 'owner@example.net',
    name: 'Test Owner',
    subject: 'Operator mailbox test',
    text: 'The Operator sends through the same mailbox.',
  })
  await operator.fx.work(operator.g)
  assertEquals(send.length, 3)
  assertStringIncludes(send[2].split('\r\n')[0], `<${primary}>`)
  assertStringIncludes(send[2], 'To: owner@example.net')

  let sender = metering(env, () => null, {
    send: () => Promise.reject(new Error('Expected Gmail delivery')),
  }, () => ({
    app: target.app.eid,
    space: space.eid,
  }))
  await sender.send({
    from: alias,
    connection: sent.connection,
    to: 'tester@example.net',
    subject: 'Queued before the sender address was fixed',
    text: 'Hello',
    html: '<p>Hello</p>',
  })
  assertEquals(send.length, 4)
  assertStringIncludes(send[3], `From: ${primary}\r\n`)

  await tool('space_gmail_mailbox', { space: slug, disconnect: true })
  assertEquals(
    await meta(env).query(mailboxQuery(space.eid), { trusted: true }),
    [],
  )
  assert(
    !(await meta(env).query(line`.entity.eid=${mailboxId(space.eid)}&?wake`))[0]
      ?.wake,
  )
})

test('an owner’s Operator takes the space’s mailbox over every other Gmail account', async () => {
  await using m = await connected()
  let { env, dir, space, person } = m
  let gmail = async () =>
    (await ownConnections(env, { person, dir }, space)).get('gmail')?.entity.eid
  let [box] = await meta(env).query(mailboxQuery(space.eid), { trusted: true })
  let first = (box.gmail_mailbox as { connection: string }).connection
  let [held] = await meta(env).query(line`.entity.eid=${first}&.connection&*`, {
    trusted: true,
  })
  // A later account of the space, then chosen as its mailbox.
  let later = crypto.randomUUID(), own = crypto.randomUUID()
  let address = 'menno@workspace.example'
  let like = (eid: string, owner: string) => ({
    entity: { eid },
    connection: { ...held.connection as object, owner, account: address },
    secret: { value: (held.secret as { value: string }).value },
  })
  await meta(env).apply([like(later, space.eid)], KERNEL)
  assertEquals(await gmail(), first)
  await meta(env).apply([{
    entity: { eid: mailboxId(space.eid) },
    gmail_mailbox: { connection: later, address },
  }], KERNEL)
  assertEquals(await gmail(), later)
  await meta(env).apply([like(own, person)], KERNEL)
  assertEquals(await gmail(), later)
})

test('every member’s Operator sends through the active Gmail mailbox', async () => {
  await using m = await connected()
  let { person, primary, alias, send, mailed, operator, write, join } = m
  let letter = (from?: string) => ({
    to: 'tester@example.net',
    name: 'Tester',
    subject: 'From the space',
    text: 'A letter for the tester.',
    ...from ? { from } : {},
  })
  let sent = async () => {
    await operator.fx.work(operator.g)
    return [send.length, mailed.length]
  }
  for (let role of ['viewer', 'editor'] as const) {
    let member = await join(role, `${role}@example.net`)
    await assertRejects(() => write(member, letter(alias)), CallError, 'owner')
    await write(member, letter())
  }
  assertEquals(await sent(), [2, 0])
  for (let letter of send) {
    assertStringIncludes(letter.split('\r\n')[0], `<${primary}>`)
  }
  let refused = await assertRejects(
    () => write(person, letter('pending@workspace.example')),
    CallError,
  )
  assertStringIncludes(refused.message, `${primary}, ${alias}`)
  await write(person, letter(alias))
  assertEquals(await sent(), [3, 0])
  assertStringIncludes(send[2].split('\r\n')[0], `<${alias}>`)
})

test('a Gmail reply is filed and reaches the member whose Operator wrote', async () => {
  await using m = await connected()
  let { alias, send, operator, service, appMail, arrive } = m
  let member = await m.join('viewer', 'viewer@example.net')
  await m.write(member, {
    to: 'tester@example.net',
    name: 'Tester',
    subject: 'Tuesday',
    text: 'Does Tuesday at 3 work?',
  })
  await operator.fx.work(operator.g)
  let id = /Message-ID: <([^>]+)>/.exec(send[0])![1]
  arrive('replied', {
    From: 'Tester <tester@example.net>',
    To: alias,
    Subject: 'Re: Tuesday',
    'Message-ID': '<reply@example.net>',
    'In-Reply-To': `<${id}>`,
    References: `<${id}>`,
  }, 'Tuesday at 3 works.')
  await m.tick()
  await service.drain()
  let letters = await appMail('mail_list', { direction: 'received' })
  assertEquals(letters.length, 1)
  assertEquals((letters[0].doc as { body: string }).body, 'Tuesday at 3 works.')
  let [asked] = await operator.g.read(
    '.channel.name=letter&.intake.item&!notice&*',
  )
  assert(asked?.heard, 'the reply is heard')
  let [kept] = await operator.g.get([(asked.intake as { item: string }).item])
  assertEquals(
    (kept.mail as { from: string }).from.toLowerCase(),
    'tester@example.net',
  )
  assert((asked.created as { by: string }).by != member)
  // The member's conversation alone holds it, and no Update is posted.
  let told = async (person: string) =>
    (await operator.g.read(
      line`.entry.session=${rootOf(m.space.eid, person)}&.notice&*`,
    )).filter((b) =>
      String((b.content as { body?: string })?.body).includes(
        'tester@example.net replied to the letter',
      )
    ).length
  assertEquals([await told(member), await told(m.person)], [1, 0])
  assertEquals(await operator.g.read('.notification'), [])
})

test('the Connections page stops using a Gmail account as the mailbox, and chooses it again', async () => {
  await using m = await connected()
  let { env, space, slug, person, primary, tool } = m
  let [row] = await meta(env).query(mailboxQuery(space.eid), { trusted: true })
  let chosen = (row.gmail_mailbox as { connection: string }).connection
  let press = async (act: string) => {
    let form = new FormData()
    form.set('do', act)
    form.set('connection', chosen)
    return await connecting(
      new Request(`https://yaks.app/manage/${slug}/connections`),
      env,
      space,
      { person, role: 'owner' },
      form,
    )
  }
  let page = async () =>
    (await connectionsOf(env, space, person)).list
      .find((c) => c.eid == chosen)!
  assertEquals((await page()).mailbox?.ready, true)
  await press('unmailbox')
  assertStringIncludes(
    (await tool('space_gmail_mailbox', {})).text!,
    'no Gmail mailbox',
  )
  assertEquals((await page()).mailbox, null)
  assertEquals((await page()).mailable, true)
  assertEquals(
    await press('mailbox'),
    {
      say: `Workspace Mail’s mail now comes and goes as ${primary}.`,
      no: false,
    },
  )
  assertEquals((await page()).mailbox, {
    address: primary,
    ready: true,
    app: 'Office',
  })
  // Chosen by address, the account already connected is the mailbox.
  await tool('space_gmail_mailbox', { address: primary, app: 'office' })
  let [again] = await meta(env).query(mailboxQuery(space.eid), {
    trusted: true,
  })
  assertEquals(
    (again.gmail_mailbox as { connection: string }).connection,
    chosen,
  )
})
