import type { ElementHandle, Page } from '@cloudflare/puppeteer'
import type { Driver, SignIn } from './mod.ts'
import type { SignInSite as Site } from './site.ts'

let address = (site: Site, path: string) => new URL(path, site.origin).href

let approved = (
  form: ElementHandle<Element>,
  site: Site,
  focus?: 'username' | 'password',
) =>
  form.evaluate(
    (root, login, locationOf, submit, focus) => {
      let user = root.querySelector(login.username)
      let pass = root.querySelector(login.password)
      let button = root.querySelector(login.button)
      if (
        !(location.href == locationOf && root.isConnected &&
          root instanceof HTMLFormElement &&
          user instanceof HTMLInputElement &&
          ['text', 'email'].includes(user.type) &&
          pass instanceof HTMLInputElement && pass.type == 'password' &&
          (button instanceof HTMLButtonElement ||
            button instanceof HTMLInputElement) &&
          button.type == 'submit' && user.form === root && pass.form === root &&
          button.form === root &&
          !user.matches(':disabled, [readonly]') &&
          !pass.matches(':disabled, [readonly]') &&
          !button.matches(
            ':disabled, [formaction], [formmethod], [formtarget]',
          ) &&
          // A scripted form may declare the native POST it replaces, which the
          // request policy refuses while an endpoint is enrolled.
          (root.action == submit && root.method == 'post' ||
            !!login.endpoint && !root.getAttribute('action') &&
              root.method == 'get') &&
          (!root.target || root.target == '_self'))
      ) return false
      if (!focus) return true
      let field = focus == 'username' ? user : pass
      field.focus()
      return document.activeElement === field
    },
    site.login,
    address(site, site.login.path),
    address(site, site.login.submit),
    focus,
  )

let outcomeAt = (site: Site) => ({
  login: address(site, site.login.path),
  account: address(site, site.signedIn.path),
  signedIn: site.signedIn.marker,
  challenge: site.challenge && address(site, site.challenge.path),
  marker: site.challenge?.marker,
})

let outcome = ({
  login,
  account,
  signedIn,
  challenge,
  marker,
}: ReturnType<typeof outcomeAt>): 'signed-in' | 'challenge' | false => {
  if (location.href == account && document.querySelector(signedIn)) {
    return 'signed-in'
  }
  if (location.href == challenge && !marker) return 'challenge'
  if (location.href != login && location.href != challenge) return false
  let verification = document.querySelectorAll(
    marker ?? 'input[autocomplete~="one-time-code"]',
  )
  return [...verification].some((el) =>
      el.getClientRects().length && getComputedStyle(el).visibility == 'visible'
    )
    ? 'challenge'
    : false
}

let before = async <T>(work: Promise<T>): Promise<T | undefined> => {
  try {
    return await work
  } catch (error) {
    if (!(error instanceof Error && error.name == 'TimeoutError')) throw error
  }
}

type Reply = { status?: number; failure?: string; cors?: boolean }

let track = async (page: Page, site: Site, reply: Reply) => {
  let net = await page.createCDPSession()
  let requests = new Map<string, string>()
  let endpoint = site.login.endpoint ?? address(site, site.login.submit)
  let follow = site.login.follow
  net.on('Network.requestWillBeSent', ({ requestId, request }) => {
    let { url, method } = request
    if (
      (url == endpoint && (method == 'POST' || method == 'OPTIONS')) ||
      (follow && url == follow.url &&
        (method == follow.method || method == 'OPTIONS'))
    ) requests.set(requestId, method)
    else requests.delete(requestId)
  })
  net.on('Network.responseReceived', ({ requestId, response }) => {
    let method = requests.get(requestId)
    if (method && method != 'OPTIONS') reply.status = response.status
  })
  // Chromium can withhold responseReceived when CORS blocks the response.
  net.on('Network.responseReceivedExtraInfo', ({ requestId, statusCode }) => {
    if (!requests.has(requestId)) return
    if (statusCode == 403 || requests.get(requestId) != 'OPTIONS') {
      reply.status = statusCode
    }
  })
  net.on('Network.loadingFailed', (failure) => {
    let method = requests.get(failure.requestId)
    if (!method) return
    let { corsErrorStatus, blockedReason, errorText } = failure
    reply.cors ||= !!corsErrorStatus
    let reason = corsErrorStatus?.corsError ?? blockedReason ??
      (/^net::ERR_[A-Z0-9_]+$/.test(errorText) ? errorText : undefined)
    if (reason) reply.failure = `${method} ${reason}`
  })
  // The tracker receives only protocol error names and status codes.
  await net.send('Network.enable', { maxPostDataSize: 0 })
  return net
}

let failed = (
  site: Site,
  reply: Reply,
  report: (stage: string) => void,
): SignIn => {
  if (reply.cors || reply.failure && reply.status == 403) {
    return {
      failed:
        `The website blocks automated sign-in from the hosted browser. Ask the person to sign in directly at ${site.origin} and share the information needed for this task.`,
    }
  }
  if (
    !reply.failure &&
    (reply.status == 400 || reply.status == 401 || reply.status == 403)
  ) {
    return {
      failed: 'The website refused the saved sign-in.',
      next: 'connection',
      // A 403 may be the site turning the browser away, not the password.
      ...reply.status == 403 ? {} : { refused: true },
    }
  }
  report(
    reply.failure
      ? `posting the website sign-in form: ${reply.failure}`
      : reply.status == null
      ? 'submitting the website sign-in form'
      : `waiting for the website to finish signing in after HTTP ${reply.status}`,
  )
  if (!reply.failure && (reply.status == null || reply.status < 400)) {
    return 'challenge'
  }
  return {
    failed: 'The website did not finish signing in.',
    next: 'connection',
  }
}

let submit = async (
  page: Page,
  site: Site,
  button: ElementHandle<Element>,
  submitting: (allowed: boolean) => void,
  report: (stage: string) => void,
  timeout: number,
): Promise<SignIn> => {
  let reply: Reply = {}
  let net = await track(page, site, reply)
  let stop = new AbortController()
  try {
    // A site's click can replace the document or just update the current one.
    let waiting = before(page.waitForFunction(
      outcome,
      { timeout, signal: stop.signal },
      outcomeAt(site),
    )).then(async (result) => {
      if (!result) return
      try {
        return await result.jsonValue()
      } finally {
        await result.dispose()
      }
    })
    submitting(true)
    let [result] = await Promise.all([waiting, button.click()])
    return result || failed(site, reply, report)
  } finally {
    stop.abort()
    submitting(false)
    await net.detach().catch(() =>
      report('detaching the website sign-in observer')
    )
  }
}

let invalidFields = (el: Element, login: Site['login']): string[] | null => {
  let submit = el as HTMLButtonElement | HTMLInputElement
  let form = submit.form
  if (
    submit.formNoValidate || !form || form.noValidate ||
    !form.matches(':invalid')
  ) {
    return null
  }
  return (['username', 'password'] as const).flatMap((name) => {
    let input = form.querySelector<HTMLInputElement>(login[name])
    if (!input || input.validity.valid) return []
    let { valueMissing, typeMismatch, tooLong, tooShort } = input.validity
    let label = 'The saved ' + name
    if (valueMissing) return [`${label} left the site's required field empty.`]
    if (typeMismatch && input.type == 'email') {
      return ['The site requires an email address in the Username field.']
    }
    if (tooLong || tooShort) {
      return [
        `${label} is ${tooLong ? 'too long' : 'too short'} for this site.`,
      ]
    }
    return [`${label} does not match the format required by this site.`]
  })
}

export let signIn = async (
  page: Page,
  site: Site,
  find: Parameters<Driver['signIn']>[0],
  submitting: (allowed: boolean) => void,
  report: (stage: string) => void,
  wait: number,
): Promise<SignIn> => {
  if (
    page.url() != address(site, site.login.path) &&
    await page.evaluate(outcome, outcomeAt(site)) == 'challenge'
  ) {
    return 'challenge'
  }
  let form = await before(page.waitForSelector(site.login.form, {
    visible: true,
    timeout: wait,
  }))
  if (!form || !await approved(form, site)) {
    if (await page.evaluate(outcome, outcomeAt(site)) == 'challenge') {
      return 'challenge'
    }
    report('finding the website sign-in form')
    return page.url() == address(site, site.login.path) ? 'challenge' : {
      failed: 'The website did not open its expected sign-in page.',
      next: 'restart',
    }
  }
  let credential = await find()
  if (!credential) {
    return {
      failed: 'No saved username and password were available for the browser.',
      next: 'connection',
    }
  }
  let changed = () => {
    report('checking the website sign-in form')
    return 'challenge' as const
  }
  if (!await approved(form, site, 'username')) return changed()
  // Chromium delivers the field's text and input event in one CDP command.
  await page.keyboard.sendCharacter(credential.username)
  if (!await approved(form, site, 'password')) return changed()
  await page.keyboard.sendCharacter(credential.password)
  if (await page.evaluate(outcome, outcomeAt(site)) == 'challenge') {
    return 'challenge'
  }
  if (!await approved(form, site)) return changed()
  let button = await form.$(site.login.button)
  if (!button) return changed()
  let invalid = await button.evaluate(invalidFields, site.login)
  if (invalid) {
    return invalid.length
      ? { failed: invalid.join(' '), next: 'connection' }
      : 'challenge'
  }
  return await submit(
    page,
    site,
    button,
    submitting,
    report,
    wait,
  )
}

let ONE_TIME = 'input[autocomplete~="one-time-code"]'

/** Type an emailed or texted code into the site's verification step and send
 * it: its enrolled field and button, else a one-time-code input and Enter.
 * The step stays waiting when the site does not sign in. */
export let verify = async (
  page: Page,
  site: Site,
  code: string,
  submitting: (allowed: boolean) => void,
  wait: number,
): Promise<SignIn> => {
  let field = await before(page.waitForSelector(
    site.challenge?.field ?? ONE_TIME,
    { visible: true, timeout: wait },
  ))
  if (!field) {
    return {
      failed:
        'The website shows no field for a verification code. Ask the person to take over and finish verifying.',
      next: 'verify',
    }
  }
  await field.evaluate((el) => {
    if (el instanceof HTMLInputElement) el.value = ''
  })
  await field.focus()
  await page.keyboard.sendCharacter(code)
  let { account, signedIn } = outcomeAt(site)
  submitting(true)
  try {
    let waiting = before(page.waitForFunction(
      (account, marker) =>
        location.href == account && !!document.querySelector(marker),
      { timeout: wait },
      account,
      signedIn,
    ))
    let button = site.challenge?.button &&
      await page.$(site.challenge.button)
    let [done] = await Promise.all([
      waiting,
      button ? button.click() : page.keyboard.press('Enter'),
    ])
    await done?.dispose()
    return done ? 'signed-in' : 'challenge'
  } finally {
    submitting(false)
  }
}
