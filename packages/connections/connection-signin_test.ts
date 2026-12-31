// deno-lint-ignore-file no-explicit-any
// Signing in to a service from Connections, and coming back.
import { line } from '@yaks/query'
import { type Bundle, mint } from '@yaks/graph'
import { within } from '@yaks/workerd/defects'
import { test } from '@yaks/testing'
import { holds } from './answers.ts'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import {
  brokerKey,
  integrationEid,
  need,
  registration,
} from '@yaks/connections'

import { barred, type Hold } from '@yaks/connections/hold'
import { APPROVE } from '@yaks/connections/connection-settling'
import { backTo } from '@yaks/connections/connection-signin'
import { CALLBACK, comp } from '@yaks/connections/connection-reads'
import { KERNEL } from '@yaks/store/meta'

import { parseHTML } from 'linkedom'
import { sending } from '@yaks/ux/sending'
import {
  callback,
  connectionsOf,
  ctxOf,
  own,
  setup,
  signedInAs,
} from './desk_fixture_test.ts'
import type { Who } from '@yaks/platform/caller'
import { challenge } from '@yaks/oauth'
import { given } from './given.ts'

let ACTS = [
  'open',
  'close',
  'lend',
  'recall',
  'attach',
  'own',
  'key',
  'signin',
  'reconnect',
  'disconnect',
  'about',
  'list',
  'unlist',
]

let KEEPS = [
  'key',
  'signin',
  'reconnect',
  'disconnect',
  'about',
  'list',
  'unlist',
]

let LOAN = { binding: 'SKY', cap: 2, lender: crypto.randomUUID() }

let asks = async (
  s: Awaited<ReturnType<typeof setup>>,
  integration: string,
  hosts?: string[],
) => {
  await s.at.apply([{
    entity: { eid: '$app' },
    doc: { title: 'Notes' },
    app: {
      slug: 'notes',
      space: s.space.eid,
      version: 0,
      access: 'public',
      store: 'ada/notes.a1',
    },
  }], KERNEL)
  let app = (await s.dir.app(s.space, 'notes'))!
  let c = ctxOf(s.p.env, { person: s.person, role: 'owner' })
  await c.graph.apply(
    await need(c.graph.read, {
      owner: s.space.eid,
      app: app.eid,
      integration,
      hosts,
      each: true,
      binding: 'SKY',
    }),
  )
  let bob = crypto.randomUUID()
  await s.at.apply([{ entity: { eid: bob }, person: {} }], KERNEL)
  let door = async (
    who: Who,
    init?: RequestInit,
    path = `/connections/${integration}`,
    host = 'ada.yaks.app',
  ) => {
    let at: any = {
      env: s.p.env,
      req: new Request(`https://${host}/notes/api${path}`, init),
      path: path.split('?')[0],
      space: s.space,
      app,
      who,
      refuse: () => Promise.resolve(new Response(null, { status: 403 })),
      json: (status: number) => new Response(null, { status }),
    }
    return (await own(at))!
  }
  let his = async () =>
    (await connectionsOf(s.p.env, s.space, bob, { own: true })).list
      .filter((c) => c.own)
  return { bob, door, his }
}

let posted = (fields: Record<string, string> = {}) => {
  let body = new FormData()
  for (let [k, v] of Object.entries(fields)) body.set(k, v)
  return { method: 'POST', body }
}

let to = (r: Response) => [r.status, r.headers.get('location')]

let stateOf = (went: Response) =>
  new URL(went.headers.get('location')!).searchParams.get('state')

let returned = async (
  env: any,
  state: string | null,
  { cookie, query = 'error=access_denied', answer }: {
    cookie?: string
    query?: string
    answer?: string
  } = {},
) => {
  let real = globalThis.fetch
  globalThis.fetch = () =>
    Promise.resolve(Response.json({ access_token: 'A', refresh_token: 'R' }))
  try {
    let named = state == null ? '' : `&state=${state}`
    return (await callback({
      env,
      req: new Request(`https://yaks.app${CALLBACK}?${query}${named}`, {
        headers: cookie ? { cookie } : {},
        ...answer
          ? { method: 'POST', body: new URLSearchParams({ answer }) }
          : {},
      }),
      path: CALLBACK,
      space: null,
    }))!
  } finally {
    globalThis.fetch = real
  }
}

let refused = (env: any, state: string | null, cookie?: string) =>
  returned(env, state, { cookie })

let brokered = async () => {
  let s = await setup()
  await s.at.apply([
    brokerKey('nango', 'nk'),
    { entity: { eid: s.person }, email: { address: 'ada@example.com' } },
    { entity: { eid: s.space.eid }, doc: { title: 'Acme\nPayroll' } },
  ], KERNEL)
  let nango = {
    tags: {} as Record<string, string>,
    approved: '',
    forgot: [] as string[],
    // Whether Nango refuses to start a session, as it does for an
    // integration it has no configuration of.
    refuses: false,
  }
  let real = globalThis.fetch
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    let r = new Request(input, init)
    let u = new URL(r.url)
    if (u.host != 'api.nango.dev') return real(r)
    if (r.method == 'POST' && u.pathname == '/connect/sessions') {
      if (nango.refuses) {
        return Response.json({ error: { code: 'invalid_body' } }, {
          status: 400,
        })
      }
      nango.tags = (await r.json()).tags
      return Response.json({
        data: { connect_link: 'https://connect.nango.dev/?session_token=s' },
      })
    }
    if (u.pathname == '/connections') {
      return Response.json({
        connections: nango.approved
          ? [{
            connection_id: `n-${nango.approved}`,
            provider_config_key: 'google-mail',
            tags: nango.tags,
          }]
          : [],
      })
    }
    if (r.method == 'DELETE') {
      nango.forgot.push(decodeURIComponent(u.pathname.split('/').at(-1)!))
      return Response.json({})
    }
    return Response.json({
      connection_config: { emailAddress: nango.approved },
      credentials: {
        access_token: 'G1',
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      },
    })
  }
  let gmail = async () =>
    (await s.shown()).list.find((c) => c.integration == 'gmail')
  // The letters written about the connection, as their bodies.
  let mailed = async () =>
    (await s.at.query(line`.mail.target=${(await gmail())!.eid}&*`))
      .map((b: any) => String(comp(b, 'doc').body))
  // The link a letter carries, opened (GET) or answered (POST).
  let opened = async (link: string, chose?: string) => {
    let form = new FormData()
    if (chose) form.set('answer', chose)
    let req = new Request(link, chose ? { method: 'POST', body: form } : {})
    let res = await callback({ env: s.p.env, req, path: APPROVE, space: null })
    return parseHTML(await res!.text()).document
  }
  let answer = async (link: string, chose?: string) =>
    (await opened(link, chose)).querySelector('h1')?.textContent
  // The lead of the page the link opens.
  let lead = async (link: string) =>
    (await opened(link)).querySelector('p')?.textContent ?? ''
  return {
    ...s,
    nango,
    gmail,
    mailed,
    opened,
    answer,
    lead,
    [Symbol.dispose]: () => (globalThis.fetch = real),
  }
}

test(
  'a built integration reached by OAuth is offered once this deploy holds its client',
  async () => {
    let s = await setup()
    let offered = async (enable?: string[]) =>
      (await s.shown(enable)).built.filter((b) =>
        b.name == 'google-search-console'
      )
    let google = ['google-search-console']
    assertEquals(await offered(google), [])
    await s.at.apply(
      [registration('google', { id: 'yaks', secret: 's' })],
      KERNEL,
    )
    // Still in Google's testing mode: offered only on `?enable=`.
    assertEquals(await offered(), [])
    let calendars = await offered(google)
    assertEquals(calendars.map((b) => b.name), ['google-search-console'])
    let [calendar] = calendars
    assertEquals(
      [calendar.face.title, calendar.face.site],
      ['Google Search Console', 'https://search.google.com/search-console'],
    )
  },
)

test(
  'a sign-in begun on a page opened with ?enable= comes back to that page',
  async () => {
    let s = await setup()
    await s.at.apply(
      [registration('google', { id: 'yaks', secret: 's' })],
      KERNEL,
    )
    let went = await s.post(
      { do: 'add', integration: 'google-search-console' },
      '?space=ada&enable=google-search-console',
    )
    assert(went instanceof Response)
    let back = await refused(s.p.env, stateOf(went))
    assertEquals(
      new URL(back.headers.get('location')!).searchParams.get('enable'),
      'google-search-console',
    )
  },
)

test(
  "a sign-in begun on another of the space's pages comes back there, never to another space's, and one that cannot finish says so there",
  async () => {
    let s = await setup()
    await s.at.apply(
      [registration('google', { id: 'yaks', secret: 's' })],
      KERNEL,
    )
    let begun = async (back: string) => {
      let went = await s.post(
        { do: 'add', integration: 'google-search-console', back },
        '?space=ada&enable=google-search-console',
      )
      assert(went instanceof Response)
      return stateOf(went)
    }
    let state = await begun('/manage/ada/operator')
    assertEquals(to(await refused(s.p.env, state)), [
      303,
      'https://yaks.app/manage/ada/operator?enable=google-search-console',
    ])
    // Begun elsewhere, it comes back to the space's connections page
    // (`backTo`, checked below for every other address).
    assertEquals(to(await refused(s.p.env, await begun('//evil.test/x'))), [
      303,
      'https://yaks.app/manage/ada/connections?enable=google-search-console',
    ])
    // A return naming no attempt, or one already finished, has no page of
    // its own to go back to.
    assertEquals(to(await refused(s.p.env, null)), [
      303,
      'https://yaks.app/manage',
    ])
    assertEquals(to(await refused(s.p.env, state)), [
      303,
      'https://yaks.app/manage',
    ])
    // Her own browser finishes it, and lands on the page she began it from.
    let mine = await signedInAs(s.p.env, s.person)
    let back = await returned(s.p.env, await begun('/manage/ada/operator'), {
      cookie: mine,
      query: 'code=C',
    })
    assertEquals(to(back), [
      303,
      'https://yaks.app/manage/ada/operator?enable=google-search-console',
    ])
    assertEquals(
      (await s.shown(['google-search-console'])).list
        .filter((c) => c.integration == 'google-search-console')
        .map((c) => c.held),
      [true],
    )
  },
)

test("a sign-in comes back to the page of its space it was begun on, and to the space's connections page from any other", () => {
  let req = new Request(
    'https://yaks.app/manage/connections?space=ada&enable=google-search-console',
  )
  let back = (path: string) => backTo({}, { slug: 'ada' }, req, path)
  let page = (path: string) =>
    `https://yaks.app${path}?enable=google-search-console`
  assertEquals(back('/manage/ada/operator'), page('/manage/ada/operator'))
  for (
    let elsewhere of [
      '/manage/bo/operator',
      '/manage/ada',
      '/manage/adam/operator',
      '//evil.test/x',
      'https://evil.test/manage/ada/x',
      'x',
      '',
    ]
  ) {
    assertEquals(back(elsewhere), page('/manage/ada/connections'), elsewhere)
  }
})

test('each side of a link does only its own part of it', () => {
  let through = (h: Hold) => ACTS.filter((a) => !barred(a, h))
  let holds: [string, Hold, string[]][] = [
    ['wholly the space’s', { kept: 'space', here: true, link: {} }, [
      'open',
      'close',
      'lend',
      'attach',
      ...KEEPS,
    ]],
    [
      'the lender at a copy’s loan',
      { kept: 'space', here: false, link: LOAN },
      [
        'recall',
        ...KEEPS,
      ],
    ],
    ['the borrower at its loan', { here: true, link: LOAN }, [
      'open',
      'close',
      'own',
    ]],
    [
      'the borrower at the lender’s app',
      { here: false, link: { lends: 2 } },
      [],
    ],
    ['a copy borrowing in its source’s space', {
      kept: 'space',
      here: true,
      link: LOAN,
    }, ['open', 'close', 'lend', 'recall', 'attach', 'own', ...KEEPS]],
    ['the person’s own, for an app elsewhere', {
      kept: 'person',
      here: false,
      link: {},
    }, KEEPS],
    ['the person’s own, for an app here', {
      kept: 'person',
      here: true,
      link: {},
    }, ['open', 'close', 'attach', ...KEEPS]],
    ['an app here that does not use it', { kept: 'space', here: true }, [
      'attach',
      ...KEEPS,
    ]],
    ['another space’s', { here: false }, []],
  ]
  for (let [what, hold, acts] of holds) {
    assertEquals(through(hold), acts, what)
  }
  assertEquals(
    barred('open', holds[1][1]),
    'Who may call out through a copy borrowing it is that copy’s space’s ' +
      'to say; you can change its cap or recall it.',
  )
})

test(
  'a person signs in for their own connection and comes back to the app',
  async () => {
    let s = await setup()
    await s.at.apply([registration('cal', { id: 'yaks' }), {
      entity: { eid: integrationEid('Cal') },
      integration: {
        name: 'Cal',
        authorize: 'https://auth.test/authorize',
        token: 'https://auth.test/token',
        client: 'cal',
        hosts: ['api.cal.test'],
      },
    }], KERNEL)
    let { bob, door, his } = await asks(s, 'Cal')
    let went = await door({ person: bob, role: null }, posted())
    let browser = await signedInAs(s.p.env, bob)
    let back = await returned(s.p.env, stateOf(went), {
      query: 'code=C',
      cookie: browser,
    })
    assertEquals(to(back), [303, 'https://ada.yaks.app/notes/'])
    let [mine] = await his()
    assertEquals([mine.integration, mine.held], ['Cal', true])
  },
)

test("a Gmail connect approved at Nango by an account not the beginner's attaches nothing until that account confirms", async () => {
  using s = await brokered()
  let sent = await s.post({ do: 'add', integration: 'gmail' }) as Response
  // What the beginner holds is Nango's link, which opens anywhere; the
  // session names them by their verified address.
  assertEquals(
    sent.headers.get('location'),
    'https://connect.nango.dev/?session_token=s',
  )
  assertEquals(s.nango.tags.end_user_email, 'ada@example.com')
  // Bob opens it and approves his mailbox; no browser of the beginner's
  // takes any part. The beginner then opens their Connections page.
  s.nango.approved = 'bob@example.com'
  let held = await s.gmail()
  assertEquals([held?.held, held?.account || undefined], [false, undefined])
  assertStringIncludes(held!.saving, 'bob@example.com')
  // Bob, and only Bob, is written to once, with a link that asks him.
  let [letter, ...more] = await s.mailed()
  assertEquals(more, [])
  assertStringIncludes(letter, 'ada@example.com began this connect')
  let named = 'ada.yaks.app (its owner calls it “Acme Payroll”)'
  assertStringIncludes(letter, `for the space ${named}`)
  let link = /https:\S+/.exec(letter)![0]
  assertEquals(await s.answer(link), 'Connect Gmail?')
  assertStringIncludes(await s.lead(link), `connected to the space ${named},`)
  assertEquals((await s.gmail())?.held, false)
  // Declining forgets his grant at Nango, and the link opens nothing more.
  assertEquals(await s.answer(link, 'decline'), 'Not connected')
  assertEquals(s.nango.forgot, ['n-bob@example.com'])
  assertEquals(await s.answer(link, 'connect'), 'Nothing to confirm')
  assertEquals((await s.gmail())?.held, false)
})

test('a Gmail connect held for its approver connects once that account confirms', async () => {
  using s = await brokered()
  await s.post({ do: 'add', integration: 'gmail' })
  s.nango.approved = 'bob@example.com'
  await s.shown()
  let [letter] = await s.mailed()
  let link = /https:\S+/.exec(letter)![0]
  assertEquals(await s.answer(link, 'connect'), 'Connected')
  assertEquals([(await s.gmail())?.held, (await s.gmail())?.account], [
    true,
    'bob@example.com',
  ])
  assertEquals(s.nango.forgot, [])
})

test('a mailed connection approval shows progress while either answer is being sent', async () => {
  using s = await brokered()
  await s.post({ do: 'add', integration: 'gmail' })
  s.nango.approved = 'bob@example.com'
  await s.shown()
  let [letter] = await s.mailed()
  let link = /https:\S+/.exec(letter)![0]
  let document = await s.opened(link)
  assert(document.querySelector('script[src*="_sending"]'))
  let form = document.querySelector<HTMLFormElement>('form')!
  let win = document.defaultView
  assert(win)
  assertEquals(form.getAttribute('method'), 'post')
  let address = new URL(link)
  let sent: [string | null, string | undefined][] = []
  form.submit = () =>
    sent.push([
      form.getAttribute('action'),
      form.querySelector<HTMLInputElement>('input[name=answer]')?.value,
    ])
  sending(Object.create(win, {
    location: { value: address },
    requestAnimationFrame: { value: () => 0 },
  }))

  for (let answer of ['connect', 'decline']) {
    let button = form.querySelector(`button[value=${answer}]`)
    assert(button)
    let submit = new win.Event('submit', { bubbles: true, cancelable: true })
    Object.defineProperty(submit, 'submitter', { value: button })
    form.dispatchEvent(submit)

    assertEquals(sent.at(-1), [
      address.pathname + address.search,
      answer,
    ])
    assert(form.parentElement!.hasAttribute('hidden'))
    assertEquals(
      document.querySelector('.Loading[role=status]')?.textContent,
      'Sending your answer…',
    )

    let back = new win.Event('pageshow')
    Object.defineProperty(back, 'persisted', { value: true })
    win.dispatchEvent(back)
    assert(!form.parentElement!.hasAttribute('hidden'))
    assertEquals(form.querySelector('input[name=answer]'), null)
    assertEquals(document.querySelector('.Loading[role=status]'), null)
  }
  assertEquals(sent.length, 2)
})

test('a Gmail connect held for its approver past its day connects nothing by the mailed link', async () => {
  using s = await brokered()
  await s.post({ do: 'add', integration: 'gmail' })
  s.nango.approved = 'bob@example.com'
  await s.shown()
  let [letter] = await s.mailed()
  let link = /https:\S+/.exec(letter)![0]
  let eid = (await s.gmail())!.eid
  let [b] = await s.at.query(line`.entity.eid=${eid}&.approving`)
  await s.at.apply([{
    entity: { eid },
    approving: {
      ...comp(b, 'approving'),
      at: new Date(Date.now() - 86_400_001).toISOString(),
    },
  }], KERNEL)
  assertEquals(await s.answer(link), 'Nothing to confirm')
  assertEquals(await s.answer(link, 'connect'), 'Nothing to confirm')
  assertEquals((await s.gmail())?.held, false)
})

test("a Gmail connect approved by the beginner's own address connects at once, and asks nobody", async () => {
  using s = await brokered()
  await s.post({ do: 'add', integration: 'gmail' })
  s.nango.approved = 'ada@example.com'
  assertEquals([(await s.gmail())?.held, (await s.gmail())?.account], [
    true,
    'ada@example.com',
  ])
  assertEquals(await s.mailed(), [])
})

test(
  'a sign-in that returns to a browser other than the one that began it attaches nothing until the person there confirms it',
  async () => {
    let s = await setup()
    await s.at.apply(
      [registration('google', { id: 'yaks', secret: 's' })],
      KERNEL,
    )
    let google = 'google-search-console'
    let begun = async () => {
      let went = await s.post(
        { do: 'add', integration: google },
        `?space=ada&enable=${google}`,
      )
      assert(went instanceof Response)
      return stateOf(went)
    }
    let connected = async () =>
      (await s.shown([google])).list
        .filter((c) => c.integration == google && c.held)
        .length
    let answered = (state: string | null, answer: string, cookie?: string) =>
      returned(s.p.env, state, {
        query: 'code=C',
        cookie,
        answer,
      })
    // Returned to a signed-out browser, it asks first and attaches nothing.
    // The space and its owner are named by what yaks.app verified, never by
    // the title and name they chose alone.
    await s.at.apply([
      {
        entity: { eid: s.person },
        doc: { title: 'Your bank' },
        email: { address: 'ada@example.com' },
      },
      { entity: { eid: s.space.eid }, doc: { title: 'Acme <b>Payroll</b>' } },
    ])
    let state = await begun()
    let asked = await returned(s.p.env, state, { query: 'code=C' })
    let lead = parseHTML(await asked.text()).document.querySelector('p')
      ?.textContent
    assertEquals([asked.status, await connected()], [200, 0])
    assertStringIncludes(
      lead!,
      'connected to the space ada.yaks.app (its owner calls it ' +
        '“Acme <b>Payroll</b>”), for its Operator',
    )
    assertStringIncludes(lead!, 'ada@example.com began this connect')
    assert(!lead!.includes('Your bank'))
    // Declined, nothing is attached and the attempt is spent.
    let declined = await answered(state, 'decline')
    assertEquals(declined.status, 200)
    assertStringIncludes(await declined.text(), 'connected to ada.yaks.app (')
    assertEquals(to(await answered(state, 'connect')), [
      303,
      'https://yaks.app/manage',
    ])
    assertEquals(await connected(), 0)
    // Confirmed in a browser signed in as someone else, it finishes as the
    // person who began it, back on the page she began it from.
    let other = mint()
    await s.at.apply([{ entity: { eid: other }, person: {} }])
    assertEquals(
      to(
        await answered(
          await begun(),
          'connect',
          await signedInAs(s.p.env, other),
        ),
      ),
      [
        303,
        `https://yaks.app/manage/ada/connections?enable=${google}`,
      ],
    )
    assertEquals(await connected(), 1)
    // Her own browser finishes at once.
    let mine = await returned(s.p.env, await begun(), {
      query: 'code=C',
      cookie: await signedInAs(s.p.env, s.person),
    })
    assertEquals(to(mine), [
      303,
      `https://yaks.app/manage/ada/connections?enable=${google}`,
    ])
    // Her browser, holding a session signed out elsewhere, is asked like a
    // stranger's, and the lost session is a failure heard at once.
    let reports: Bundle[] = []
    s.p.env.ERRORS = {
      send: (rows: Bundle[]) => (reports.push(...rows), Promise.resolve()),
    }
    let ended = `gone=${s.person}`
    let again = await begun()
    let pending: Promise<void>[] = []
    let lost = await within(
      s.p.env,
      {},
      () => returned(s.p.env, again, { query: 'code=C', cookie: ended }),
      undefined,
      { retain: (work) => pending.push(work) },
    )
    await Promise.all(pending)
    assertEquals(lost.status, 200)
    assertStringIncludes(
      JSON.stringify(reports),
      'whose session did not hold: it was signed out.',
    )
  },
)

// Porkbun, giving a key its owner approves on its site: `approved` says
// whether they have, and it is collected once, by whoever holds the verifier.
let approving = async () => {
  let s = await setup()
  let asked: any
  let site = { approved: true, collected: 0 }
  s.p.env.CONNECTION_FETCH = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    let r = new Request(input, init)
    let path = new URL(r.url).pathname.replace('/api/json/v3', '')
    if (path == '/apikey/request') {
      asked = await r.json()
      return Response.json({
        status: 'SUCCESS',
        requestToken: 'req-1',
        authUrl: 'https://porkbun.com/account/apiKeyApproval/req-1',
      })
    }
    if (path == '/apikey/retrieve') {
      let { requestToken, codeVerifier } = await r.json()
      let ours = requestToken == 'req-1' &&
        await challenge(codeVerifier) == asked.codeChallenge
      if (!ours || !site.approved) return Response.json({ status: 'PENDING' })
      site.collected++
      return Response.json({
        status: 'SUCCESS',
        apikey: 'pk1_a',
        secretapikey: 'sk1_a',
      })
    }
    return r.headers.get('X-API-Key') == 'pk1_a' &&
        r.headers.get('X-Secret-API-Key') == 'sk1_a'
      ? Response.json({ status: 'SUCCESS', account: 'ada-porkbun' })
      : Response.json({ message: 'Invalid API key.' }, { status: 400 })
  }
  let begin = async () => {
    let went = await s.post({
      do: 'add',
      integration: 'porkbun',
      by: 'approval',
    })
    assert(went instanceof Response)
    return went
  }
  let back = (
    status: string,
    more: { cookie?: string; answer?: string } = {},
  ) =>
    returned(s.p.env, null, {
      query: `status=${status}&requestToken=req-1`,
      ...more,
    })
  // Off the row: one begun and not finished is not on the page.
  let one = async () => {
    let [b] = await s.at.query('.connection.integration=porkbun&*')
    let { account = '' } = b.connection as { account?: string }
    return { eid: b.entity.eid, held: holds(b as Bundle), account }
  }
  return { s, site, begin, back, one, asked: () => asked }
}
let PAGE = 'https://yaks.app/manage/ada/connections'

test('a key approved on its service’s site is kept with nothing pasted, and names its account', async () => {
  let { s, site, begin, back, one, asked } = await approving()
  assertEquals(to(await begin()), [
    303,
    'https://porkbun.com/account/apiKeyApproval/req-1',
  ])
  assertEquals(asked().scopes, ['dns'])
  assertEquals(asked().returnUrl, `https://yaks.app${CALLBACK}`)
  assertEquals((await one()).held, false)
  let cookie = await signedInAs(s.p.env, s.person)
  assertEquals(to(await back('approved', { cookie })), [303, PAGE])
  let { held, eid } = await one()
  assertEquals([held, site.collected], [true, 1])
  assert(!(await s.dump()).includes('sk1_a'))
  // Spent: the same return again collects nothing.
  await back('approved', { cookie })
  assertEquals(site.collected, 1)
  await given({
    graph: ctxOf(s.p.env).graph,
    vault: s.p.env.vault,
    fetch: s.p.env.CONNECTION_FETCH,
  })(
    { kind: 'removed', name: 'provisional', entity: { eid } } as any,
    undefined as never,
    (rows: Bundle[]) => s.at.apply(rows, KERNEL),
  )
  assertEquals((await one()).account, 'ada-porkbun')
})

test('a key request declined, or not approved there, connects nothing', async () => {
  let { s, site, begin, back, one } = await approving()
  let cookie = await signedInAs(s.p.env, s.person)
  await begin()
  assertEquals(to(await back('denied', { cookie })), [303, PAGE])
  site.approved = false
  await begin()
  assertEquals(to(await back('approved', { cookie })), [303, PAGE])
  assertEquals([(await one()).held, site.collected], [false, 0])
})

test('a key approved in another person’s browser is theirs to give or keep', async () => {
  let { site, begin, back, one } = await approving()
  await begin()
  let asked = await back('approved')
  assertEquals(asked.status, 200)
  assertStringIncludes(await asked.text(), 'Connect Porkbun?')
  assertEquals([(await one()).held, site.collected], [false, 0])
  await back('approved', { answer: 'decline' })
  await back('approved', { answer: 'connect' })
  assertEquals([(await one()).held, site.collected], [false, 0])
})
