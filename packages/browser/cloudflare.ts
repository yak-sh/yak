import puppeteer, {
  type Browser,
  type BrowserWorker,
  type CDPSession,
  type Dialog,
  type HTTPRequest,
  type KeyInput,
  type Page,
} from '@cloudflare/puppeteer'
import { type Clock, type Hold, system } from '@yaks/fp'
import {
  type Action,
  BrowserActionError,
  BrowserPaused,
  type Driver,
  type Frame,
  type Input,
  type Observation,
} from './mod.ts'
import { OPEN, openSession, type Sessions } from './session.ts'
import { bounded } from './time.ts'
import {
  allowedHosts,
  type Cookie,
  destination,
  readable,
  requestAllowed,
  type SignInState,
  type Site,
} from './site.ts'

export type Binding = BrowserWorker & {
  closeSession(session: string): Promise<unknown>
}

export type ManagedOptions = {
  time?: Clock
  hold: Hold
  opened?: (id: string, at: number) => Promise<void>
  released?: (at: number) => Promise<void>
  checkpoint?: Checkpoint
  save?: (checkpoint: Checkpoint) => Promise<void>
  report: (stage: string) => void
}

export type Checkpoint = SignInState & {
  tabs: { id: number; path: string }[]
  selected: number
}

// The managed run sends a heartbeat each minute while it has budget.
let KEEP_ALIVE = 120_000

export let browserSessions = (
  binding: Binding,
  hosts?: string[],
  opened?: (id: string) => Promise<void>,
): Sessions<Browser> => {
  let endpoint = (signal: AbortSignal): BrowserWorker => ({
    fetch: (input, init) =>
      binding.fetch(new Request(input, { ...init, signal })),
  })
  let release = async (id: string) => {
    await binding.closeSession(id)
  }
  return {
    acquire: async (signal) => {
      let { sessionId } = await puppeteer.acquire(endpoint(signal), {
        keep_alive: KEEP_ALIVE,
        ...hosts ? { guardrails: { allowedDomains: hosts } } : {},
      })
      try {
        await opened?.(sessionId)
      } catch (error) {
        await release(sessionId)
        throw error
      }
      return sessionId
    },
    connect: (id, signal) => puppeteer.connect(endpoint(signal), id),
    release,
  }
}

let WIDTH = 960
let HEIGHT = 680
let WAIT = 4_000
let TARGETS =
  'a[href], button, input:not([type=hidden]), textarea, select, [role=button]'
let TABS = 4

type Tab = {
  page: Page
  dialog?: Dialog
  navigation?: Promise<unknown>
}

let intercept = (
  site: Site,
  page: Page,
  report: ManagedOptions['report'],
  signingIn: () => boolean,
  submitting: () => boolean,
) =>
(request: HTTPRequest) => {
  let navigation = request.isNavigationRequest()
  let top = navigation && request.frame() === page.mainFrame()
  let allow = (!top || signingIn() || readable(site, request.url())) &&
    requestAllowed(
      site,
      request.url(),
      request.method(),
      top,
      navigation,
      submitting() && !navigation &&
        (request.method() === 'OPTIONS' ||
          !request.frame() || request.frame() === page.mainFrame()),
    )
  let work = allow ? request.continue() : request.abort('blockedbyclient')
  void work.catch(() => report('applying a site request policy'))
}

let pageAt = (page: Page, site: Site, path: string) =>
  page.goto(new URL(path, site.origin).href, {
    waitUntil: 'domcontentloaded',
    timeout: WAIT,
  })

let at = (page: Page, site: Site, path: string) =>
  destination(site, page.url()) == path

let formOn = (page: Page, site: Site) =>
  page.evaluate(
    (form, username, password, button, submit, scripted) => {
      let root = document.querySelector(form)
      let user = root?.querySelector(username)
      let pass = root?.querySelector(password)
      let enter = root?.querySelector(button)
      return root instanceof HTMLFormElement &&
        user instanceof HTMLInputElement &&
        ['text', 'email'].includes(user.type) &&
        pass instanceof HTMLInputElement && pass.type == 'password' &&
        enter instanceof HTMLButtonElement && enter.type == 'submit' &&
        user.form === root && pass.form === root && enter.form === root &&
        !user.disabled && !pass.disabled && !enter.disabled &&
        !user.readOnly && !pass.readOnly && !enter.hasAttribute('formaction') &&
        !enter.hasAttribute('formmethod') &&
        !enter.hasAttribute('formtarget') &&
        (scripted
          ? !root.getAttribute('action') && root.method === 'get'
          : root.action === submit && root.method === 'post') &&
        (!root.target || root.target === '_self')
    },
    site.login.form,
    site.login.username,
    site.login.password,
    site.login.button,
    new URL(site.login.submit, site.origin).href,
    !!site.login.endpoint,
  )

let signedIn = async (page: Page, site: Site) =>
  at(page, site, site.signedIn.path) && !!await page.$(site.signedIn.marker)

let present = async (
  page: Page,
  selector: string,
  visible = false,
  timeout = WAIT,
) => {
  try {
    return !!await page.waitForSelector(selector, { visible, timeout })
  } catch (error) {
    if (error instanceof Error && error.name == 'TimeoutError') return false
    throw error
  }
}

let kept = async (page: Page, site: Site): Promise<Cookie[]> =>
  (await page.cookies(site.origin)).flatMap((cookie) =>
    site.signedIn.cookies.includes(cookie.name) && cookie.secure &&
      cookie.httpOnly &&
      cookie.domain === new URL(site.origin).hostname && !cookie.partitionKey
      ? [{
        name: cookie.name,
        value: cookie.value,
        path: cookie.path,
        expires: cookie.expires,
        secure: true,
        httpOnly: true,
        sameSite: cookie.sameSite,
      }]
      : []
  )

let cookieIn = (page: Page, site: Site, cookies: Cookie[]) =>
  page.setCookie(
    ...cookies.filter((c) =>
      site.signedIn.cookies.includes(c.name) && c.secure === true &&
      c.httpOnly === true &&
      (c.expires < 0 || c.expires > Date.now() / 1000)
    ).map(({ expires, ...c }) => ({
      ...c,
      ...expires < 0 ? {} : { expires },
      url: site.origin,
    })),
  )

let stateOf = async (page: Page, site: Site): Promise<SignInState> => {
  let cookies = await kept(page, site)
  let names = site.signedIn.storage
  if (!names?.length) return { cookies }
  let storage = await page.evaluate(
    (keys) =>
      Object.fromEntries(keys.flatMap((key) => {
        let value = localStorage.getItem(key)
        return value && value.length <= 65_536 ? [[key, value]] : []
      })),
    names,
  )
  return { cookies, storage }
}

let stateIn = async (page: Page, site: Site, state: SignInState) => {
  await cookieIn(page, site, state.cookies)
  let storage = Object.entries(state.storage ?? {}).filter(([key]) =>
    site.signedIn.storage?.includes(key)
  )
  if (!storage.length) return
  let { identifier } = await page.evaluateOnNewDocument(
    (origin, entries) => {
      if (
        location.origin !== origin || document.defaultView !== globalThis.top
      ) return
      for (let [key, value] of entries) localStorage.setItem(key, value)
    },
    site.origin,
    storage,
  )
  return () => page.removeScriptToEvaluateOnNewDocument(identifier)
}

let cast = async (
  cdp: CDPSession,
  time: Clock,
  frame: (frame: Frame) => void,
) => {
  let enabled = true
  let last = -Infinity
  let sent = (data: { data: string; sessionId: number }) => {
    void cdp.send('Page.screencastFrameAck', { sessionId: data.sessionId })
      .catch(() => {})
    let now = time.now()
    if (!enabled || now - last < 200) return
    last = now
    frame({
      jpeg: Uint8Array.from(atob(data.data), (char) => char.charCodeAt(0)),
      width: WIDTH,
      height: HEIGHT,
    })
  }
  cdp.on('Page.screencastFrame', sent)
  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 55,
    maxWidth: WIDTH,
  })
  return async () => {
    enabled = false
    cdp.off('Page.screencastFrame', sent)
    await cdp.send('Page.stopScreencast')
    await cdp.detach()
  }
}

let interact = async (page: Page, input: Input) => {
  switch (input.kind) {
    case 'text':
      return await page.keyboard.sendCharacter(input.text)
    case 'key':
      return await page.keyboard.press(input.key as KeyInput)
    case 'wheel':
      await page.mouse.move(input.x, input.y)
      return await page.mouse.wheel({ deltaX: input.dx, deltaY: input.dy })
    default:
      await page.mouse.move(input.x, input.y)
      if (input.kind == 'down') await page.mouse.down()
      if (input.kind == 'up') await page.mouse.up()
  }
}

let selected = async (page: Page, id: number) => {
  let target = (await page.$$(TARGETS))[id - 1]
  if (!target || !await target.boundingBox()) {
    throw new BrowserActionError(
      'That target is no longer visible. Observe again.',
    )
  }
  return target
}

let results = (page: Page) =>
  page.evaluate((selectors) => ({
    text: document.body?.innerText.trim().slice(0, 8_000) ?? '',
    targets: [...document.querySelectorAll(selectors)].slice(0, 60).flatMap((
      el,
      i,
    ) =>
      el.getClientRects().length
        ? [{
          id: i + 1,
          text: (el.getAttribute('aria-label') || el.textContent ||
            el.getAttribute('placeholder') || el.tagName).trim().slice(0, 160),
        }]
        : []
    ),
  }), TARGETS)

let nextDocument = (tab: Tab) => tab.navigation

let from = async (
  browser: Browser,
  site: Site,
  time: Clock,
  report: ManagedOptions['report'],
  checkpoint?: Checkpoint,
): Promise<
  Omit<Driver, 'close'> & { checkpoint(): Promise<Checkpoint | undefined> }
> => {
  let context = await browser.createBrowserContext()
  let credentialsPresent = false
  let submitting = false
  let selectedId = 0
  let serial = 0
  let tabs = new Map<number, Tab>()
  let viewer: ((frame: Frame) => void) | undefined
  let stop: (() => Promise<void>) | undefined
  let tab = () => tabs.get(selectedId)!
  let switchCast = async () => {
    await stop?.()
    stop = viewer &&
      await cast(await tab().page.createCDPSession(), time, viewer)
  }
  let select = async (id: number) => {
    if (!tabs.has(id)) {
      throw new BrowserActionError(
        'Tab unavailable. This tab is no longer open. Observe to list the open tabs.',
      )
    }
    selectedId = id
    await switchCast()
  }
  let add = async (url?: string, id = serial + 1) => {
    if (tabs.size >= TABS) {
      throw new BrowserActionError(
        'Tab limit reached. Use closeTab before opening another.',
      )
    }
    let page = await context.newPage()
    let item: Tab = { page }
    await page.setViewport({ width: WIDTH, height: HEIGHT })
    await page.setBypassServiceWorker(true)
    await page.setCacheEnabled(false)
    page.on(
      'request',
      intercept(site, page, report, () => credentialsPresent, () => submitting),
    )
    await page.setRequestInterception(true)
    page.on(
      'popup',
      (pop) => {
        if (pop) void pop.close().catch(() => report('closing a popup'))
      },
    )
    page.on('dialog', (dialog) => {
      item.dialog = dialog
    })
    page.on('request', (req) => {
      if (
        req.method() == 'GET' && req.isNavigationRequest() &&
        req.frame() === page.mainFrame()
      ) {
        let moving = page.waitForNavigation({
          waitUntil: 'domcontentloaded',
          timeout: WAIT,
        })
          .catch(() => null)
        item.navigation = moving
        void moving.finally(() => {
          if (item.navigation === moving) item.navigation = undefined
        })
      }
    })
    serial = Math.max(serial, id)
    tabs.set(id, item)
    await select(id)
    if (url) await pageAt(page, site, url)
    return page
  }
  let fresh = async (state: SignInState, path: string, login = false) => {
    await context.close()
    credentialsPresent = login
    tabs.clear()
    context = await browser.createBrowserContext()
    let page = await add()
    let clear = await stateIn(page, site, state)
    try {
      await pageAt(page, site, path)
    } finally {
      await clear?.()
    }
    return page
  }
  let act = async (action: Action) => {
    let { page, dialog } = tab()
    if (dialog) {
      if (action.kind == 'dialog') {
        if (action.accept) await dialog.accept()
        else await dialog.dismiss()
        tab().dialog = undefined
      }
      return
    }
    if (!readable(site, page.url())) throw new BrowserPaused()
    switch (action.kind) {
      case 'observe':
        return
      case 'navigate':
        if (
          !site.pages.includes(action.path) && action.path != site.signedIn.path
        ) {
          throw new BrowserActionError(
            'Navigation refused. This path is outside the pilot’s supported pages. Stay on the pilot site or close the run.',
          )
        }
        await pageAt(page, site, action.path)
        return
      case 'click':
        return await (await selected(page, action.target)).click()
      case 'hover':
        return await (await selected(page, action.target)).hover()
      case 'type': {
        let field = await selected(page, action.target)
        if (
          !await field.evaluate((el) =>
            el instanceof HTMLTextAreaElement ||
            el instanceof HTMLInputElement &&
              ['text', 'search', 'email', 'tel', 'url', 'number'].includes(
                el.type,
              )
          )
        ) {
          throw new BrowserActionError(
            'Input refused. This target is outside the supported text fields. Observe and choose a text input.',
          )
        }
        await field.focus()
        await page.keyboard.sendCharacter(action.text)
        return
      }
      case 'key':
        return await page.keyboard.press(action.key as KeyInput)
      case 'wheel':
        return await page.mouse.wheel({ deltaX: action.dx, deltaY: action.dy })
      case 'tab':
        if (action.tab == null) await add(site.pages[0])
        else await select(action.tab)
        return
      case 'closeTab': {
        if (tabs.size < 2) {
          throw new BrowserActionError(
            'One tab remains. Use close to end the run and close its last tab.',
          )
        }
        let closed = selectedId
        await select([...tabs.keys()].find((id) => id != closed)!)
        tabs.delete(closed)
        await page.close()
        return
      }
      case 'wait':
        await page.waitForFunction(
          (selector, id) =>
            !!document.querySelectorAll(selector)[id - 1]?.getClientRects()
              .length,
          { timeout: WAIT },
          TARGETS,
          action.target,
        ).catch(() => {
          throw new BrowserActionError(
            'Wait expired. The target did not appear. Observe before trying another action.',
          )
        })
        return
    }
  }
  let observe = async (): Promise<Observation> => {
    let current = tab()
    let tabsSeen = [...tabs.keys()].map((id) => ({
      id,
      active: id == selectedId,
    }))
    if (current.dialog) {
      return { text: '', targets: [], tabs: tabsSeen, dialog: true }
    }
    await nextDocument(current)
    let { page } = current
    if (!readable(site, page.url())) throw new BrowserPaused()
    let seen = await results(page)
    let image = await page.screenshot({
      type: 'jpeg',
      quality: 55,
      encoding: 'base64',
    })
    if (!readable(site, page.url())) throw new BrowserPaused()
    return { ...seen, image, tabs: tabsSeen, dialog: false }
  }
  if (checkpoint?.tabs.length) {
    // A redirect from an expired sign-in is private even during recovery.
    credentialsPresent = true
    let page = await add(undefined, checkpoint.tabs[0].id)
    let clear = await stateIn(page, site, checkpoint)
    for (let { id, path } of checkpoint.tabs) {
      let page = tabs.get(id)?.page ?? await add(undefined, id)
      if (readable(site, new URL(path, site.origin).href)) {
        await pageAt(page, site, path)
      }
      if (!readable(site, page.url())) await pageAt(page, site, site.pages[0])
    }
    await clear?.()
    await select(checkpoint.selected)
    credentialsPresent = false
  } else await add(site.pages[0])
  return {
    act: async (action) => {
      await nextDocument(tab())
      await act(action)
      return await observe()
    },
    signIn: async (find) => {
      let page = await fresh({ cookies: [] }, site.login.path, true)
      if (
        !await present(page, site.login.form, true) ||
        !at(page, site, site.login.path) || !await formOn(page, site)
      ) {
        report('finding the website sign-in form')
        return { failed: 'The website did not show the expected sign-in form.' }
      }
      let credential = await find()
      if (!credential) {
        return {
          failed:
            'Save a username and password in Connections before opening this browser.',
        }
      }
      if (!at(page, site, site.login.path) || !await formOn(page, site)) {
        return {
          failed:
            'The website changed its sign-in form. Try again from Connections.',
        }
      }
      let field = (selector: string) => `${site.login.form} ${selector}`
      await page.type(field(site.login.username), credential.username)
      await page.type(field(site.login.password), credential.password)
      if (!await formOn(page, site)) return 'failed'
      if (site.login.endpoint) {
        if (
          !await page.$eval(
            site.login.form,
            (form) => (form as HTMLFormElement).checkValidity(),
          )
        ) {
          return {
            failed:
              'The website did not accept the sign-in format. Check the saved username and password in Connections.',
          }
        }
        let status: number | undefined
        let failure: string | undefined
        let cors = false
        let tracked = new Map<string, string>()
        let net = await page.createCDPSession()
        net.on('Network.requestWillBeSent', ({ requestId, request }) => {
          if (
            request.url == site.login.endpoint ||
            request.url == site.login.follow?.url
          ) {
            tracked.set(requestId, request.method)
          }
        })
        net.on('Network.responseReceived', ({ requestId, response }) => {
          let method = tracked.get(requestId)
          if (method && method != 'OPTIONS') status = response.status
        })
        net.on(
          'Network.loadingFailed',
          ({ requestId, errorText, corsErrorStatus, blockedReason }) => {
            let method = tracked.get(requestId)
            if (!method) return
            cors ||= !!corsErrorStatus
            let reason: string | undefined = corsErrorStatus?.corsError ??
              blockedReason
            if (!reason && /^net::ERR_[A-Z0-9_]+$/.test(errorText)) {
              reason = errorText
            }
            if (reason) failure = `${method} ${reason}`
          },
        )
        await net.send('Network.enable', { maxPostDataSize: 0 })
        submitting = true
        try {
          await page.click(field(site.login.button))
          if (
            await present(page, site.signedIn.marker, false, 2 * WAIT) &&
            await signedIn(page, site)
          ) return 'signed-in'
          if (status == 400 || status == 401 || status == 403) {
            return {
              failed:
                'The website refused the sign-in. Check the saved username and password in Connections.',
            }
          }
          report(
            failure
              ? `posting the website sign-in form: ${failure}`
              : status == null
              ? 'submitting the website sign-in form'
              : `waiting for the website to finish signing in after HTTP ${status}`,
          )
          return {
            failed: cors
              ? 'The website did not allow sign-in from the managed browser. Sign in directly on the website.'
              : 'The website did not finish signing in. Try again from Connections.',
          }
        } finally {
          submitting = false
          await net.detach()
        }
      }
      await Promise.all([
        page.waitForNavigation({
          waitUntil: 'domcontentloaded',
          timeout: WAIT,
        }),
        page.click(field(site.login.button)),
      ])
      if (site.challenge && at(page, site, site.challenge.path)) {
        return 'challenge'
      }
      return await signedIn(page, site) ? 'signed-in' : 'failed'
    },
    restore: async (state) => {
      let page = await fresh(state, site.signedIn.path, true)
      if (
        await present(page, site.signedIn.marker) && await signedIn(page, site)
      ) {
        credentialsPresent = false
        return true
      }
      await fresh({ cookies: [] }, site.pages[0])
      return false
    },
    clean: async () => {
      let active = tab()
      await nextDocument(active)
      if (!await signedIn(active.page, site)) return
      let state = await stateOf(active.page, site)
      if (
        !site.signedIn.cookies.every((name) =>
          state.cookies.some((c) => c.name == name)
        ) || site.signedIn.storage?.some((name) => !state.storage?.[name])
      ) return
      let page = await fresh(state, site.signedIn.path, true)
      if (
        !await present(page, site.signedIn.marker) ||
        !await signedIn(page, site)
      ) return
      credentialsPresent = false
      return state
    },
    input: async (input) => {
      let { page, dialog } = tab()
      if (dialog) {
        if (input.kind != 'key' || !['Enter', 'Escape'].includes(input.key)) {
          return
        }
        if (input.key == 'Enter') await dialog.accept()
        else await dialog.dismiss()
        tab().dialog = undefined
      } else {
        await interact(page, input)
      }
    },
    watch: async (frame) => {
      viewer = frame
      await switchCast()
      return async () => {
        viewer = undefined
        await switchCast()
      }
    },
    checkpoint: async () => {
      if (credentialsPresent || !readable(site, tab().page.url())) return
      let pages = [...tabs.entries()].flatMap(([id, { page }]) =>
        readable(site, page.url())
          ? [{ id, path: destination(site, page.url())! }]
          : []
      )
      return {
        tabs: pages,
        selected: selectedId,
        ...await stateOf(tab().page, site),
      }
    },
  }
}

export let cloudflareBrowser = async (
  binding: Binding,
  site: Site,
  { time = system, hold, report, opened, released, checkpoint, save }:
    ManagedOptions,
): Promise<Driver> => {
  let allocate = () =>
    openSession(
      browserSessions(
        binding,
        allowedHosts(site),
        (id) => opened?.(id, time.now()) ?? Promise.resolve(),
      ),
      time.now() + OPEN,
      time,
      {
        hold,
        report: () => report('allocating or releasing the browser session'),
      },
    )
  let open = async () => {
    let { browser, close } = await allocate()
    let end = async () => {
      await close()
      await released?.(time.now())
    }
    try {
      return {
        browser,
        page: await from(browser, site, time, report, checkpoint),
        end,
      }
    } catch (error) {
      await end()
      throw error
    }
  }
  let session = await open()
  let viewer: ((frame: Frame) => void) | undefined
  let stop: (() => Promise<void>) | undefined
  let saved = JSON.stringify(checkpoint)
  let capture = async () => {
    let next = await session.page.checkpoint()
    if (!next) return
    checkpoint = next
    let text = JSON.stringify(next)
    if (text == saved) return
    await save?.(next)
    saved = text
  }
  let recorded = async <T>(work: Promise<T>) => {
    let result = await work
    await capture()
    return result
  }
  return {
    act: (action) => recorded(session.page.act(action)),
    signIn: (find) => session.page.signIn(find),
    restore: (cookies) => recorded(session.page.restore(cookies)),
    clean: () => recorded(session.page.clean()),
    input: (input) => session.page.input(input),
    watch: async (frame) => {
      viewer = frame
      stop = await session.page.watch(frame)
      return async () => {
        viewer = undefined
        if (session.browser.connected) await stop?.()
        stop = undefined
      }
    },
    maintain: async (heartbeat) => {
      if (session.browser.connected && !heartbeat) return false
      if (session.browser.connected) {
        try {
          await bounded(
            time,
            WAIT,
            () => 'Checking the browser connection',
            () => session.browser.version(),
          )
          await capture()
          return false
        } catch {
          report('checking the browser connection')
        }
      }
      await session.end()
      session = await open()
      stop = viewer && await session.page.watch(viewer)
      return true
    },
    close: () => session.end(),
  }
}
