import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { test } from '@yaks/testing'
import { brokerKey } from '@yaks/connections'
import type { D1Like } from '@yaks/d1'
import { fromBase64url, toBase64url } from '@yaks/fp'
import { mailboxId, mailboxQuery } from '@yaks/platform/gmail-mailbox'
import { line } from '@yaks/query'
import { counting } from '../../packages/d1/testing.ts'
import { connecting } from './connections.ts'
import { KERNEL, meta } from './meta.ts'
import { rfc822 } from './probe.ts'
import { directoryOf } from './directory.ts'
import { platform } from './testing.ts'
import { call } from './tools.ts'
import { packageTools } from './package-tools.ts'
import { letters as mailboxTools } from './letters.ts'
import { operatorMemory } from './operator-testing.ts'
import { mailSend } from './operator-channels.ts'
import { operatorContext } from './operator.ts'
import { operatorPost } from './metered.ts'

test('a space connects a Gmail mailbox and sends and receives through its app', async () => {
  let vault = counting()
  let primary = 'mailbox@workspace.example'
  let alias = 'office@workspace.example'
  let scopes = [
    'https://www.googleapis.com/auth/gmail.modify',
    'https://www.googleapis.com/auth/gmail.send',
  ]
  let signIn: Record<string, string> | undefined
  let config: string
  let granted = false
  let settledAs = primary
  let send: string[] = []
  let content: string[] = []
  let ids: string[] = []
  let old = Date.now() - 60_000
  let raw = toBase64url(new TextEncoder().encode(rfc822({
    From: 'Test Sender <tester@example.net>',
    To: alias,
    Subject: 'Mailbox test',
    'Message-ID': '<delivered@example.net>',
  }, 'Hello from the test mailbox.')))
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
        return Response.json({ raw })
      }
      return Response.json({
        internalDate: String(id == 'old' ? old : Date.now()),
        labelIds: [id == 'sent' ? 'SENT' : 'INBOX'],
      })
    }
    throw new Error('Unexpected Gmail request ' + path)
  }
  await using k = platform('gmail mailbox', {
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
  config = `gmail-mailbox-${eid}`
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
  granted = true
  let at = Date.now()
  let tick = async () => {
    await meta(env).apply([{
      entity: { eid: mailboxId(eid) },
      fired: { at: new Date(++at).toISOString() },
    }], KERNEL)
    await k.settled()
  }
  settledAs = 'other@workspace.example'
  await tick()
  let waiting = await tool('space_gmail_mailbox', { space: slug })
  assertStringIncludes(waiting.text, `Connect ${primary}`)
  settledAs = primary
  await tick()
  let status = await tool('space_gmail_mailbox', { space: slug })
  assertStringIncludes(status.text!, 'Receiving mail since')
  assertStringIncludes(status.text!, alias)
  assertEquals(content, [])
  ids = ['old', 'sent', 'arrived', 'arrived']
  await tick()
  let operator = operatorMemory(undefined, {}, {
    operator: operatorPost(env, undefined, () => space.eid),
  })
  let appMail = (name: string, args: Record<string, unknown>) => {
    let ctx = { env, dir, person }
    let tool = [...mailboxTools(ctx), ...packageTools(ctx)]
      .find((entry) => entry.name == name)!
    return tool.run!({
      entity: { eid: crypto.randomUUID() },
      call: { args: { space: slug, app: 'office', ...args } },
    }, operator.g)
  }
  let letters = await appMail('mail_list', {
    app: 'office',
    direction: 'received',
  })
  assertEquals(content, ['arrived'])
  assertEquals(letters.length, 1)
  assertEquals((letters[0].mail as { to: string }).to, alias)
  assertEquals((letters[0].doc as { title: string }).title, 'Mailbox test')
  let posted = await appMail('store_mail_send', {
    app: 'office',
    from: alias,
    to: 'tester@example.net',
    subject: 'Mailbox response',
    body: 'A reply from the test space.',
  })
  assertEquals(
    (posted.find((b) => b.mail)?.mail as { from: string }).from,
    alias,
  )
  await k.settled()
  assertEquals(send.length, 1)
  assertStringIncludes(send[0], `From: ${alias}`)
  assertStringIncludes(send[0], 'To: tester@example.net')

  let ctx = await operatorContext(
    env,
    { person },
    space,
  )
  await mailSend(env, ctx, space, operator).run({
    to: 'owner@example.net',
    name: 'Test Owner',
    subject: 'Operator mailbox test',
    text: 'The Operator sends through the same mailbox.',
  })
  await operator.fx.work(operator.g)
  assertEquals(send.length, 2)
  assertStringIncludes(send[1], `<${primary}>`)
  assertStringIncludes(send[1], 'To: owner@example.net')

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
