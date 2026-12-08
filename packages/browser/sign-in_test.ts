import type { Page } from '@cloudflare/puppeteer'
import { equal, test } from '@yaks/testing'
import { signIn, verify } from './sign-in.ts'
import type { Login, SignInSite } from './site.ts'

let site = {
  origin: 'https://test.example',
  pages: ['/'],
  login: {
    path: '/login',
    form: '#login',
    submit: '/login',
    username: '#username',
    password: '#password',
    button: '#submit',
  },
  signedIn: { path: '/account', marker: 'h1', cookies: [] },
} satisfies SignInSite

let submitOf = (
  result:
    | 401
    | 'signed-in'
    | 'challenge'
    | 'cors'
    | 'edge'
    | 'network'
    | 'timeout',
  site: SignInSite,
  invalid?: Partial<ValidityState>,
) => {
  let steps: string[] = []
  let focused = ''
  let reports: string[] = []
  let events = new Map<string, (event: Record<string, unknown>) => void>()
  let ready = Promise.withResolvers<'signed-in' | 'challenge'>()
  let emit = (name: string, event: Record<string, unknown>) =>
    events.get('Network.' + name)?.({ requestId: 'login', ...event })
  let button = {
    evaluate: (
      read: (el: unknown, login: Login) => unknown,
      login: Login,
    ) =>
      Promise.resolve(read({
        form: {
          querySelector: (selector: string) =>
            selector == site.login.username && invalid
              ? { type: 'email', validity: invalid }
              : { validity: { valid: true } },
          matches: () => !!invalid,
        },
      }, login)),
    click: () => {
      steps.push('click')
      emit('requestWillBeSent', {
        request: {
          url: site.login.endpoint ?? site.origin + site.login.submit,
          method: 'POST',
        },
      })
      if (result == 'signed-in' || result == 'challenge') {
        ready.resolve(result)
      } else {
        if (result == 'cors') {
          emit('loadingFailed', {
            corsErrorStatus: { corsError: 'MissingAllowOriginHeader' },
            errorText: 'net::ERR_FAILED',
          })
        } else if (result == 'edge' || result == 'network') {
          if (result == 'edge') {
            emit('responseReceivedExtraInfo', { statusCode: 403 })
          }
          emit('loadingFailed', { errorText: 'net::ERR_FAILED' })
        } else if (result != 'timeout') {
          emit('responseReceived', { response: { status: result } })
        }
        let expired = new Error('No completed sign-in')
        expired.name = 'TimeoutError'
        ready.reject(expired)
      }
      return Promise.resolve()
    },
  }
  let form = {
    evaluate: (
      _read: unknown,
      _login: Login,
      _at: string,
      _submit: string,
      focus?: 'username' | 'password',
    ) => {
      if (focus) focused = site.login[focus]
      return Promise.resolve(true)
    },
    $: () => Promise.resolve(button),
  }
  let page = {
    url: () => site.origin + site.login.path,
    keyboard: {
      sendCharacter: (text: string) => {
        steps.push(focused + '=' + text)
        return Promise.resolve()
      },
    },
    evaluate: () => Promise.resolve(false),
    waitForSelector: () => Promise.resolve(form),
    createCDPSession: () =>
      Promise.resolve({
        on: (name: string, receive: (event: Record<string, unknown>) => void) =>
          events.set(name, receive),
        send: () => Promise.resolve(),
        detach: () => Promise.resolve(events.clear()),
      }),
    waitForFunction: async () => {
      steps.push('wait')
      let state = await ready.promise
      return {
        jsonValue: () => Promise.resolve(state),
        dispose: () => Promise.resolve(),
      }
    },
  } as unknown as Page
  let run = () =>
    signIn(
      page,
      site,
      () =>
        Promise.resolve({
          username: 'fixture-user',
          password: 'fixture-password',
        }),
      (enabled) => steps.push(enabled ? 'allow' : 'disallow'),
      (stage) => reports.push(stage),
      10,
    )
  return { run, steps, reports }
}

test('the sign-in waits before clicking the page button and returns private verification', async () => {
  let { run, steps } = submitOf('challenge', site)
  equal(await run(), 'challenge')
  equal(steps, [
    '#username=fixture-user',
    '#password=fixture-password',
    'wait',
    'allow',
    'click',
    'disallow',
  ])
})

test('a native form rejection asks for corrected credentials without a tracker bug', async () => {
  let { run, reports } = submitOf(401, site)
  let result = await run()
  equal(
    typeof result == 'object' && result.next == 'connection',
    true,
  )
  equal(reports, [])
})

test('a sign-in that gets no reply can be completed in private takeover', async () => {
  let { run, reports } = submitOf('timeout', site)
  equal(await run(), 'challenge')
  equal(reports, ['submitting the website sign-in form'])
})

for (let block of ['cors', 'edge'] as const) {
  test(`a scripted form blocked by ${block} tells the caller to sign in directly without a tracker bug`, async () => {
    let scripted = {
      ...site,
      login: { ...site.login, endpoint: 'https://api.test.example/auth' },
    }
    let { run, reports } = submitOf(block, scripted)
    let result = await run()
    equal(
      typeof result == 'object' &&
        result.failed.includes('blocks automated sign-in') &&
        result.failed.includes(site.origin),
      true,
    )
    equal(reports, [])
  })
}

test('a sign-in network failure without evidence of a website block reaches the tracker', async () => {
  let { run, reports } = submitOf('network', site)
  let result = await run()
  equal(typeof result == 'object' && result.next == 'connection', true)
  equal(reports, ['posting the website sign-in form: POST net::ERR_FAILED'])
})

test('a saved username rejected by email validation is diagnosed before submission', async () => {
  let { run, steps, reports } = submitOf(401, site, { typeMismatch: true })
  let result = await run()
  equal(typeof result == 'object' && result.next, 'connection')
  equal(
    typeof result == 'object' && result.failed.includes('email address'),
    true,
  )
  equal(steps.includes('click'), false)
  equal(reports, [])
})

test('a required field outside the saved credentials leaves the run open for takeover', async () => {
  let { run, steps, reports } = submitOf(401, site, { valid: true })
  equal(await run(), 'challenge')
  equal(steps.includes('click'), false)
  equal(reports, [])
})

// A page at the verification step: its code field, and whether sending the
// code signs in.
let verifying = (accepted: boolean, field = true) => {
  let steps: string[] = []
  let input = {
    evaluate: () => Promise.resolve(steps.push('clear')),
    focus: () => Promise.resolve(steps.push('focus')),
  }
  let page = {
    waitForSelector: (selector: string) => {
      steps.push('find ' + selector)
      return Promise.resolve(field ? input : null)
    },
    keyboard: {
      sendCharacter: (text: string) =>
        Promise.resolve(steps.push('type ' + text)),
      press: (key: string) => Promise.resolve(steps.push('press ' + key)),
    },
    $: (selector: string) =>
      Promise.resolve(steps.push('button ' + selector) && null),
    waitForFunction: () => {
      if (accepted) return Promise.resolve({ dispose: () => Promise.resolve() })
      let expired = new Error('Still verifying')
      expired.name = 'TimeoutError'
      return Promise.reject(expired)
    },
  } as unknown as Page
  return { page, steps }
}

test('a code is typed into the verification field and sent, signing in when the site accepts it', async () => {
  let { page, steps } = verifying(true)
  let sending: boolean[] = []
  let enrolled = {
    ...site,
    challenge: { path: '/verify', submit: '/verify', field: '#code' },
  }
  equal(
    await verify(page, enrolled, '123456', (on) => sending.push(on), 10),
    'signed-in',
  )
  equal(steps, ['find #code', 'clear', 'focus', 'type 123456', 'press Enter'])
  equal(sending, [true, false])
})

test('a code the site does not accept leaves the step waiting, and no field asks for takeover', async () => {
  equal(
    await verify(verifying(false).page, site, '1', () => {}, 10),
    'challenge',
  )
  let { page, steps } = verifying(true, false)
  equal(await verify(page, site, '1', () => {}, 10), {
    failed:
      'The website shows no field for a verification code. Ask the person to take over and finish verifying.',
    next: 'verify',
  })
  equal(steps, ['find input[autocomplete~="one-time-code"]'])
})
