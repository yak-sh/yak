import { clock, equal, test, throws } from '@yaks/testing'
import {
  BrowserActionError,
  browserRun,
  type Driver,
  type Frame,
  type Viewer,
} from './mod.ts'
import {
  credentialHosts,
  readable,
  requestAllowed,
  returning,
  type Site,
  siteOf,
} from './site.ts'

let site = {
  origin: 'https://test.example',
  dependencies: ['https://assets.example'],
  pages: ['/'],
  login: {
    path: '/login',
    submit: '/login',
    form: '#login',
    username: '#username',
    password: '#password',
    button: '#submit',
  },
  challenge: { path: '/challenge', submit: '/challenge' },
  signedIn: { path: '/inside', marker: 'h1', cookies: ['session'] },
} satisfies Site

test('site policy limits top-level form submissions and isolates dependencies', () => {
  let ask = (url: string, method = 'POST', top = true, navigation = true) =>
    requestAllowed(site, url, method, top, navigation)
  equal([
    ask('https://test.example/login'),
    ask('http://test.example/login'),
    ask('https://test.example:444/login'),
    ask('https://user@test.example/login'),
    ask('https://test.example/login?unexpected'),
    ask('https://test.example/different'),
    ask('https://test.example.evil/login'),
    ask('https://test.example/login', 'POST', false, true),
    ask('https://assets.example/script.js', 'GET', false, false),
    ask('https://assets.example/login'),
  ], [true, false, false, false, false, false, false, false, true, false])
})

test('a scripted sign-in can submit only to its enrolled endpoints while filling', () => {
  let endpoint = 'https://assets.example/oauth/token'
  let url = endpoint + '/activate'
  let enrolled = {
    ...site,
    login: {
      ...site.login,
      endpoint,
      follow: { url, method: 'PATCH' as const },
    },
  }
  equal([
    requestAllowed(enrolled, endpoint, 'POST', false, false),
    requestAllowed(enrolled, endpoint, 'POST', false, false, true),
    requestAllowed(
      enrolled,
      endpoint + '?next=elsewhere',
      'POST',
      false,
      false,
      true,
    ),
    requestAllowed(enrolled, endpoint, 'OPTIONS', false, false, true),
    requestAllowed(enrolled, endpoint, 'POST', false, true, true),
    requestAllowed(
      enrolled,
      'https://test.example/login',
      'POST',
      true,
      true,
      true,
    ),
    requestAllowed(
      enrolled,
      'https://test.example/challenge',
      'POST',
      true,
      true,
    ),
    requestAllowed(enrolled, url, 'PATCH', false, false, true),
    requestAllowed(enrolled, url, 'OPTIONS', false, false, true),
    requestAllowed(enrolled, url, 'PATCH', false, false),
    requestAllowed(enrolled, url, 'POST', false, false, true),
    requestAllowed(
      enrolled,
      url + '?next=elsewhere',
      'PATCH',
      false,
      false,
      true,
    ),
  ], [
    false,
    true,
    false,
    true,
    false,
    false,
    true,
    true,
    true,
    false,
    false,
    false,
  ])
})

test('a site allows only the writes, frames, queries and returns it names', async () => {
  let captcha = 'https://captcha.example'
  let named = siteOf({
    ...site,
    dependencies: [captcha],
    pages: ['/', '/authorize?*', '/login?*'],
    writes: [
      'POST https://test.example/api/servers',
      `POST ${captcha}/check/*`,
      'POST https://test.example/consent',
    ],
    frames: [captcha],
    returns: ['https://client.example/callback'],
  })
  let ask = (url: string, method: string, top = false, navigation = false) =>
    requestAllowed(named, url, method, top, navigation)
  let own = 'https://test.example'
  equal([
    ask(own + '/api/servers', 'POST'),
    ask(own + '/api/servers?v=1', 'OPTIONS'),
    ask(captcha + '/check/7', 'POST'),
    ask(captcha + '/frame', 'GET', false, true),
    ask(own + '/consent', 'POST', true, true),
    ask(own + '/authorize?client_id=7', 'GET', true, true),
  ], Array(6).fill(true))
  equal([
    ask(own + '/api/servers', 'DELETE'),
    ask(own + '/api/servers/7', 'POST'),
    ask('https://evil.example/api/servers', 'POST'),
    ask('https://user@test.example/api/servers', 'POST'),
    ask('https://evil.example/frame', 'GET', false, true),
    ask(captcha + '/check/7', 'POST', true, true),
    ask(own + '/?client_id=7', 'GET', true, true),
    ask('https://client.example/callback?code=1', 'GET', true, true),
  ], Array(8).fill(false))
  equal(
    ['/authorize?client_id=7', '/login?next=1'].map((p) =>
      readable(named, own + p)
    ),
    [true, false],
  )
  equal(
    [
      'https://client.example/callback?code=1',
      'https://client.example/other?code=1',
      'https://client.example.evil/callback',
    ].map((url) => returning(named, url)),
    [true, false, false],
  )
  equal(credentialHosts(named), ['test.example'])
  await throws(() =>
    siteOf({ ...site, writes: ['POST https://evil.example/api'] })
  )
  await throws(() => siteOf({ ...site, writes: ['GET https://test.example/'] }))
})

let observed = { text: 'Welcome back', targets: [], tabs: [], dialog: false }

let fixture = () => {
  let subscribers = new Set<(frame: Frame) => void>()
  let time = clock()
  let verified = false
  let driver: Driver = {
    act: () => Promise.resolve(observed),
    signIn: async (find) => {
      await find()
      return 'challenge'
    },
    clean: () => Promise.resolve(verified ? { cookies: [] } : undefined),
    restore: () => Promise.resolve(false),
    verify: (code) => {
      verified = code == '123456'
      return Promise.resolve(verified ? 'signed-in' : 'challenge')
    },
    input: () => {
      verified = true
      return Promise.resolve()
    },
    watch: (frame) => {
      subscribers.add(frame)
      return Promise.resolve(() => {
        subscribers.delete(frame)
        return Promise.resolve()
      })
    },
    close: () => Promise.resolve(),
  }
  let frame = () =>
    subscribers.forEach((send) =>
      send({ jpeg: new Uint8Array(1), width: 1, height: 1 })
    )
  let watch = () => {
    let seen = 0
    let view: Viewer = {
      status: () => {},
      frame: () => {
        seen++
      },
    }
    return { view, seen: () => seen }
  }
  let open = () =>
    browserRun(driver, {
      credential: () =>
        Promise.resolve({ username: 'user', password: 'secret' }),
      report: (stage) => {
        throw new Error(stage)
      },
      time,
    })
  return { open, driver, frame, watch, time }
}

test('a replaced session asks the agent to observe before taking another action', async () => {
  let { open, driver } = fixture()
  let replace = true
  driver.maintain = () => {
    let replaced = replace
    replace = false
    return Promise.resolve(replaced)
  }
  let run = open()
  await run.maintain()
  await throws(() => run.act({ kind: 'click', target: 1 }), 'Observe the page')
  equal(await run.act({ kind: 'observe' }), observed)
  equal(await run.act({ kind: 'click', target: 1 }), observed)
})

test('a browser replaced during sign-in signs in again before answering the caller', async () => {
  let { open, driver } = fixture()
  let disconnect = new Error('Target closed')
  let submitted = 0
  driver.signIn = () =>
    ++submitted == 1 ? Promise.reject(disconnect) : Promise.resolve('challenge')
  driver.maintain = (_, failed) => Promise.resolve(failed === disconnect)
  let run = open()
  equal(await run.signIn(), 'challenge')
  equal(submitted, 2)
  await throws(() => run.act({ kind: 'observe' }), 'Waiting for verification')
})

test('a failed action is reported once and answered as a refusal to restart', async () => {
  let { driver, time } = fixture()
  let failure = new Error('Target closed')
  let reports: unknown[] = []
  driver.act = () => Promise.reject(failure)
  let run = browserRun(driver, {
    credential: () => Promise.resolve(undefined),
    report: (_, error) => reports.push(error),
    time,
  })
  let refusal = await run.act({ kind: 'click', target: 1 }).catch((e) => e)
  equal([refusal instanceof BrowserActionError, refusal.next], [
    true,
    'restart',
  ])
  equal([reports, run.mode], [[failure], 'closed'])
})

test('only the controller sees a challenge and the agent resumes on a fresh safe page', async () => {
  let { open, frame, watch } = fixture()
  let run = open()
  let one = watch()
  let two = watch()
  await run.join('one', one.view)
  await run.join('two', two.view)
  frame()
  equal([one.seen(), two.seen()], [1, 1])
  equal(await run.signIn(), 'challenge')
  frame()
  equal([one.seen(), two.seen()], [1, 1])
  await throws(() => run.act({ kind: 'observe' }), 'Waiting for verification')
  equal(await run.take('one'), true)
  equal(await run.take('two'), false)
  frame()
  equal([one.seen(), two.seen()], [2, 1])
  equal(await run.handBack('one'), false)
  equal(await run.input('two', { kind: 'text', text: '123456' }), false)
  equal(await run.input('one', { kind: 'text', text: '123456' }), true)
  equal(await run.handBack('one'), true)
  equal(await run.act({ kind: 'observe' }), observed)
  equal(await run.input('one', { kind: 'key', key: 'Enter' }), false)
  await run.close()
})

test('an emailed or texted code the agent sends finishes the verification step', async () => {
  let { open } = fixture()
  let run = open()
  await throws(() => run.verify('123456'), 'No verification step is waiting')
  equal(await run.signIn(), 'challenge')
  equal(await run.verify('000000'), 'challenge')
  equal(await run.verify('123456'), 'agent')
  equal(await run.act({ kind: 'observe' }), observed)
  await run.close()
})

test('takeover waits for the already running action and blocks later ones', async () => {
  let { open, driver, watch } = fixture()
  let entered = Promise.withResolvers<void>()
  let result = Promise.withResolvers<typeof observed>()
  driver.act = () => {
    entered.resolve()
    return result.promise
  }
  let run = open()
  await run.join('viewer', watch().view)
  let earlier = run.act({ kind: 'observe' })
  await entered.promise
  let take = run.take('viewer')
  let later = throws(() => run.act({ kind: 'observe' }), 'Under human control')
  result.resolve(observed)
  equal(await earlier, observed)
  equal(await take, true)
  await later
  await run.close()
})

test('a control disconnect closes after the reconnect window', async () => {
  let { open, time, watch } = fixture()
  let run = open()
  await run.join('viewer', watch().view)
  await run.take('viewer')
  await run.leave('viewer')
  await time.advance(19_999)
  equal(run.mode, 'person')
  await time.advance(1)
  equal(run.mode, 'closed')
})

test('code can attach only to a session it acquired', async () => {
  let { scriptBrowser } = await import('./script.ts')
  let visited: string[] = []
  let fetch = (req: Request) => {
    visited.push(new URL(req.url).pathname)
    return Promise.resolve(Response.json({ sessionId: 'own' }))
  }
  let scoped = (scope: string) => ({
    issue: (id: string) => Promise.resolve(scope + '.' + id),
    open: (ref: string) =>
      Promise.resolve(
        ref.startsWith(scope + '.') ? ref.slice(scope.length + 1) : undefined,
      ),
  })
  let script = () => scriptBrowser(fetch, scoped('first'))
  let other = scriptBrowser(fetch, scoped('second'))
  let base = 'https://fake.host/v1/devtools/browser'
  let connect = (id: string) =>
    new Request(base + '/' + id, { headers: { upgrade: 'websocket' } })
  equal((await script()(connect('own'))).status, 404)
  let issued = await script()(new Request(base, { method: 'POST' }))
  let { sessionId } = await issued.json()
  equal(sessionId, 'first.own')
  equal((await script()(connect(sessionId))).status, 200)
  equal(visited, ['/v1/devtools/browser', '/v1/devtools/browser/own'])
  equal((await other(connect(sessionId))).status, 404)
  equal((await script()(connect('managed'))).status, 404)
  equal(
    (await script()(new Request('https://fake.host/v1/sessions'))).status,
    404,
  )
})
