// Admin reaches one connection, never a parallel account/session registry.
import { equal, ok, test } from '@yaks/testing'
import { assertRejects, assertThrows } from '@std/assert'
import { compose } from '@yaks/cli/host'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { message } from '@yaks/mail'
import { mailHeaders } from '@yaks/host/senders'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { integrationEid } from '@yaks/connections/identity'
import { ramVault, reveal, secretEid } from '@yaks/secrets'
import { CallError, Interrupted } from '@yaks/tools'
import { ADMIN } from '@yaks/platform/bots'
import { firstsLines, weekly } from '@yaks/visits/firsts'
import { door as trackerDoor } from '../tracker/hosted/door.ts'
import {
  options as trackerOptions,
  platform,
  store as trackerStore,
  vocab as trackerVocab,
} from '../tracker/hosted/core.ts'
import { ended, errorLines, Refused, review, runs } from './tools.ts'
import { adminDoc } from './vocab.ts'
import { effects } from './effects.ts'
import { INBOX, SENDER } from './support-scope.ts'
import type { Files } from './screenshot.ts'
import { errors } from '@yaks/file/io'
import { readable } from '@yaks/tools/readable'
import { structured, worded } from '@yaks/tools'

// Files held in a Map, refusing what a disk would: a missing one read, and a
// new one opened over another.
let inMemory = (held: Record<string, Uint8Array> = {}) => ({
  held,
  files: {
    readFile: (path: string) =>
      held[path]
        ? Promise.resolve(held[path])
        : Promise.reject(new errors.NotFound(path)),
    open: (path: string) => {
      if (held[path]) return Promise.reject(new errors.AlreadyExists(path))
      held[path] = new Uint8Array()
      return Promise.resolve({
        write: (chunk: Uint8Array) => {
          held[path] = new Uint8Array([...held[path], ...chunk])
          return Promise.resolve(chunk.length)
        },
        [Symbol.dispose]: () => {},
      })
    },
  } as unknown as Files,
})

let box = async (
  options: Parameters<typeof runs>[1] = {},
  extra: string[] = [],
) => {
  let host = await compose({
    db: ':memory:',
    person: 'owner',
    plugins: [
      '@yaks/kernel',
      '@yaks/provenance',
      '@yaks/id',
      '@yaks/edge',
      '@yaks/key',
      '@yaks/alias',
      '@yaks/doc',
      '@yaks/persona',
      '@yaks/mail',
      '@yaks/effects',
      '@yaks/secrets',
      '@yaks/connections',
      ...extra,
    ],
  }, ['graph'])
  await host.graph.apply([
    {
      entity: { eid: 'owner' },
      person: {},
      email: { address: 'own@example.com' },
    },
    {
      entity: { eid: integrationEid('yaks.app') },
      integration: { name: 'yaks.app', hosts: ['yaks.app'] },
    },
  ])
  let kept = async (address: string, bearer = address, session?: string) => {
    await host.graph.apply([{
      entity: { eid: secretEid(`connection:${address}`) },
      connection: {
        owner: 'owner',
        integration: 'yaks.app',
        account: address,
      },
      secret: {
        name: `connection:${address}`,
        value: session
          ? JSON.stringify({ access_token: bearer, website_session: session })
          : bearer,
      },
    }])
  }
  let ask = (tool: string, args: Record<string, unknown> = {}) =>
    runs(host, options)[tool](
      { entity: { eid: 'call' }, call: { args } },
      host.graph,
    ) as Promise<Bundle[]>
  return { host, kept, ask }
}

test('the feedback helper can answer only the platform footer’s thread', async () => {
  let { host, kept } = await box({}, [
    '@yaks/project',
    '@yaks/task',
    '@yaks/session',
  ])
  try {
    let g = host.graph
    await kept(ADMIN, 'support-admin')
    await kept('own@example.com', 'owner-auth')
    await g.apply([
      { entity: { eid: 'platform' }, project: {} },
      {
        entity: { eid: 'helper' },
        session: {},
        helping: { project: 'platform' },
      },
      {
        entity: { eid: 'feedback-inbox' },
        email: { address: 'feedback@bot.yak.sh' },
        filed: { project: 'platform' },
      },
      {
        entity: { eid: 'feedback-letter' },
        mail: {
          to: 'feedback@bot.yak.sh',
          from: 'hello@bot.yak.sh',
          target: 'feedback-inbox',
          verified: true,
        },
        doc: {
          body: 'thread #abcdef5678\n\n—\nthread `#123456abcd`\nAnswer here.',
        },
        routine: { project: 'platform' },
        notified: {},
        $actor: { by: 'platform', via: 'helper' },
      },
    ], { trusted: true })
    let ask = (args: Record<string, unknown>) =>
      runs(host).admin_support({
        entity: { eid: 'call' },
        call: { args },
        $actor: { via: 'helper' },
      }, g) as Promise<Bundle[]>
    let calls = 0
    await answering((_url, init) => {
      calls++
      equal(
        new Headers(init?.headers).get('authorization'),
        'Bearer support-admin',
      )
      equal(
        new URLSearchParams(String(init?.body)).get('thread'),
        '#123456abcd',
      )
      return Response.json({ text: 'Answered.', link: 'link' })
    }, async () => {
      for (
        let args of [
          { thread: '#abcdef5678', text: 'Wrong thread.' },
          { thread: '#123456abcd', screenshot: '/outside' },
          { thread: '#123456abcd', fix: 'private-row' },
          {},
        ]
      ) await assertRejects(() => ask(args), CallError)
      equal(calls, 0)
      await ask({
        thread: '123456ABCD',
        text: 'Thanks!',
        as: 'own@example.com',
      })
      equal(calls, 1)
    })
  } finally {
    await host.close()
  }
})
test('gallery helpers read and record only the release assigned by verified mail', async () => {
  let { host, kept } = await box({}, [
    '@yaks/project',
    '@yaks/task',
    '@yaks/session',
  ])
  try {
    let g = host.graph
    await kept(ADMIN, 'gallery-admin')
    let submission = {
      eid: crypto.randomUUID(),
      asked: '2026-12-21T15:00:00.000Z',
      version: 3,
    }
    let footer =
      `Gallery submission: ann/recipes ${submission.eid} ${submission.asked} v3`
    let mail = {
      from: 'hello@bot.yak.sh',
      to: 'hello@bot.yak.sh',
      target: 'inbox',
      verified: true,
    }
    let assigned = {
      routine: { project: 'platform' },
      notified: {},
      $actor: { by: 'inbox', via: 'helper' },
    }
    await g.apply([
      { entity: { eid: 'platform' }, project: {} },
      { entity: { eid: 'other-session' }, session: {} },
      {
        entity: { eid: 'helper' },
        session: {},
        helping: { project: 'platform' },
      },
      {
        entity: { eid: 'inbox' },
        email: { address: mail.to },
        filed: { project: 'platform' },
      },
      { entity: { eid: 'review' }, mail, doc: { body: footer }, ...assigned },
      {
        entity: { eid: 'forged' },
        mail: { ...mail, verified: false },
        doc: { body: footer },
        ...assigned,
      },
      {
        entity: { eid: 'other' },
        mail,
        doc: { body: footer },
        ...assigned,
        $actor: { by: 'inbox', via: 'other-session' },
      },
    ], { trusted: true })
    let run = runs(host)
    let ask = (name: string, args: Record<string, unknown>) =>
      run[name]({
        entity: { eid: 'call' },
        call: { args },
        $actor: { by: 'platform', via: 'helper' },
      }, g) as Promise<Bundle[]>
    let seen: unknown[] = []
    await answering((_url, init) => {
      equal(
        new Headers(init?.headers).get('authorization'),
        'Bearer gallery-admin',
      )
      seen.push(JSON.parse(String(init?.body)).params)
      return Response.json({
        result: { content: [{ type: 'text', text: 'answer' }] },
      })
    }, async () => {
      for (let letter of ['forged', 'other']) {
        await assertRejects(
          () => ask('app_files', { letter, op: 'list' }),
          Error,
          'assigned to this helper',
        )
      }
      await assertRejects(
        () => ask('app_files', { letter: 'review', op: 'write' }),
        Error,
        'only lists or reads',
      )
      let read = await ask('app_files', {
        letter: 'review',
        op: 'read',
        paths: ['index.html'],
        app: 'unrelated/private',
      })
      ok(body(read).includes('Outside source'))
      await ask('gallery_code_review', {
        letter: 'review',
        verdict: 'reject',
        findings: 'What the code does',
        as: 'owner',
        by: 'owner',
      })
      equal(seen, [
        {
          name: 'app_files',
          arguments: {
            space: 'ann',
            app: 'recipes',
            submission,
            op: 'read',
            paths: ['index.html'],
          },
        },
        {
          name: 'gallery_code_review',
          arguments: {
            app: 'ann/recipes',
            submission,
            verdict: 'reject',
            findings: 'What the code does',
            by: 'platform',
            via: 'helper',
          },
        },
      ])
    })
  } finally {
    await host.close()
  }
})

let body = (answer: Bundle[]) =>
  answer.map((b) => (b.content as Comp)?.body).filter(Boolean).join('\n')
let answering = async (
  reply: (url: string, init?: RequestInit) => Response | Promise<Response>,
  run: () => Promise<void>,
) => {
  let was = globalThis.fetch
  globalThis.fetch =
    ((url, init) => Promise.resolve(reply(String(url), init))) as typeof fetch
  try {
    await run()
  } finally {
    globalThis.fetch = was
  }
}

test('speech-setup posts the provider and model, and prints what came back', async () => {
  let { host, kept, ask } = await box()
  try {
    await kept('own@example.com', 'own-bearer')
    await answering((url, init) => {
      equal(new URL(url).pathname, '/api/speech-setup')
      let form = new URLSearchParams(String(init?.body))
      return Response.json({
        model: form.get('model'),
        path: `/v1/${form.get('provider')}`,
        opened: true,
        sent: ['{"type":"session.update"}'],
        said: ['{"type":"error"}'],
        error: 'Unknown parameter',
      })
    }, async () => {
      equal(
        body(
          await ask('admin_speech_setup', { provider: 'openai', model: 'm' }),
        ),
        [
          'openai m at /v1/openai: refused: Unknown parameter',
          'sent      {"type":"session.update"}',
          'answered  {"type":"error"}',
        ].join('\n'),
      )
    })
  } finally {
    await host.close()
  }
})

test('fee uses computed own account by default and --as selects another bearer', async () => {
  let { host, kept, ask } = await box()
  try {
    await kept('probe@bot.yak.sh', 'probe-bearer')
    await kept('own@example.com', 'own-bearer')
    let sent: string[] = []
    await answering((url, init) => {
      let headers = new Headers(init?.headers)
      equal(headers.get('cookie'), null)
      sent.push(headers.get('authorization')!)
      if (init?.method == 'POST') {
        equal(new URL(url).pathname, '/api/space-fee')
        equal(new URL(url).searchParams.get('space'), 'example')
        equal(new URLSearchParams(String(init.body)).get('bps'), '0')
        return Response.json({ space: 'example', bps: 0, rate: '0%' })
      }
      return Response.json({ bps: 250, rate: '2.5%' })
    }, async () => {
      equal(body(await ask('admin_fee')), '250 bps — 2.5% per sale')
      await ask('admin_fee', { as: 'probe' })
      equal(
        body(await ask('admin_fee', { space: 'example', bps: '0' })),
        'example · 0 bps — 0% per sale',
      )
    })
    equal(sent, [
      'Bearer own-bearer',
      'Bearer probe-bearer',
      'Bearer own-bearer',
    ])
  } finally {
    await host.close()
  }
})

test("calls reads how every Operator's calls are answered, and sets the model, its backend and its speaker", async () => {
  let { host, kept, ask } = await box()
  try {
    await kept('own@example.com', 'own-bearer')
    let posted: (string | null)[][] = []
    await answering((url, init) => {
      equal(new URL(url).pathname, '/api/operator-calls')
      if (init?.method != 'POST') {
        return Response.json({ voice_model: null, voice_backend: null })
      }
      let form = new URLSearchParams(String(init.body))
      posted.push([
        form.get('voice_model'),
        form.get('voice_backend'),
        form.get('voice_speaker'),
      ])
      return Response.json({
        voice_model: form.get('voice_model'),
        voice_backend: form.get('voice_backend') ?? 'operator',
        voice_speaker: form.get('voice_speaker'),
      })
    }, async () => {
      equal(
        body(await ask('admin_calls')),
        'the quickest on yaks.app · hard requests to operator · spoken by the quickest',
      )
      equal(
        body(await ask('admin_calls', { model: 'gpt-live-1.1' })),
        'gpt-live-1.1 · hard requests to operator · spoken by the quickest',
      )
      await ask('admin_calls', { model: 'gpt-live-1', backend: 'gpt-6-luna' })
      equal(
        body(
          await ask('admin_calls', {
            model: 'claude-haiku-5-5',
            speaker: 'eleven_flash_v2_5',
          }),
        ),
        'claude-haiku-5-5 · hard requests to operator · spoken by eleven_flash_v2_5',
      )
    })
    equal(posted, [
      ['gpt-live-1.1', null, null],
      ['gpt-live-1', 'gpt-6-luna', null],
      ['claude-haiku-5-5', null, 'eleven_flash_v2_5'],
    ])
  } finally {
    await host.close()
  }
})

test("funnel reads the platform's counts from a time or a duration back", async () => {
  let { host, kept, ask } = await box()
  try {
    await kept('own@example.com', 'own-bearer')
    let asked: string[] = []
    // The directory as the platform's store answers each read: one outside
    // person's first app on Nov 3, and the owner of `yak`, who is not one.
    // Before it, the Operator of a space both own made an app at the owner
    // of `yak`'s asking, which is not ann's; its session is in that space's
    // Operator store.
    let ann = '2026-11-03T17:08:08.624Z'
    let directory: Record<string, unknown[]> = {
      '.space.slug=yak': [{ entity: { eid: 'yak' } }],
      '.person': [
        {
          entity: { eid: 'ann' },
          email: { address: 'ann@example.com' },
          arrived: { door: 'login', page: 'church' },
        },
        { entity: { eid: 'jeff' }, email: { address: 'jeff@example.com' } },
      ],
      '.member': ['yak', 'both'].flatMap((space) =>
        ['jeff', ...space == 'both' ? ['ann'] : []].map((person) => ({
          entity: { eid: `${space}-${person}` },
          member: { space, person, role: 'owner' },
        }))
      ),
      '.app': [
        { entity: { eid: 'a' }, created: { by: 'ann', at: ann } },
        { entity: { eid: 'j' }, created: { by: 'jeff', at: ann } },
        {
          entity: { eid: 'o' },
          created: { by: 'both', at: '2026-11-02T00:00Z', via: 'S-1' },
        },
      ],
      '.acts_for': [],
      '.space': [{ entity: { eid: 'both' }, space: { slug: 'both' } }],
    }
    await answering((url, init) => {
      if (url.includes('/api/operator-graph?space=both')) {
        equal(
          JSON.parse(String(init?.body)).q,
          '.entity.eid=S-1&.fields=owner.person',
        )
        return Response.json([{
          entity: { eid: 'S-1' },
          owner: { person: 'jeff' },
        }])
      }
      if (url.endsWith('/mcp')) {
        let q = JSON.parse(String(init?.body)).params.arguments.q as string
        let result = directory[q.split('&')[0]]
        return Response.json({ result: { structuredContent: { result } } })
      }
      let since = new URL(url).searchParams.get('since')!
      asked.push(since)
      return Response.json({
        since,
        steps: [
          { name: 'home', say: 'Home page visits', n: 40 },
          {
            name: 'signup',
            say: 'First sign-ins',
            n: 2,
            share: 0.5,
            of: 'signed_in',
          },
        ],
        apart: [{ client: 'test', step: 'signup', n: 2 }],
        from: [],
        buttons: [],
        campaigns: [{
          name: 'meta//pilot',
          home: 9,
          click: 4,
          signup: 2,
          checkout: 0,
        }],
        variants: [],
      })
    }, async () => {
      equal(
        body(await ask('admin_funnel', { since: '2026-11-01T00:00Z' })),
        [
          ...firstsLines(
            weekly(
              new Map([['ann', ann]]),
              '2026-11-01T00:00Z',
              new Date().toISOString(),
              () => 'login, had opened home page variant church',
            ),
          ),
          'People since 2026-11-01T00:00:00.000Z:',
          '  Home page visits: 40',
          '  First sign-ins: 2 (50% of signed_in)',
          'By campaign:',
          '  meta//pilot: 0 visits (9 requests naming a browser) · 4 clicks · 0 builds begun · 2 sign-ups · 0 checkouts',
          'Not strangers, counted apart:',
          '  test signup: 2',
        ].join('\n'),
      )
      await ask('admin_funnel', { since: '1d' })
      await assertRejects(
        () => ask('admin_funnel', { since: 'nope' }),
        CallError,
      )
    })
    equal(asked[0], '2026-11-01T00:00:00.000Z')
    equal(Math.round((Date.now() - Date.parse(asked[1])) / 3_600_000), 24)
    equal(asked.length, 2)
  } finally {
    await host.close()
  }
})

test('support lists threads with their outcome and fixes, narrowed on request, and answers one, its fix named by this graph', async () => {
  let { host, kept, ask } = await box()
  try {
    await kept('own@example.com', 'own-bearer')
    await kept(ADMIN, 'admin-bearer')
    let [fix] = await host.graph.apply([{
      entity: { eid: '$fix' },
      doc: { title: 'Wrap the board' },
      alias: { name: 'fix:wrap' },
    }, {
      entity: { eid: 'abc123' },
      commit: { message: 'T-1 Wrap the board\n\nWhy.' },
    }])
    let asked: (string | null)[] = []
    let accounts: (string | null)[] = []
    let thread = {
      eid: 't1',
      title: 'It scrolls',
      link: 'L',
      text: 'T',
      appAddress: 'home/board',
    }
    let done = {
      ...thread,
      eid: 't0',
      appAddress: undefined,
      completed: { at: 'A', by: null },
      messages: [{ fixes: [{ eid: 'f', title: 'Wrap the board' }] }],
    }
    await answering((url, init) => {
      let search = new URL(url).search
      asked.push(init?.body ? String(init.body) : search)
      accounts.push(new Headers(init?.headers).get('authorization'))
      return Response.json(
        search.includes('thread=') || init?.body
          ? thread
          : { threads: search ? [thread] : [thread, done] },
      )
    }, async () => {
      equal(
        body(await ask('admin_support')),
        't1  It scrolls  ·  app home/board  ·  open\n' +
          't0  It scrolls  ·  completed A  ·  fix Wrap the board',
      )
      equal(
        body(
          await ask('admin_support', {
            open: true,
            words: 'kit',
            person: 'jeff@yak.sh',
          }),
        ),
        't1  It scrolls  ·  app home/board  ·  open',
      )
      equal(body(await ask('admin_support', { thread: 't1' })), 'T\nL')
      await ask('admin_support', {
        thread: 't1',
        text: 'Wrapped.',
        fix: 'fix:wrap',
        complete: true,
      })
      await ask('admin_support', {
        thread: 't1',
        fix: 'abc123',
        as: 'own@example.com',
      })
      await assertRejects(
        () => ask('admin_support', { text: 'To whom?' }),
        CallError,
      )
    })
    equal(asked, [
      '',
      '?open=true&words=kit&person=jeff%40yak.sh',
      '?thread=t1',
      `thread=t1&text=Wrapped.&fix=${fix.entity.eid}&fix_title=Wrap+the+board&complete=true`,
      'thread=t1&fix=abc123&fix_message=T-1+Wrap+the+board%0A%0AWhy.',
    ])
    equal(accounts, [
      'Bearer own-bearer',
      'Bearer own-bearer',
      'Bearer own-bearer',
      'Bearer admin-bearer',
      'Bearer own-bearer',
    ])
  } finally {
    await host.close()
  }
})

test('support reads the page trail and fetches the private screenshot only on request', async () => {
  let { held, files } = inMemory()
  let { host, kept, ask } = await box({ files })
  let cwd = '/work'
  let bytes = new Uint8Array([255, 216, 255, 217])
  try {
    await kept('own@example.com', 'own-bearer')
    await answering((url, init) => {
      equal(
        new Headers(init?.headers).get('authorization'),
        'Bearer own-bearer',
      )
      let q = new URL(url).search
      if (q == '?thread=t1&screenshot=1') {
        return new Response(bytes, {
          headers: { 'content-type': 'image/jpeg' },
        })
      }
      equal(q, '?thread=t1')
      return Response.json({
        eid: 't1',
        text: 'Missing chart.',
        page: {
          trail: ['Opened chart', 'Clicked draw'],
          screenshot: '/private.jpg',
        },
        link: 'L',
      })
    }, async () => {
      let read = body(await ask('admin_support', { thread: 't1' }))
      ok(read.includes('Opened chart\nClicked draw'))
      ok(read.includes('--screenshot'))
      let args = { thread: 't1', cwd, screenshot: 'feedback.jpg' }
      let to = body(await ask('admin_support', args))
      equal(to, `${cwd}/feedback.jpg`)
      equal(held[to], bytes)
      await assertRejects(
        () => ask('admin_support', args),
        CallError,
        'already exists',
      )
    })
  } finally {
    await host.close()
  }
})

test("each support conversation is copied to the owner as its own thread, the request first and each message under who wrote it, once, and never the owner's own or a test account's", async () => {
  let copy = { copy: ['jeff@example.com'], copyFrom: 'support@box.test' }
  let thread = (
    eid: string,
    email: string,
    words: string,
    said: [from: 'person' | 'platform', words: string][],
    more: { completed?: boolean; test?: boolean } = {},
  ) => ({
    eid,
    title: words.split('\n')[0],
    words,
    link: `https://y.test/${eid}`,
    text: 'T',
    person: `p-${email}`,
    who: { name: 'Ann Lee', email, test: more.test },
    completed: more.completed ? { at: 'now', by: 'shep' } : null,
    messages: said.map(([from, words], i) => ({
      eid: `${eid}m${i}`,
      words,
      from,
      fixes: [],
    })),
  })
  let copies = async (
    options: typeof copy | Record<string, never>,
    answers: [ReturnType<typeof thread>, Record<string, unknown>][],
  ) => {
    let { host, kept, ask } = await box(options)
    try {
      await kept(ADMIN, 'admin-bearer')
      for (let [t, args] of answers) {
        await answering(() => Response.json(t), async () => {
          let rows = await ask('admin_support', { thread: t.eid, ...args })
          await host.graph.apply(rows.filter((r) => r.mail || r.email))
        })
      }
      let letters = await host.graph.read('.mail ?doc ?deliver')
      let [jeff] = await host.graph.read('.email.address=jeff@example.com')
      let said = (l: Bundle) =>
        message(l, 'jeff@example.com').text.replace(
          /\n\nOpen the conversation[^\n]*/,
          '',
        )
      // Each thread from its first letter, each letter answering the one
      // before it.
      return letters.filter((l) => !(l.mail as Comp).reply_to).map((first) => {
        let thread = [first]
        for (
          let l;
          (l = letters.find((l) =>
            (l.mail as Comp).reply_to == thread.at(-1)!.entity.eid
          ));
        ) thread.push(l)
        for (let l of thread) {
          ok((l.deliver as Comp).to == jeff.entity.eid)
          equal((l.mail as Comp).from, 'support@box.test')
          equal((l.doc as Comp).title, (first.doc as Comp).title)
          ok(said(l).includes('This conversation is'))
          let previous = thread[thread.indexOf(l) - 1]
          if (previous) {
            let outgoing = message(l, 'jeff@example.com', 'prior@example.com')
            equal(mailHeaders(outgoing)?.['In-Reply-To'], '<prior@example.com>')
            let [newWords, quote] = outgoing.html.split(
              '<div class="gmail_quote">',
            )
            ok(newWords.includes('Open the conversation'))
            ok(quote?.includes('<blockquote type="cite"'))
            ok(quote?.includes('Fixed.'))
            ok(!outgoing.html.includes(t1))
          }
        }
        return [
          (first.doc as Comp).title,
          ...thread.map(said),
        ]
      }).sort()
    } finally {
      await host.close()
    }
  }
  let ann = 'ann@example.com', long = 'word '.repeat(80)
  let t1 = 'The board scrolls sideways. On my phone.'
  let asked = `Ann Lee wrote:\n\n${t1}`
  equal(
    await copies(copy, [
      [thread('t1', ann, t1, [['platform', 'Fixed.']]), { text: 'Fixed.' }],
      [thread('t1', ann, t1, [['platform', 'Fixed.']]), { text: 'Fixed.' }],
      [
        thread('t1', ann, t1, [['platform', 'Fixed.'], ['person', 'Still.'], [
          'platform',
          long,
        ]], { completed: true }),
        { text: long, complete: true },
      ],
      // Completed without a word, then completed again: one letter.
      [
        thread('t2', ann, `Mailbox\n${long}`, [], { completed: true }),
        { complete: true },
      ],
      [
        thread('t2', ann, `Mailbox\n${long}`, [], { completed: true }),
        { complete: true },
      ],
      [thread('t3', 'Jeff@example.com', 'Mine.', [['platform', 'Ok.']]), {
        text: 'Ok.',
      }],
      [
        thread('t4', 'probe@bot.yak.sh', 'Test.', [['platform', 'Ok.']], {
          test: true,
        }),
        { text: 'Ok.' },
      ],
    ]),
    [
      [
        'Ann Lee: Mailbox',
        `Ann Lee wrote:\n\nMailbox\n${long.trim()}\n\n—\n\n` +
        'This conversation is closed.',
      ],
      [
        'Ann Lee: The board scrolls sideways.',
        `${asked}\n\nyaks.app wrote:\n\nFixed.\n\n—\n\n` +
        'This conversation is still open.',
        `Ann Lee wrote:\n\nStill.\n\nyaks.app wrote:\n\n${long.trim()}\n\n—\n\n` +
        'This conversation is closed.\n\nyaks.app wrote:\n\n> Fixed.',
      ],
    ],
  )
  equal(
    await copies({}, [[thread('t1', ann, t1, [['platform', 'Fixed.']]), {
      text: 'Fixed.',
    }]]),
    [],
  )
})

test("a person's words reach the owner as their feedback letter arrives", async () => {
  let { host, kept } = await box({})
  try {
    await kept(ADMIN, 'admin-bearer')
    let thread = crypto.randomUUID()
    let copy = { copy: ['jeff@example.com'], copyFrom: 'support@box.test' }
    let letter = async (verified: boolean) => {
      let eid = crypto.randomUUID()
      await host.graph.apply([{
        entity: { eid },
        mail: { from: SENDER, to: INBOX, verified },
        doc: { body: `It scrolls.\n\n—\nthread \`${thread}\`` },
      }])
      let written: Bundle[] = []
      await answering(() =>
        Response.json({
          eid: thread,
          title: 'The board scrolls sideways',
          words: 'It scrolls.',
          link: 'https://y.test/t',
          person: 'p',
          who: { name: 'Ann Lee', email: 'ann@example.com' },
          completed: null,
        }), () =>
        Promise.resolve(
          effects(host, copy).support_notice(
            { entity: { eid } } as never,
            host.graph as never,
            ((rows: Bundle[]) => written.push(...rows)) as never,
          ),
        ).then(() => {}))
      return written.filter((r) => r.mail).map((r) => (r.doc as Comp).body)
    }
    equal(await letter(false), [])
    equal(await letter(true), [
      '**Ann Lee wrote:**\n\nIt scrolls.\n\n—\n\nNot answered yet.\n\n' +
      '[Open the conversation](https://y.test/t)',
    ])
  } finally {
    await host.close()
  }
})

// What the hosted tools are asked, for each gallery decision the CLI takes.
let forwarded = async (args: Record<string, string>) => {
  let sent: unknown
  await answering((url, init) => {
    equal(url, 'https://yaks.app/mcp')
    equal(
      new Headers(init?.headers).get('authorization'),
      'Bearer admin-bearer',
    )
    sent = JSON.parse(String(init?.body)).params
    return Response.json({
      result: { content: [{ type: 'text', text: 'listed' }] },
    })
  }, async () => {
    equal(
      await review('admin-bearer', {
        entity: { eid: 'call' },
        call: { args },
        created: { by: 'operator-project', via: 'operator-session' },
      }),
      'listed',
    )
  })
  return sent
}

test('a gallery decision goes to the hosted tool as the caller, or whoever it names', async () => {
  let app = 'jeff/housebook'
  equal(await forwarded({ app, decision: 'approve', reason: 'Works' }), {
    name: 'gallery_review',
    arguments: {
      app,
      decision: 'approve',
      by: 'operator-project',
      via: 'operator-session',
      reason: 'Works',
    },
  })
  equal(await forwarded({ app, decision: 'list', by: 'jeff@yak.sh' }), {
    name: 'app_set',
    arguments: {
      space: 'jeff',
      app: 'housebook',
      gallery: true,
      review: false,
      by: 'jeff@yak.sh',
      via: 'operator-session',
    },
  })
  let code = { verdict: 'approve', findings: 'Calls nothing out' }
  equal(
    await forwarded({ app: 'ann/recipes', decision: 'code-review', ...code }),
    {
      name: 'gallery_code_review',
      arguments: {
        app: 'ann/recipes',
        ...code,
        by: 'operator-project',
        via: 'operator-session',
      },
    },
  )
})

test("an Operator store's count is answered as it came", async () => {
  let { host, kept, ask } = await box()
  try {
    await kept(ADMIN)
    let count = { count: 255 }
    await answering(
      () => Response.json(count),
      async () => {
        let answer = await ask('admin_query', {
          where: 'jeff',
          operator: true,
          filters: ['.entry&.count'],
        })
        ok(worded(readable(host.vocab)(answer)).includes('255'))
      },
    )
  } finally {
    await host.close()
  }
})

test("a store's rows are answered as data, their eids whole wherever the answer is read", async () => {
  let { host, kept, ask } = await box()
  try {
    await kept(ADMIN)
    let eid = '97d31ac6-ffce-46ef-b88f-f31868df02a6'
    let rows = [{ entity: { eid }, counted: { report: eid } }]
    await answering(
      () => Response.json({ result: { structuredContent: { result: rows } } }),
      async () => {
        for (let tool of ['admin_query', 'admin_apply']) {
          let answer = await ask(tool, {
            where: 'jeff/recipes',
            filters: ['.counted'],
            bundles: rows,
          })
          let read = readable(host.vocab)(answer)
          let declared = adminDoc.$defs![tool] as { outputSchema?: Comp }
          equal(structured(declared, read), { result: rows })
          ok(worded(read).includes(eid))
        }
        // A space alone is its Operator store's address, with --operator.
        await assertRejects(
          () => ask('admin_apply', { where: 'jeff', bundles: rows }),
          CallError,
          'yak admin apply jeff … --operator',
        )
      },
    )
  } finally {
    await host.close()
  }
})

test('store calls use checks for a test copy and honor an explicit account', async () => {
  let { host, kept, ask } = await box()
  try {
    await kept('own@example.com', 'own-bearer')
    await kept(ADMIN, 'admin-bearer')
    await kept('checks@bot.yak.sh', 'checks-bearer')
    let seen: string[] = []
    await answering(
      (_url, init) => {
        seen.push(new Headers(init?.headers).get('authorization') ?? '')
        return Response.json({ result: { structuredContent: { result: [] } } })
      },
      async () => {
        await ask('admin_query', {
          where: 'checks/recipes',
          filters: ['.doc'],
        })
        await ask('admin_apply', { where: 'checks/recipes', bundles: [] })
        await ask('admin_apply', { where: 'grove/recipes', bundles: [] })
        await ask('admin_apply', {
          where: 'grove/recipes',
          bundles: [],
          as: 'own@example.com',
        })
      },
    )
    equal(seen, [
      'Bearer checks-bearer',
      'Bearer checks-bearer',
      'Bearer admin-bearer',
      'Bearer own-bearer',
    ])
  } finally {
    await host.close()
  }
})

test('the Git store is read through the platform’s own door', async () => {
  let { host, kept, ask } = await box()
  try {
    await kept(ADMIN, 'admin-bearer')
    let seen: string[] = []
    await answering(
      (url, init) => {
        seen.push(String(url), String(init?.body))
        return Response.json([])
      },
      async () => {
        await ask('admin_query', {
          where: 'yak/git',
          filters: ['.unreached', '.gitobj'],
          as: ADMIN,
        })
      },
    )
    equal(seen.length, 2)
    ok(seen[0].endsWith('/api/operator-graph?store=yak%2Fgit'))
    equal(JSON.parse(seen[1]), { q: '.unreached&.gitobj' })
  } finally {
    await host.close()
  }
})

test('an admin query returns mixed batch answers intact', async () => {
  let { host, kept, ask } = await box()
  try {
    await kept(ADMIN)
    let rows = [[{ entity: { eid: '97d31ac6-ffce-46ef-b88f-f31868df02a6' } }], {
      count: 1,
    }]
    await answering(() => Response.json(rows), async () => {
      let answer = await ask('admin_query', {
        where: 'yak/git',
        filters: ['.unreached; .unreached .count'],
        as: ADMIN,
      })
      equal(
        structured(
          adminDoc.$defs!.admin_query as Comp,
          readable(host.vocab)(answer),
        ),
        {
          result: rows,
        },
      )
    })
  } finally {
    await host.close()
  }
})

test("an app's vocabulary is read from its store's vocab door, never probed for", async () => {
  let { host, kept, ask } = await box()
  try {
    await kept('own@example.com', 'own-bearer')
    let doc = {
      $defs: {
        recipe: { component: true, properties: { serves: {}, title: {} } },
        made: { component: true },
      },
    }
    let urls: string[] = []
    await answering(
      (url) => (urls.push(String(url)), Response.json({ docs: [doc] })),
      async () => {
        let read = readable(host.vocab)(
          await ask('admin_schema', { where: 'jeff/recipes' }),
        )
        equal(structured(adminDoc.$defs!.admin_schema as Comp, read), {
          result: { recipe: ['serves', 'title'], made: [] },
        })
        await assertRejects(
          () => ask('admin_schema', { where: 'jeff' }),
          CallError,
          'name an app as space/app',
        )
      },
    )
    equal(urls, ['https://jeff.yaks.app/recipes/api/vocab'])
  } finally {
    await host.close()
  }
})

test("an app's face matches are read from the door its tagger reads", async () => {
  let { host, kept, ask } = await box()
  try {
    await kept('own@example.com', 'own-bearer')
    let urls: string[] = []
    await answering(
      (url) => (urls.push(String(url)), Response.json({ enabled: true })),
      async () => {
        await ask('admin_faces', { where: 'jeff/family' })
        await ask('admin_faces', { where: 'jeff/family', limit: 4096 })
        await ask('admin_faces', {
          where: 'jeff/family',
          face: 'f1',
          untagged: true,
        })
        await assertRejects(
          () => ask('admin_faces', { where: 'jeff' }),
          CallError,
          'name an app as space/app',
        )
      },
    )
    equal(urls, [
      'https://jeff.yaks.app/family/api/face/matches',
      'https://jeff.yaks.app/family/api/face/matches?limit=4096',
      'https://jeff.yaks.app/family/api/face/matches?face=f1&untagged=1',
    ])
  } finally {
    await host.close()
  }
})

test("what an app borrows is read from the platform's uses door", async () => {
  let { host, kept, ask } = await box()
  try {
    await kept('own@example.com', 'own-bearer')
    let said = {
      app: 'jeff/board',
      access: 'public',
      worker: false,
      grantees: 0,
      uses: { recipe: 'recipes' },
      homes: { recipes: 'private' },
    }
    let urls: string[] = []
    await answering(
      (url) => (urls.push(String(url)), Response.json(said)),
      async () => {
        let read = readable(host.vocab)(
          await ask('admin_uses', { where: 'jeff/board' }),
        )
        equal(structured(adminDoc.$defs!.admin_uses as Comp, read), said)
        await assertRejects(
          () => ask('admin_uses', { where: 'jeff' }),
          CallError,
          'name an app as space/app',
        )
      },
    )
    equal(urls, ['https://yaks.app/api/uses?app=jeff%2Fboard'])
  } finally {
    await host.close()
  }
})

test('an unknown --as account is a refusal, not an exception', async () => {
  let { host, ask } = await box()
  try {
    await assertRejects(
      () => ask('admin_fee', { as: ADMIN }),
      CallError,
      `no yaks.app account is named ${ADMIN}`,
    )
  } finally {
    await host.close()
  }
})

test('upload without --as is recorded as the platform admin and sends bearer bytes', async () => {
  let path = '/work/theme.mp3'
  let bytes = new Uint8Array([0x49, 0x44, 0x33, 0, 1])
  let { files } = inMemory({ [path]: bytes })
  let { host, kept, ask } = await box({ files })
  try {
    await kept('probe@bot.yak.sh', 'probe-bearer')
    await kept(ADMIN, 'admin-bearer')
    await answering((url, init) => {
      equal(url, 'https://probe.yaks.app/vale/api/blob')
      equal(
        new Headers(init?.headers).get('authorization'),
        'Bearer admin-bearer',
      )
      equal(new Headers(init?.headers).get('cookie'), null)
      equal(init?.body, bytes)
      return Response.json({
        eid: 'b1',
        url: '/vale/api/blob/b1/sha',
        bytes: 5,
        mime: 'audio/mpeg',
      })
    }, async () => {
      equal(
        body(
          await ask('admin_upload', {
            where: 'probe/vale',
            path,
            mime: 'audio/mpeg',
          }),
        ),
        '/vale/api/blob/b1/sha — eid b1, 5 bytes, audio/mpeg',
      )
    })
  } finally {
    await host.close()
  }
})

test('delete and accept explain browser OAuth has no website session before making a request', async () => {
  let { host, kept, ask } = await box()
  try {
    await kept('own@example.com', 'browser-bearer')
    await answering(() => {
      throw new Error('must not fetch')
    }, async () => {
      for (let name of ['admin_delete', 'admin_accept']) {
        await assertRejects(
          () => ask(name, { space: 'example', letter: 'missing', as: 'own' }),
          Refused,
          'no website session',
        )
      }
    })
  } finally {
    await host.close()
  }
})

test('delete walks website pages and keeps a renewed cookie only inside the OAuth record', async () => {
  let { host, kept, ask } = await box()
  try {
    await kept('probe@bot.yak.sh', 'oauth-bearer', 'old-website')
    let hits = 0
    await answering((_url, init) => {
      equal(
        new Headers(init?.headers).get('cookie'),
        'yak_session=old-website; __Host-yak_session=old-website',
      )
      equal(new Headers(init?.headers).get('authorization'), null)
      hits++
      return new Response('<h1>Deleted</h1><p>Done</p>', {
        headers: { 'set-cookie': 'yak_session=fresh-website; Path=/' },
      })
    }, async () => {
      await ask('admin_delete', { space: 'probe' })
    })
    equal(hits, 2)
    let record = JSON.parse(
      (await reveal(host.vault, 'connection:probe@bot.yak.sh'))!,
    )
    equal(record.website_session, 'fresh-website')
    equal(record.access_token, 'oauth-bearer')
    ok(
      !JSON.stringify(await host.graph.read('.connection&*')).includes(
        'fresh-website',
      ),
    )
  } finally {
    await host.close()
  }
})

test('infrastructure rejects a throwaway but accepts the admin and own account with optional --as', async () => {
  let { host, kept, ask } = await box()
  try {
    await kept('probe@bot.yak.sh')
    await assertRejects(
      () => ask('admin_revert', { sha: 'HEAD' }),
      Refused,
      'Infrastructure requires',
    )
    await kept(ADMIN)
    await assertRejects(
      () => ask('admin_revert', { as: 'admin', sha: 'HEAD' }),
      CallError,
      '<sha>',
    )
    await assertRejects(
      () => ask('admin_tail', { as: 'admin' }),
      Error,
      'CLOUDFLARE_ADMIN_TOKEN is not in this box’s vault',
    )
    await kept('own@example.com')
    await assertRejects(
      () => ask('admin_revert', { sha: 'HEAD' }),
      CallError,
      '<sha>',
    )
  } finally {
    await host.close()
  }
})

let empty = loadVocab([])
let unread = graph({ vocab: empty, storage: ram(empty) })
let fee = runs({
  graph: unread,
  vault: ramVault(),
  stopping: AbortSignal.abort(),
  get config(): never {
    throw new Error('invalid fee read accounts')
  },
}).admin_fee

for (let bps of ['2.5', '-5', 'lots']) {
  test(`invalid basis points ${bps} are rejected before reading accounts`, async () => {
    await assertRejects(
      async () => {
        await fee({ entity: { eid: 'call' }, call: { args: { bps } } }, unread)
      },
      CallError,
      'basis points',
    )
  })
}

// The platform tracker's signed door, holding one unresolved bug.
let tracked = trackerStore(ram(trackerVocab, trackerOptions), {
  sink: () => {},
})
let bug = '00000000-0000-4000-8000-000000000001'
await tracked.graph.apply([{
  entity: { eid: bug },
  doc: { title: 'Error: still broken' },
  bug: {
    fault: 'f',
    hits: 3,
    first: '2026-10-28T00:00:00Z',
    last: new Date().toISOString(),
  },
}], { trusted: true })
let trackerAt = trackerDoor(tracked, platform, 'test-only')

// yaks.app's account door answers `status` (with `code` on a refusal); the
// box keeps a connection to the erased account, and one to another.
let erasing = async (
  args: Record<string, unknown>,
  status: number,
  code = '',
  reply: Record<string, unknown> = {},
) => {
  let { host, kept, ask } = await box()
  try {
    await kept(ADMIN)
    await kept('gone@bot.yak.sh')
    await kept('other@bot.yak.sh')
    let said = ''
    let thrown = ''
    await answering(
      (url, init) =>
        status == 200
          ? Response.json({
            address: new URL(url).searchParams.get('address'),
            erased: init?.method == 'DELETE',
            spaces: ['gone-space'],
            seats: [],
            ...reply,
          })
          : Response.json({ error: { code, message: code } }, { status }),
      async () => {
        try {
          said = body(
            await ask('admin_erase', {
              address: 'gone@bot.yak.sh',
              as: ADMIN,
              ...args,
            }),
          )
        } catch (error) {
          thrown = (error as CallError).code
        }
      },
    )
    let left = (await host.graph.read('.connection.owner=owner'))
      .map((b) => (b.connection as Comp).account).sort()
    return { said, thrown, left }
  } finally {
    await host.close()
  }
}

test('erasing a test account ends the box connections to it, also once it is gone', async () => {
  let others = [ADMIN, 'other@bot.yak.sh'].sort()
  let all = [ADMIN, 'gone@bot.yak.sh', 'other@bot.yak.sh'].sort()
  let erased = await erasing({}, 200)
  equal(erased.left, others)
  ok(erased.said.includes('gone@bot.yak.sh: erased'))
  ok(erased.said.includes('connections on this box  1 ended'))
  let gone = await erasing({}, 404, 'no_account')
  equal(gone.left, others)
  ok(gone.said.includes('gone@bot.yak.sh: already gone'))
  let checked = await erasing({ check: true }, 200)
  equal(checked.left, all)
  ok(checked.said.includes('connections on this box  1 would end'))
  let refused = await erasing({}, 403, 'access')
  equal([refused.thrown, refused.left], ['access', all])
})

test('account trash and restoration keep the existing local credential', async () => {
  let all = [ADMIN, 'gone@bot.yak.sh', 'other@bot.yak.sh'].sort()
  let trashed = await erasing({}, 200, '', { erased: false, trashed: true })
  equal(trashed.left, all)
  ok(trashed.said.includes('in the trash'))
  ok(trashed.said.includes('1 retained'))
  let restored = await erasing({ restore: true }, 200, '', {
    erased: false,
    restored: true,
  })
  equal(restored.left, all)
  ok(restored.said.includes(': restored'))
})

test('admin_errors answers its caller with every unresolved bug', async () => {
  let { host, kept } = await box()
  try {
    await kept('own@example.com')
    let remote = { url: 'https://tracker.test', secret: 'test-only' }
    let config = {
      ...host.config,
      plugins: [
        ...host.config.plugins ?? [],
        { use: '@yaks/tracker', with: { remote } },
      ],
    }
    let { admin_errors } = runs({
      ...host,
      config,
      fetch: (input, init) =>
        new URL(String(input)).pathname == '/scopes'
          ? Promise.resolve(Response.json({ scopes: [] }))
          : trackerAt(new Request(input, init)),
    })
    let answer = await admin_errors(
      { entity: { eid: 'call' }, call: { args: {} } },
      host.graph,
    ) as Bundle[]
    let said = body(answer)
    ok(said.startsWith('Tracker: 1 unresolved bugs'))
    ok(
      said.includes(
        `${bug}  platform  no person recorded  -  Error: still broken`,
      ),
    )
    ok(!said.includes('Not read'))
  } finally {
    await host.close()
  }
})

test('an interrupted platform operation is cut off, not refused', () => {
  equal(assertThrows(() => ended('errors', 130), Interrupted).code, 'signal')
  assertThrows(() => ended('errors', 1), Error, 'ended with status 1')
  equal(ended('errors', 0), [])
})

test('an upload of a missing local file is refused before sending', async () => {
  let { host, kept, ask } = await box({ files: inMemory().files })
  let path = '/work/missing.png'
  try {
    await kept(ADMIN, 'admin-bearer')
    await answering(() => {
      throw new Error('A missing file must not be uploaded')
    }, async () => {
      await assertRejects(
        () => ask('admin_upload', { where: 'probe/prints', path }),
        CallError,
        `No local file at ${path}`,
      )
    })
  } finally {
    await host.close()
  }
})

test('private upload binds its customer and never falls through to a public blob', async () => {
  let path = '/work/font.ttf'
  let bytes = new Uint8Array([0, 1, 0, 0])
  let { files } = inMemory({ [path]: bytes })
  let { host, kept, ask } = await box({ files })
  try {
    await kept(ADMIN, 'admin-bearer')
    await answering((url, init) => {
      equal(
        url,
        'https://probe.yaks.app/prints/api/pay/artifacts?buyer=customer',
      )
      equal(
        new Headers(init?.headers).get('authorization'),
        'Bearer admin-bearer',
      )
      equal(init?.body, bytes)
      return Response.json({
        url: '/prints/api/pay/artifacts/hash',
        mime: 'font/ttf',
        bytes: 4,
      })
    }, async () => {
      equal(
        body(
          await ask('admin_upload', {
            where: 'probe/prints',
            path,
            private: true,
            buyer: 'customer',
            mime: 'font/ttf',
          }),
        ),
        '/prints/api/pay/artifacts/hash — 4 bytes, font/ttf',
      )
    })
    await answering(() => {
      throw new Error('Missing customer must make no request')
    }, async () => {
      await assertRejects(
        () =>
          ask('admin_upload', { where: 'probe/prints', path, private: true }),
        CallError,
        'needs its buyer or browser instrument',
      )
      await assertRejects(
        () =>
          ask('admin_upload', {
            where: 'probe/prints',
            path,
            buyer: 'customer',
          }),
        CallError,
        'Use --private',
      )
    })
  } finally {
    await host.close()
  }
})

test('tunnel answers keep trash recovery and its owner confirmation request visible', async () => {
  let { host, kept, ask } = await box()
  try {
    await kept('own@example.com', 'own-bearer')
    let at = '2026-11-18T23:00:00Z'
    await answering((_url, init) => {
      let act = new URLSearchParams(init?.body as string).get('do')
      return Response.json({
        space: 'ada',
        tunnel: null,
        trashed: at,
        ...act == 'purge'
          ? { message: 'Check your email to confirm permanent removal.' }
          : {},
      })
    }, async () => {
      equal(
        body(await ask('admin_tunnel', { space: 'ada', act: 'disconnect' })),
        `ada  tunnel in the trash since ${at}; names held; restore it with act=restore`,
      )
      equal(
        body(await ask('admin_tunnel', { space: 'ada', act: 'purge' })),
        `ada  tunnel in the trash since ${at}; names held; restore it with act=restore\n` +
          'Check your email to confirm permanent removal.',
      )
    })
  } finally {
    await host.close()
  }
})

test('a tunnel token is kept by name and never written over another tunnel’s', async () => {
  let { host, kept, ask } = await box()
  let token = (t: string, s: string) =>
    btoa(JSON.stringify({ a: 'acct', t, s }))
  let tunnels: Record<string, string> = {}
  let changes: string[] = []
  try {
    await kept('own@example.com', 'own-bearer')
    await answering((url, init) => {
      let form = new URLSearchParams(init?.body as string)
      let act = form.get('do')
      let space = form.get('space') ?? new URL(url).searchParams.get('space')!
      if (act) {
        changes.push(`${space} ${act}`)
        tunnels[space] ??= `${space}-tunnel`
      }
      let id = tunnels[space]
      return Response.json({
        space,
        tunnel: id ? { id, service: 'svc', adopted: false } : null,
        ...act ? { token: token(id, act) } : {},
      })
    }, async () => {
      let run = async (args: Record<string, unknown>) => {
        let answer = await ask('admin_tunnel', args)
        await host.graph.apply(answer.filter((b) => b.secret))
        return body(answer)
      }
      let at = (name: string) => reveal(host.vault, name)
      await run({ space: 'ada', act: 'connect', port: '1' })
      equal(await at('TUNNEL_TOKEN'), token('ada-tunnel', 'connect'))

      let bo = { space: 'bo', act: 'connect', port: '2' }
      await assertRejects(() => run(bo), CallError, 'another --name')
      equal(changes, ['ada connect'])

      ok((await run({ ...bo, name: 'BO' })).includes('in the vault as BO'))
      await assertRejects(
        () => run({ space: 'bo', act: 'rotate' }),
        CallError,
        'another --name',
      )
      equal(changes, ['ada connect', 'bo connect'])
      equal(await at('TUNNEL_TOKEN'), token('ada-tunnel', 'connect'))

      await run({ space: 'ada', act: 'rotate' })
      await run({ space: 'bo', act: 'rotate', name: 'BO' })
      equal(await at('TUNNEL_TOKEN'), token('ada-tunnel', 'rotate'))
      equal(await at('BO'), token('bo-tunnel', 'rotate'))
    })
  } finally {
    await host.close()
  }
})

test('a publish gives the card its picture, then publishes and asks for the listing', async () => {
  let sent: unknown[] = []
  await answering((_url, init) => {
    sent.push(JSON.parse(String(init?.body)).params)
    return Response.json({
      result: { content: [{ type: 'text', text: `done ${sent.length}` }] },
    })
  }, async () => {
    equal(
      await review('admin-bearer', {
        entity: { eid: 'call' },
        call: {
          args: {
            app: 'yak/back-office',
            decision: 'publish',
            screenshot: 's1',
            about: 'A shop’s orders',
          },
        },
        created: { by: 'yaks-project', via: 'agent-session' },
      }),
      'done 1\ndone 2',
    )
  })
  let stamp = { by: 'yaks-project', via: 'agent-session' }
  equal(sent, [
    {
      name: 'app_set',
      arguments: {
        space: 'yak',
        app: 'back-office',
        screenshot: 's1',
        ...stamp,
      },
    },
    {
      name: 'app_publish',
      arguments: {
        space: 'yak',
        app: 'back-office',
        gallery: true,
        about: 'A shop’s orders',
        ...stamp,
      },
    },
  ])
})

test('a browse error prints its message, then its stack beneath it', () => {
  equal(errorLines('net::ERR_NAME_NOT_RESOLVED for /x'), [
    'error     net::ERR_NAME_NOT_RESOLVED for /x',
  ])
  equal(
    errorLines(
      "ReferenceError: Cannot access 'talk' before initialization\n" +
        '    at talk (https://yaks.app/app.js:3:9)\n' +
        '    at <anonymous> (https://yaks.app/app.js:10:1)',
    ),
    [
      "error     ReferenceError: Cannot access 'talk' before initialization",
      '              at talk (https://yaks.app/app.js:3:9)',
      '              at <anonymous> (https://yaks.app/app.js:10:1)',
    ],
  )
})
