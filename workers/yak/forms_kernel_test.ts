import type { Comp } from '@yaks/graph'
import { consentEid } from '@yaks/phone'
import { equal, ok, test } from '@yaks/testing'
import { addressOf, START } from '@yaks/blob'
import { connector, kernel, meta, signIn } from './probe.ts'
import { letters } from '../../packages/cloudflare-mail/testing.ts'

let k = await kernel(), owner = await signIn(k)
let agent = connector(k, owner.cookie)
let host = `${owner.email.split('@')[0]}.${k.host}`
let app = `forms${crypto.randomUUID().slice(0, 6)}`
let made = await agent.answer('app_new', {
  slug: app,
  title: 'Forms',
  access: 'private',
})
await agent.tool('app_files', {
  app,
  op: 'write',
  path: 'vocab.json',
  content: JSON.stringify({
    $defs: {
      individual: {
        properties: Object.fromEntries(
          ['first', 'email', 'phone', 'status'].map((
            key,
          ) => [key, { type: 'string' }]),
        ),
      },
    },
  }),
})
await agent.tool('app_files', {
  app,
  op: 'write',
  path: 'index.html',
  content: '<h1>Ordinary page</h1>',
})
await agent.tool('app_deploy', { app })
let form = crypto.randomUUID(), question = crypto.randomUUID()
let notify = crypto.randomUUID(), member = crypto.randomUUID()
await agent.tool('graph_apply', {
  app,
  entities: [
    {
      entity: { eid: form },
      alias: { name: 'tea' },
      form: { capacity: 1, thanks: 'See you at tea.', notify: [notify] },
      doc: { title: 'Tea', body: 'Bring a cup.' },
    },
    {
      entity: { eid: question },
      question: {
        form,
        kind: 'email',
        label: 'Email',
        required: true,
        fills: 'individual.email',
      },
    },
    { entity: { eid: notify }, email: { address: 'organizer@example.com' } },
    {
      entity: { eid: member },
      individual: {
        first: 'Ann',
        email: 'ann@example.com',
        phone: '+12695550142',
        status: 'member',
      },
    },
  ],
})
let submit = (answers: object, extra = {}) =>
  k.at(host, `/${app}/api/form/tea`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ answers, ...extra }),
  })
let show = (name: string) => k.at(host, `/${app}/api/form/${name}`)

test('a draft reads its form definition from its own branch', async () => {
  let { value } = await agent.answer('app_files', {
    app,
    draft: 'new',
    path: 'index.html',
    content: '<h1>Preview of tea</h1>',
  })
  let shown = await agent.answer('app_preview', {
    app,
    draft: value!.draft,
    screenshot: false,
  })
  let base = new URL(String(shown.value!.url))
  let at = (path: string, init?: RequestInit) =>
    k.at(base.hostname, new URL(path, base).pathname, init)
  let changed = await at('api/apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      entities: [{
        entity: { eid: question },
        question: { label: 'Email for tea' },
      }],
    }),
  })
  equal(changed.status, 200)
  await changed.body?.cancel()
  let preview = await at('api/form/tea')
  equal(preview.status, 200)
  equal((await preview.json()).questions[0].question.label, 'Email for tea')
  equal((await (await show('tea')).json()).questions[0].question.label, 'Email')
})

test('a draft takes a sign-up on its own branch and sends nothing', async () => {
  let { value } = await agent.answer('app_files', {
    app,
    draft: 'new',
    path: 'index.html',
    content: '<h1>Preview of supper</h1>',
  })
  let shown = await agent.answer('app_preview', {
    app,
    draft: value!.draft,
    screenshot: false,
  })
  let base = new URL(String(shown.value!.url))
  let at = (path: string, init?: RequestInit) => {
    let url = new URL(path, base)
    return k.at(base.hostname, url.pathname + url.search, init)
  }
  let json = (path: string, body: object) =>
    at(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  let supper = crypto.randomUUID(), asks = crypto.randomUUID()
  let told = letters(k, 'organizer@example.com').length
  let made = await json('api/apply', {
    entities: [
      {
        entity: { eid: supper },
        alias: { name: 'supper' },
        form: { capacity: 1, notify: [notify] },
      },
      {
        entity: { eid: asks },
        question: {
          form: supper,
          kind: 'email',
          label: 'Email',
          required: true,
        },
      },
    ],
  })
  equal([made.status, made.ok ? '' : await made.text()], [200, ''])
  let send = (answers: object) => json('api/form/supper', { answers })
  let blank = await send({})
  equal([blank.status, await blank.text()], [
    400,
    'Answer every required question.',
  ])
  let sent = await send({ [asks]: 'draft@example.com' })
  equal([sent.status, await sent.text()], [204, ''])
  equal((await (await at('api/form/supper')).json()).open, false)
  let kept = await at(
    `api/query?q=${encodeURIComponent(`.registration.form=${supper}&*`)}`,
  )
  equal(kept.status, 200)
  ok((await kept.text()).includes('draft@example.com'))

  // A plain HTML form goes back to the draft's page, not the live app's.
  let posted = await at('api/form/supper', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams([[asks, 'late@example.com']]).toString(),
  })
  equal(posted.status, 303)
  let returned = new URL(posted.headers.get('location')!)
  equal(returned.pathname, base.pathname)
  equal(
    JSON.parse(returned.searchParams.get('yak-form')!).said,
    'This form is closed or full.',
  )

  // The live app holds none of it, and nobody was written to.
  equal(
    (await agent.answer('graph_query', {
      app,
      query: `.registration.form=${supper}`,
    })).rows,
    [],
  )
  await k.settled()
  equal(letters(k, 'draft@example.com').length, 0)
  equal(letters(k, 'organizer@example.com').length, told)
})

let unfilled = await show('tea')
let invalid = await submit({})
let accepted = await submit({ [question]: 'ann@example.com' }, {
  person: notify,
})
let full = await submit({ [question]: 'next@example.com' })
await k.settled()

let race = crypto.randomUUID(), closed = crypto.randomUUID()
let contact = crypto.randomUUID(), phone = crypto.randomUUID()
await agent.tool('graph_apply', {
  app,
  entities: [
    { entity: { eid: race }, form: { capacity: 1 } },
    { entity: { eid: closed }, form: { closes: '2000-01-01T00:00:00.000Z' } },
    { entity: { eid: contact }, form: {}, doc: { title: 'Contact' } },
    {
      entity: { eid: phone },
      question: {
        form: contact,
        kind: 'phone',
        label: 'Phone',
        fills: 'individual.phone',
      },
    },
  ],
})
let post = (id: string, answers = {}) =>
  k.at(host, `/${app}/api/form/${id}`, {
    method: 'POST',
    body: JSON.stringify({ answers }),
  })
let raced = await Promise.all([post(race), post(race)])
let shut = await post(closed)
let phoned = await post(contact, { [phone]: '+12695550142' })
await k.settled()
let filled = await show('tea')
let rows = (await agent.answer('graph_query', {
  app,
  query: `.registration.form=${form}&*`,
})).rows
let mails =
  (await agent.answer('graph_query', { app, query: '.mail&?doc' })).rows

test('a private form accepts a visitor without handing back data or read access', async () => {
  equal(invalid.status, 400)
  equal([accepted.status, await accepted.clone().text()], [204, ''])
  equal(await accepted.text(), '')
  ok((await k.at(host, `/${app}/api/query?q=.registration`)).status >= 400)
  equal(rows.length, 1)
  equal((rows[0].registration as Comp)?.person, member)
  ok(rows[0].completed)
  equal((rows[0].completed as Comp)?.by, made.value?.eid)
})

test('a private form shows a visitor its definition and nothing else', async () => {
  equal(unfilled.headers.get('cache-control'), 'no-store')
  equal(await unfilled.json(), {
    entity: { eid: form },
    doc: { title: 'Tea', body: 'Bring a cup.' },
    form: { capacity: 1, thanks: 'See you at tea.' },
    open: true,
    questions: [{
      entity: { eid: question },
      question: {
        form,
        kind: 'email',
        label: 'Email',
        required: true,
        fills: 'individual.email',
      },
    }],
  })
  equal((await filled.json()).open, false)
  equal((await show('missing')).status, 404)
})

test('completed sign-ups fill capacity and queue notifications and a confirmation', () => {
  equal(full.status, 400)
  equal(letters(k, 'ann@example.com').length, 2)
  ok(
    letters(k, 'ann@example.com')[0].body.includes('See you at tea.'),
    JSON.stringify({ mails, letter: letters(k, 'ann@example.com')[0] }),
  )
  equal(letters(k, 'organizer@example.com').length, 1)
})

test('a permanent alias keeps an ordinary page and rejects a missing form', async () => {
  let page = await k.at(host, `/${app}/form/tea`, {
    headers: { cookie: owner.cookie },
  })
  equal(page.status, 200)
  ok((await page.text()).includes('Ordinary page'))
  equal(
    (await k.at(host, `/${app}/form/missing`, {
      headers: { cookie: owner.cookie },
    })).status,
    404,
  )
})

test('simultaneous visitors share one capacity and closed forms refuse', () => {
  equal(raced.map((r) => r.status).sort(), [204, 400])
  equal(shut.status, 400)
})

test('a phone match sends the confirmation to the directory email', () => {
  equal(phoned.status, 204)
  equal(letters(k, 'ann@example.com')[1].subject, 'Contact')
})

let native = crypto.randomUUID(), children = crypto.randomUUID()
let born = crypto.randomUUID(), choices = crypto.randomUUID()
let tick = crypto.randomUUID(), text = crypto.randomUUID()
await agent.tool('graph_apply', {
  app,
  entities: [
    {
      entity: { eid: native },
      alias: { name: 'native' },
      form: { capacity: 1 },
    },
    {
      entity: { eid: children },
      question: {
        form: native,
        kind: 'repeat',
        label: 'Children',
        required: true,
      },
    },
    {
      entity: { eid: born },
      question: {
        form: native,
        kind: 'date',
        label: 'Born',
        within: children,
        required: true,
      },
    },
    {
      entity: { eid: choices },
      question: {
        form: native,
        kind: 'choices',
        label: 'Choices',
        choices: ['true'],
      },
    },
    {
      entity: { eid: tick },
      question: { form: native, kind: 'check', label: 'Tick' },
    },
    {
      entity: { eid: text },
      question: { form: native, kind: 'line', label: 'Text' },
    },
  ],
})
let nativePost = (fields: URLSearchParams, referer?: string) =>
  k.at(host, `/${app}/api/form/native`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
      ...referer ? { referer } : {},
    },
    body: fields.toString(),
  })
let referring = `https://${host}/${app}/join?sent=old&said=old#kids`
let unfilledNative = await nativePost(new URLSearchParams(), referring)
let fields = new URLSearchParams([
  [`${children}.1.${born}`, '2020-03-04'],
  [`${children}.0.${born}`, '2018-01-02'],
  [choices, 'true'],
  [tick, 'true'],
  [text, 'true'],
])
let takenNative = await nativePost(fields, referring)
let closedNative = await nativePost(fields, referring)
let awayNative = await nativePost(fields, 'https://elsewhere.example/away')
let bareNative = await nativePost(fields)
let invalidReferer = await nativePost(fields, 'invalid URL')
let missingNative = await k.at(host, `/${app}/api/form/missing`, {
  method: 'POST',
  body: '',
  headers: {
    'content-type': 'application/x-www-form-urlencoded',
    referer: referring,
  },
})
let nativeRows = (await agent.answer('graph_query', {
  app,
  query: `.registration.form=${native}&*`,
})).rows
let domain = `forms-${crypto.randomUUID()}.example.com`
await meta(k).apply([{
  hostname: { name: domain, serves: made.value?.eid, stage: 'active' },
}])
let domainPost = (referer?: string) =>
  k.at(domain, '/api/form/native', {
    method: 'POST',
    body: fields.toString(),
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      ...referer ? { referer } : {},
    },
  })
let domainNative = await domainPost(`https://${domain}/join?keep=yes#kids`)
let domainBare = await domainPost()

test('a native form post decodes controls and redirects back with scoped feedback', () => {
  let door = `https://${host}/${app}/api/form/native`
  for (
    let [r, result] of [
      [unfilledNative, { at: door, said: 'Answer every required question.' }],
      [takenNative, { at: door, sent: true }],
      [closedNative, { at: door, said: 'This form is closed or full.' }],
    ] as const
  ) {
    equal(r.status, 303)
    equal(r.headers.get('cache-control'), 'no-store')
    let to = new URL(r.headers.get('location')!)
    equal(JSON.parse(to.searchParams.get('yak-form')!), result)
    to.searchParams.delete('yak-form')
    equal(to.href, referring)
  }
  equal(nativeRows.length, 1)
  equal((nativeRows[0].registration as Comp).answers, {
    [children]: [{ [born]: '2018-01-02' }, { [born]: '2020-03-04' }],
    [choices]: ['true'],
    [tick]: true,
    [text]: 'true',
  })
})

test('native refusals return to the app root without a valid same-origin referrer', () => {
  for (let r of [awayNative, bareNative, invalidReferer]) {
    equal(r.status, 303)
    let to = new URL(r.headers.get('location')!)
    equal(to.origin + to.pathname, `https://${host}/${app}/`)
    equal(
      JSON.parse(to.searchParams.get('yak-form')!).said,
      'This form is closed or full.',
    )
  }
  equal(missingNative.status, 303)
  equal(
    JSON.parse(
      new URL(missingNative.headers.get('location')!)
        .searchParams.get('yak-form')!,
    ).said,
    'No such form.',
  )
})

test('native return addresses stay on the browser’s custom domain', () => {
  for (
    let [r, page] of [
      [domainNative, `https://${domain}/join?keep=yes#kids`],
      [domainBare, `https://${domain}/`],
    ] as const
  ) {
    equal(r.status, 303)
    let to = new URL(r.headers.get('location')!)
    equal(JSON.parse(to.searchParams.get('yak-form')!), {
      at: `https://${domain}/api/form/native`,
      said: 'This form is closed or full.',
    })
    to.searchParams.delete('yak-form')
    equal(to.href, page)
  }
})

// A public app reads to anyone, and a sign-up is still the app's own: only a
// principal holding a level on it reads one, through every read door.
let shown = `formspub${crypto.randomUUID().slice(0, 6)}`
await agent.answer('app_new', {
  slug: shown,
  title: 'Prayer',
  access: 'public',
})
await agent.tool('app_files', {
  app: shown,
  op: 'write',
  path: 'index.html',
  content: '<h1>Prayer</h1>',
})
await agent.tool('app_deploy', { app: shown })
let prayer = crypto.randomUUID(), request = crypto.randomUUID()
let reply = crypto.randomUUID(), team = crypto.randomUUID()
await agent.tool('graph_apply', {
  app: shown,
  entities: [
    { entity: { eid: team }, email: { address: 'team@example.com' } },
    {
      entity: { eid: prayer },
      alias: { name: 'pray' },
      form: { notify: [team] },
    },
    {
      entity: { eid: request },
      question: { form: prayer, kind: 'lines', label: 'Your request' },
    },
    {
      entity: { eid: reply },
      question: { form: prayer, kind: 'email', label: 'Email', order: 1 },
    },
  ],
})
let prayed = await k.at(host, `/${shown}/api/form/pray`, {
  method: 'POST',
  body: JSON.stringify({
    answers: {
      [request]: 'Heal my daughter Ruth',
      [reply]: 'ruth@example.com',
    },
  }),
})
await k.settled()
let stranger = await signIn(k)
let asked = async (q: string, cookie?: string, live = false) => {
  let search = new URLSearchParams({ q, ...live ? { live: '1' } : {} })
  let r = await k.at(host, `/${shown}/api/query?${search}`, {
    headers: cookie ? { cookie } : {},
  })
  return [r.status, await r.text()] as const
}

test('a public app keeps its sign-ups from visitors holding no level', async () => {
  equal(prayed.status, 204)
  for (let cookie of [undefined, stranger.cookie]) {
    for (let live of [false, true]) {
      for (let q of ['.registration', '.completed', `.refs=${prayer}`]) {
        let [status, text] = await asked(q, cookie, live)
        equal(status, 200, `${q} live=${live}: ${text}`)
        ok(!text.includes('registration'), `${q}: ${text}`)
      }
    }
    equal(await asked('.registration .count', cookie), [200, '{"count":0}'])
  }
})

test("a public app keeps its form's letters and the addresses they went to from visitors", async () => {
  equal(letters(k, 'ruth@example.com').length, 1)
  ok(
    letters(k, 'team@example.com')[0].body.includes('Heal my daughter Ruth'),
  )
  for (let cookie of [undefined, stranger.cookie]) {
    for (
      let q of [
        '.mail',
        '.form_mail',
        '.email.address=ruth@example.com',
        '.email.address=team@example.com',
      ]
    ) {
      equal(await asked(`${q} .count`, cookie), [200, '{"count":0}'], q)
    }
  }
  equal(await asked('.mail .count', owner.cookie), [200, '{"count":2}'])
})

test('a public app keeps the letters it writes itself from visitors', async () => {
  await agent.tool('graph_apply', {
    app: shown,
    entities: [{
      entity: { eid: crypto.randomUUID() },
      doc: { title: 'A new request', body: 'Ruth asked for prayer.' },
      mail: {},
      deliver: { to: team },
    }],
  })
  for (let cookie of [undefined, stranger.cookie]) {
    equal(await asked('.mail .count', cookie), [200, '{"count":0}'])
  }
  equal(await asked('.mail .count', owner.cookie), [200, '{"count":3}'])
})

test('a public app keeps its texts, sent or received, and who agreed to them from visitors', async () => {
  let ana = crypto.randomUUID()
  await agent.tool('graph_apply', {
    app: shown,
    entities: [
      {
        entity: { eid: ana },
        phone: { number: '+12695550142' },
        form_phone: { submitter: owner.person },
      },
      {
        entity: { eid: consentEid(ana) },
        sms_consent: { person: ana, consent: 'Text me about prayer.' },
      },
      {
        entity: { eid: crypto.randomUUID() },
        doc: { body: 'Ruth asked for prayer.' },
        text: { from: '+12695550142', to: '+12695550100' },
      },
      {
        entity: { eid: crypto.randomUUID() },
        doc: { body: 'We are praying.' },
        text: {},
        deliver: { to: ana },
      },
    ],
  })
  for (let cookie of [undefined, stranger.cookie]) {
    for (let q of ['.text', '.sms_consent', '.phone', '.form_phone']) {
      equal(await asked(`${q} .count`, cookie), [200, '{"count":0}'], q)
    }
  }
  equal(await asked('.phone .count', owner.cookie), [200, '{"count":1}'])
  equal(await asked('.text .count', owner.cookie), [200, '{"count":2}'])
  equal(await asked('.sms_consent .count', owner.cookie), [
    200,
    '{"count":1}',
  ])
})

test('a public app keeps the address its own letter is for from visitors, and shows the staff it lists', async () => {
  let staff = crypto.randomUUID()
  await agent.tool('graph_apply', {
    app: shown,
    entities: [
      {
        entity: { eid: staff },
        doc: { title: 'Pastor' },
        email: { address: 'pastor@example.com' },
      },
      {
        entity: { eid: crypto.randomUUID() },
        mail: {},
        deliver: { to: staff },
      },
    ],
  })
  for (let cookie of [undefined, stranger.cookie]) {
    equal(await asked('.email.address=team@example.com', cookie), [200, '[]'])
    equal(
      (await asked('.email.address=pastor@example.com .count', cookie))[1],
      '{"count":1}',
    )
  }
  equal(await asked('.recipient .count', owner.cookie), [200, '{"count":1}'])
})

test('a public app keeps the address a form notifies from visitors and shows its title, unless the app says the address is public', async () => {
  let [office, contact] = [crypto.randomUUID(), crypto.randomUUID()]
  await agent.tool('graph_apply', {
    app: shown,
    entities: [
      {
        entity: { eid: office },
        doc: { title: 'Notified office' },
        email: { address: 'office@example.com' },
      },
      {
        entity: { eid: contact },
        doc: { title: 'Front desk' },
        email: { address: 'desk@example.com', private: false },
      },
      {
        entity: { eid: crypto.randomUUID() },
        form: { notify: [office, contact] },
      },
    ],
  })
  let count = async (q: string, cookie?: string) =>
    (await asked(`${q} .count`, cookie))[1]
  for (let cookie of [undefined, stranger.cookie]) {
    equal(await count(`.entity.eid=${office}&.doc`, cookie), '{"count":1}')
    equal(await count(`.entity.eid=${office}&.email`, cookie), '{"count":0}')
    equal(await count('.email.address=desk@example.com', cookie), '{"count":1}')
    let row = (await asked(`.entity.eid=${office}&*`, cookie))[1]
    equal(row.includes('office@example.com'), false)
  }
  equal(
    await count('.email.address=office@example.com', owner.cookie),
    '{"count":1}',
  )
})

// A stranger at a private published app is served its sample
// (@yaks/visits/visits), and still meets the app's own forms at its form
// door.
let gallery = `formsdemo${crypto.randomUUID().slice(0, 6)}`
await agent.answer('app_new', {
  slug: gallery,
  title: 'Directory',
  access: 'private',
})
await agent.tool('app_files', {
  app: gallery,
  files: [
    { path: 'index.html', content: '<h1>Directory</h1>' },
    {
      path: 'seed.json',
      content: JSON.stringify([{
        entity: { eid: '$a' },
        doc: { title: 'Sample' },
      }]),
    },
  ],
})
await agent.tool('app_deploy', { app: gallery })
let welcome = crypto.randomUUID(), named = crypto.randomUUID()
await agent.tool('graph_apply', {
  app: gallery,
  entities: [
    { entity: { eid: welcome }, alias: { name: 'contact' }, form: {} },
    {
      entity: { eid: named },
      question: { form: welcome, kind: 'line', label: 'Name' },
    },
  ],
})
await agent.tool('app_publish', { app: gallery, name: gallery })
let visitor = await signIn(k)
let visits = await Promise.all(
  [undefined, visitor.cookie].flatMap((cookie) =>
    ['contact', welcome].map(async (name) => {
      let r = await k.at(host, `/${gallery}/api/form/${name}`, {
        headers: cookie ? { cookie } : {},
      })
      return [r.status, r.ok ? (await r.json()).entity.eid : await r.text()]
    })
  ),
)
let signed = await k.at(host, `/${gallery}/api/form/contact`, {
  method: 'POST',
  headers: { cookie: visitor.cookie },
  body: JSON.stringify({ answers: { [named]: 'Ruth' } }),
})
let page = await k.at(host, `/${gallery}/form/contact`, {
  headers: { cookie: visitor.cookie },
})
await k.settled()

test("a stranger at a published app's sample meets the app's own forms", async () => {
  equal(visits, Array(4).fill([200, welcome]))
  equal(page.status, 200)
  ok((await page.text()).includes('Directory'))
  equal(signed.status, 204)
  let rows = (await agent.answer('graph_query', {
    app: gallery,
    query: `.registration.form=${welcome}`,
  })).rows
  equal(rows.map((r) => (r.registration as Comp).answers), [{
    [named]: 'Ruth',
  }])
})

test('the app owner reads the sign-ups of a public app', async () => {
  for (let live of [false, true]) {
    let [status, text] = await asked('.registration', owner.cookie, live)
    equal(status, 200)
    ok(text.includes('Heal my daughter Ruth'), text)
  }
  equal(
    await asked('.registration .count', owner.cookie),
    [200, '{"count":1}'],
  )
  let rows = (await agent.answer('graph_query', {
    app: shown,
    query: '.registration',
  })).rows
  equal(rows.length, 1)
})

let portfolio = crypto.randomUUID(), resumes = crypto.randomUUID()
let resume = crypto.randomUUID(), elsewhere = crypto.randomUUID()
let filesClosed = crypto.randomUUID()
await agent.tool('graph_apply', {
  app: gallery,
  entities: [
    { entity: { eid: portfolio }, alias: { name: 'portfolio' }, form: {} },
    { entity: { eid: elsewhere }, form: {} },
    { entity: { eid: filesClosed }, form: { closes: '2000-01-01T00:00:00Z' } },
    {
      entity: { eid: resumes },
      question: {
        form: portfolio,
        kind: 'repeat',
        label: 'Person',
        required: true,
      },
    },
    {
      entity: { eid: resume },
      question: {
        form: portfolio,
        within: resumes,
        kind: 'file',
        label: 'Resume',
        required: true,
      },
    },
  ],
})
let uploadFile = (name = 'portfolio', q = resume) =>
  k.at(
    host,
    `/${gallery}/api/blob?${new URLSearchParams({ form: name, question: q })}`,
    {
      method: 'POST',
      headers: { 'content-type': 'text/plain', 'x-yak-name': 'resume.txt' },
      body: 'Resume contents',
    },
  )
let fileSent = await uploadFile()
let fileAnswer = fileSent.ok ? await fileSent.json() : await fileSent.text()
let submitFile = (ref: unknown) =>
  k.at(host, `/${gallery}/api/form/portfolio`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      answers: { [resumes]: [{ [resume]: ref }, { [resume]: ref }] },
    }),
  })
let fileTaken = await submitFile(fileAnswer.eid)
let nonexistentFile = await submitFile('0'.repeat(64))
let malformedFile = await submitFile({ name: 'not uploaded' })
let foreignQuestion = await uploadFile(elsewhere)
let wrongQuestion = await uploadFile('portfolio', named)
let closedUpload = await uploadFile(filesClosed)
await k.settled()

let fileStatus = [fileTaken.status, await fileTaken.text()]
let fileRows = (await agent.answer('graph_query', {
  app: gallery,
  query: `.registration.form=${portfolio}`,
})).rows
let fileBlobs = (await agent.answer('graph_query', {
  app: gallery,
  query: `.entity.eid=${fileAnswer.eid}&.blob`,
})).rows
let fileRead = await k.at(host, `/${gallery}/api/blob/${fileAnswer.eid}`)
let fileGraph = await k.at(host, `/${gallery}/api/query?q=.registration`)
let fileGraphText = await fileGraph.text()

test('a signed-out visitor uploads to a private published form and submits the same file twice', () => {
  equal(fileSent.status, 200, JSON.stringify(fileAnswer))
  equal(fileStatus, [204, ''])
  equal(fileRows.map((r) => (r.registration as Comp).answers), [{
    [resumes]: [{ [resume]: fileAnswer.eid }, { [resume]: fileAnswer.eid }],
  }])
  equal(fileBlobs.length, 1)
  ok(fileRead.status >= 400)
  ok(!fileGraphText.includes(fileAnswer.eid))
})

test('file submissions require uploaded references and uploads require the form’s file question', () => {
  equal(nonexistentFile.status, 400)
  equal(malformedFile.status, 400)
  equal(foreignQuestion.status, 400)
  equal(wrongQuestion.status, 400)
  equal(closedUpload.status, 400)
})

// A large file goes up in parts, each sent where the form's question takes it.
let large = new TextEncoder().encode('A book of many pages')
let largeSha = await addressOf(large)
let inParts = (suffix: string, init: RequestInit, q: string = resume) =>
  k.at(
    host,
    `/${gallery}/api/blob/${largeSha}${suffix}?${new URLSearchParams({
      form: 'portfolio',
      question: q,
    })}`,
    init,
  )
let begin = () =>
  inParts('', {
    method: 'POST',
    body: JSON.stringify({ bytes: large.length, name: 'book.pdf' }),
  })
let partsBegun = await begin()
let partsNeed = (await partsBegun.json()).need
let part = (q: string) =>
  inParts('/1', {
    method: 'PUT',
    headers: {
      'x-yak-state': START,
      'content-length': String(large.length),
    },
    body: large,
  }, q)
let partElsewhere = await part(named)
let partSent = await part(resume)
let partsDone = await begin()
let partsFile = await partsDone.json()
let partsRead = await inParts('', {})

test('a signed-out visitor sends a form’s large file in parts, only to its file question', () => {
  equal([partsBegun.status, partsNeed], [200, [1]])
  equal([partElsewhere.status, partSent.status], [400, 200])
  equal([partsDone.status, partsFile.eid, partsFile.bytes], [
    200,
    largeSha,
    large.length,
  ])
  ok(partsRead.status >= 400)
})

// A sign-up the door takes for a bot's: kept, held, and quiet until accepted.
let visit = crypto.randomUUID(), visitMail = crypto.randomUUID()
let visitName = crypto.randomUUID(), office = crypto.randomUUID()
await agent.tool('graph_apply', {
  app,
  entities: [
    { entity: { eid: office }, email: { address: 'office@example.com' } },
    {
      entity: { eid: visit },
      alias: { name: 'visit' },
      form: { capacity: 1, notify: [office] },
      doc: { title: 'Visit' },
    },
    {
      entity: { eid: visitName },
      question: {
        form: visit,
        kind: 'line',
        label: 'Name',
        required: true,
        fills: 'individual.first',
      },
    },
    {
      entity: { eid: visitMail },
      question: {
        form: visit,
        kind: 'email',
        label: 'Email',
        fills: 'individual.email',
      },
    },
  ],
})
let screen = (answers: object, signs: object) =>
  k.at(host, `/${app}/api/form/visit`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ answers, signs }),
  })
let trapped = await screen(
  { [visitName]: 'Spam', [visitMail]: 'trap@example.com' },
  { trap: 'https://spam.example', took: 9000 },
)
let hasty = await screen(
  { [visitName]: 'Hasty', [visitMail]: 'quick@example.com' },
  { trap: '', took: 300 },
)
let unanswered = await screen({}, { trap: 'x' })
let trappedNative = await k.at(host, `/${app}/api/form/visit`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ [visitName]: 'Plain', 'yak-trap': 'hi' }),
})
await k.settled()
let heldRows = (await agent.answer('graph_query', {
  app,
  query: `.registration.form=${visit}&*`,
})).rows
let guestsHeld = (await agent.answer('graph_query', {
  app,
  query: '.individual.status=guest&.individual.first~=Hasty',
})).rows
let quiet = letters(k, 'office@example.com').length
let hastyRow = heldRows.find((r) =>
  ((r.registration as Comp).answers as Comp)[visitName] == 'Hasty'
)!
await agent.tool('graph_apply', {
  app,
  entities: [{
    entity: { eid: hastyRow.entity.eid },
    held: null,
    completed: {},
  }],
})
await k.settled()
let guestsAccepted = (await agent.answer('graph_query', {
  app,
  query: '.individual.status=guest&.individual.first~=Hasty',
})).rows

test('a sign-up taken for a bot’s is kept and held, and sends nothing', () => {
  equal(
    [trapped, hasty, trappedNative].map((r) => r.status),
    [204, 204, 303],
  )
  equal(unanswered.status, 400)
  equal(
    heldRows.map((r) => [
      ((r.registration as Comp).answers as Comp)[visitName],
      (r.registration as Comp).status,
      (r.held as Comp)?.why,
      !!(r.held as Comp)?.at,
      !!r.completed,
    ]).sort(),
    [
      ['Hasty', 'held', 'quick', true, false],
      ['Plain', 'held', 'trap', true, false],
      ['Spam', 'held', 'trap', true, false],
    ],
  )
  equal(quiet, 0)
  equal(letters(k, 'trap@example.com').length, 0)
  equal(guestsHeld.length, 0)
})

test('accepting a held sign-up sends its letters and fills the directory', () => {
  equal(letters(k, 'office@example.com').length, 1)
  equal(letters(k, 'quick@example.com').length, 1)
  equal(letters(k, 'trap@example.com').length, 0)
  equal(guestsAccepted.length, 1)
})
