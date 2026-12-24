import type {
  Browser,
  BrowserContext,
  CDPSession,
  Dialog,
  HTTPRequest,
  KeyInput,
  Page,
} from '@cloudflare/puppeteer'
import { type Clock, type Hold, system } from '@yaks/fp'
import {
  Action,
  BrowserActionError,
  BrowserPaused,
  type Download,
  Driver,
  Frame,
  Input,
  Observation,
} from './mod.ts'
import { OPEN, openSession, type Sessions } from './session.ts'
import { signIn, verify } from './sign-in.ts'
import { bounded } from './time.ts'
import {
  Cookie,
  destination,
  hostCookie,
  keeps,
  listed,
  readable,
  requestAllowed,
  returning,
  SignInState,
  Site,
  written,
} from './site.ts'

export type ManagedOptions = {
  time?: Clock
  hold: Hold
  opened?: (id: string, at: number) => Promise<void>
  released?: (at: number) => Promise<void>
  checkpoint?: Checkpoint
  save?: (checkpoint: Checkpoint) => Promise<void>
  report: (stage: string, error?: unknown) => void
  /** The browser loaded an extension, which runs only in its default
   * context. Its pages are readable beside the site's. */
  extension?: boolean
}

export type Checkpoint = SignInState & {
  tabs: { id: number; path: string }[]
  selected: number
}

let WIDTH = 960
let HEIGHT = 680
let WAIT = 4_000
// How long a site's own scripts may take to draw its sign-in form or its
// signed-in page once the document has loaded.
let DRAWN = 15_000
let TARGETS =
  'a[href], button, input:not([type=hidden]), textarea, select, [role=button]'
let TABS = 4
let targetClosed = (error: unknown) =>
  error instanceof Error &&
  /^(?:Protocol error(?: \([\w.]+\))?: )?(?:Target closed|Session closed|Connection closed|Page closed)[.!]?(?:$| )/
    .test(error.message)

type Tab = {
  page: Page
  dialog?: Dialog
  navigation?: Promise<unknown>
  /** Where the site sent the person back to, until an observation says it. */
  returned?: string
}

let intercept = (
  site: Site,
  page: Page,
  report: ManagedOptions['report'],
  signingIn: () => boolean,
  submitting: () => boolean,
  own: (url: string) => boolean,
  returned: (url: string) => void,
) =>
(request: HTTPRequest) => {
  let navigation = request.isNavigationRequest()
  let top = navigation && request.frame() === page.mainFrame()
  // An extension's own pages load freely, and may frame the site's pages, as
  // the yaks.app side panel frames its Operator chat.
  if (
    own(request.url()) ||
    navigation && !top && own(page.url()) && request.method() == 'GET' &&
      URL.canParse(request.url()) &&
      new URL(request.url()).origin == site.origin
  ) {
    void request.continue().catch((error) =>
      report('applying a site request policy', error)
    )
    return
  }
  if (top && request.method() == 'GET' && returning(site, request.url())) {
    returned(request.url())
    // An aborted navigation leaves the page that asked for it showing.
    void request.abort('aborted').catch((error) =>
      report('applying a site request policy', error)
    )
    return
  }
  let allow = (!top || signingIn() || readable(site, request.url()) ||
    written(site, request.url(), request.method())) &&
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
  void work.catch((error) => report('applying a site request policy', error))
}

let pageAt = (page: Page, site: Site, path: string) =>
  page.goto(new URL(path, site.origin).href, {
    waitUntil: 'domcontentloaded',
    timeout: WAIT,
  })

let at = (page: Page, site: Site, path: string) =>
  destination(site, page.url()) == path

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
    keeps(site, cookie) && cookie.secure &&
      hostCookie(site, cookie.domain) && !cookie.partitionKey
      ? [{
        name: cookie.name,
        value: cookie.value,
        path: cookie.path,
        expires: cookie.expires,
        secure: true,
        httpOnly: cookie.httpOnly,
        sameSite: cookie.sameSite,
      }]
      : []
  )

let cookieIn = (page: Page, site: Site, cookies: Cookie[]) =>
  page.setCookie(
    ...cookies.filter((c) =>
      keeps(site, c) && c.secure === true &&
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
  // Read through DevTools, since a page can remove its own localStorage.
  let cdp = await page.createCDPSession()
  try {
    let { entries } = await cdp.send('DOMStorage.getDOMStorageItems', {
      storageId: { securityOrigin: site.origin, isLocalStorage: true },
    })
    let storage = Object.fromEntries(
      entries.flatMap(([key, value]: string[]) =>
        names.includes(key) && value && value.length <= 65_536
          ? [[key, value]]
          : []
      ),
    )
    return { cookies, storage }
  } finally {
    await cdp.detach()
  }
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

// The largest file a page hands over: an Operator attachment's size.
let FILE = 16 * 1024 * 1024

let base64 = (bytes: Uint8Array) => {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(text)
}

// What a file is called: the name its response gives, else its address's last
// segment, else the page's title.
let fileName = (disposition: string | null, at: string, type: string) => {
  let said = disposition ?? ''
  let name = said.match(/filename\*=(?:UTF-8'')?([^;]+)/i)?.[1] ??
    said.match(/filename="?([^";]+)"?/i)?.[1] ??
    new URL(at).pathname.split('/').filter(Boolean).at(-1) ?? 'download'
  try {
    name = decodeURIComponent(name)
  } catch { /* kept as sent */ }
  name = [...name].filter((c) => c >= ' ' && c != '/' && c != '\\').join('')
    .trim().slice(0, 120) || 'download'
  return type == 'application/pdf' && !/\.pdf$/i.test(name)
    ? name + '.pdf'
    : name
}

let tooLarge = () =>
  new BrowserActionError(
    'Download refused. The file is larger than 16 MiB.',
  )

/** The file a link targets, fetched by the page as the signed-in site, or
 * with no link the page itself printed as a PDF. */
let download = async (
  page: Page,
  site: Site,
  target?: number,
): Promise<Download> => {
  if (target == null) {
    let bytes = await page.pdf({ printBackground: true, timeout: 4 * WAIT })
    if (bytes.length > FILE) throw tooLarge()
    let title = (await page.title()).trim() || 'page'
    return {
      name: fileName(null, `https://x/${title}`, 'application/pdf'),
      type: 'application/pdf',
      base64: base64(bytes),
    }
  }
  let link = await (await selected(page, target)).evaluate((el) =>
    el instanceof HTMLAnchorElement && el.href ? el.href : null
  )
  if (!link || !requestAllowed(site, link, 'GET', false, false)) {
    throw new BrowserActionError(
      'Download refused. Choose a link to a file on this site, or download with no target to save the page as a PDF.',
    )
  }
  type Got =
    | { status: number }
    | { size: number }
    | { type: string; disposition: string | null; base64: string }
  let got: Got = await page.evaluate(
    async (url, most): Promise<Got> => {
      let res = await fetch(url, { credentials: 'include' })
      if (!res.ok) return { status: res.status }
      let blob = await res.blob()
      if (blob.size > most) return { size: blob.size }
      let bytes = new Uint8Array(await blob.arrayBuffer())
      let text = ''
      for (let i = 0; i < bytes.length; i += 0x8000) {
        text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      }
      return {
        type: blob.type.split(';')[0] || 'application/octet-stream',
        disposition: res.headers.get('content-disposition'),
        base64: btoa(text),
      }
    },
    link,
    FILE,
  )
  if ('size' in got) throw tooLarge()
  if (!('base64' in got)) {
    throw new BrowserActionError(
      `Download failed. The website answered HTTP ${got.status}.`,
    )
  }
  return {
    name: fileName(got.disposition, link, got.type),
    type: got.type,
    base64: got.base64,
  }
}

let from = async (
  browser: Browser,
  site: Site,
  time: Clock,
  report: ManagedOptions['report'],
  checkpoint?: Checkpoint,
  extension = false,
): Promise<
  Omit<Driver, 'close'> & { checkpoint(): Promise<Checkpoint | undefined> }
> => {
  let context: BrowserContext | undefined
  let origin: string | undefined
  let own = (url: string) => !!origin && url.startsWith(origin + '/')
  let shown = (url: string) => readable(site, url) || own(url)
  let credentialsPresent = false
  let submitting = false
  let verifying = false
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
    context ??= extension
      ? browser.defaultBrowserContext()
      : await browser.createBrowserContext()
    let page = await context.newPage()
    let item: Tab = { page }
    page.on(
      'request',
      intercept(
        site,
        page,
        report,
        () => credentialsPresent,
        () =>
          submitting || verifying && (
              !!site.login && at(page, site, site.login.path) ||
              !!site.challenge && at(page, site, site.challenge.path)
            ),
        own,
        (url) => item.returned = url,
      ),
    )
    await Promise.all([
      page.setViewport({ width: WIDTH, height: HEIGHT }),
      page.setBypassServiceWorker(true),
      page.setCacheEnabled(false),
      page.setRequestInterception(true),
    ])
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
        req.frame() === page.mainFrame() && !returning(site, req.url())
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
    if (extension) {
      // The default context outlives its tabs, so its site state is cleared.
      for (let { page } of tabs.values()) await page.close()
      let cdp = await browser.target().createCDPSession()
      await cdp.send('Storage.clearCookies')
      await cdp.send('Storage.clearDataForOrigin', {
        origin: site.origin,
        storageTypes: 'all',
      })
      await cdp.detach()
    } else {
      await context?.close()
      context = undefined
    }
    credentialsPresent = login
    verifying = false
    tabs.clear()
    let page = await add()
    let clear = await stateIn(page, site, state)
    try {
      await pageAt(page, site, path)
    } finally {
      await clear?.()
    }
    return page
  }
  // An unpacked extension's id comes from its folder, so it is found from
  // its running service worker.
  let extensionPage = async (path?: string) => {
    let worker = extension && await browser.waitForTarget(
      (target) =>
        target.type() == 'service_worker' &&
        target.url().startsWith('chrome-extension://'),
      { timeout: WAIT },
    ).catch(() => undefined)
    if (!worker) {
      throw new BrowserActionError(
        'No extension is running. Start the browser with an extension build that has a service worker.',
      )
    }
    // URL gives an extension's address the opaque origin "null".
    origin = 'chrome-extension://' + new URL(worker.url()).host
    let panel = path ??
      await (await worker.worker())?.evaluate(() =>
        (globalThis as unknown as {
          chrome: {
            runtime: {
              getManifest(): { side_panel?: { default_path?: string } }
            }
          }
        }).chrome.runtime.getManifest().side_panel?.default_path
      )
    if (!panel) {
      throw new BrowserActionError(
        'This extension has no side panel. Name the page to open with path.',
      )
    }
    let page = URL.canParse(panel, origin + '/') &&
      new URL(panel, origin + '/').href
    if (!page || !own(page)) {
      throw new BrowserActionError(
        'Navigation refused. Give a path inside the extension.',
      )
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
    if (!shown(page.url())) throw new BrowserPaused()
    switch (action.kind) {
      case 'observe':
        return
      case 'download':
        return await download(page, site, action.target)
      case 'navigate':
        if (!listed(site, action.path) && action.path != site.signedIn.path) {
          throw new BrowserActionError(
            'Navigation refused. This path is outside the site’s enrolled pages. Stay on its pages or close the run.',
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
      case 'extension':
        return void await add(await extensionPage(action.path))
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
    if (!shown(page.url())) throw new BrowserPaused()
    let seen = await results(page)
    let image = await page.screenshot({
      type: 'jpeg',
      quality: 55,
      encoding: 'base64',
    })
    if (!shown(page.url())) throw new BrowserPaused()
    let { returned } = current
    current.returned = undefined
    return {
      ...seen,
      image,
      tabs: tabsSeen,
      dialog: false,
      ...returned ? { returned } : {},
    }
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
    verifying = !!site.login && at(tab().page, site, site.login.path) ||
      !!site.challenge && at(tab().page, site, site.challenge.path)
    credentialsPresent = verifying
  }
  return {
    get waitingForSignIn() {
      return verifying
    },
    act: async (action) => {
      if (!tabs.size) await add(site.pages[0])
      await nextDocument(tab())
      let file = await act(action)
      let seen = await observe()
      return file && typeof file == 'object' ? { ...seen, file } : seen
    },
    signIn: async (find) => {
      let { login } = site
      if (!login) return 'signed-in'
      let page = await fresh({ cookies: [] }, login.path, true)
        .catch((error) => {
          let page = tab()?.page
          if (
            !(error instanceof Error && error.name == 'TimeoutError') ||
            !browser.connected || !page || !at(page, site, login.path)
          ) {
            throw error
          }
          report('loading the website sign-in page', error)
          return page
        })
      let result = await signIn(
        page,
        { ...site, login },
        find,
        (allowed) => submitting = allowed,
        report,
        DRAWN,
      )
      verifying = result == 'challenge'
      return result
    },
    verify: async (code) => {
      let { login } = site
      if (!verifying || !login) return 'challenge'
      let result = await verify(
        tab().page,
        { ...site, login },
        code,
        (allowed) => submitting = allowed,
        DRAWN,
      )
      verifying = result != 'signed-in'
      return result
    },
    restore: async (state) => {
      let page = await fresh(state, site.signedIn.path, true)
      if (
        await present(page, site.signedIn.marker, false, DRAWN) &&
        await signedIn(page, site)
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
      let named = site.signedIn.cookies.filter((name) => name != '*')
      if (
        !named.every((name) => state.cookies.some((c) => c.name == name)) ||
        site.signedIn.cookies.includes('*') && !state.cookies.length ||
        site.signedIn.storage?.some((name) => !state.storage?.[name])
      ) return
      let page = await fresh(state, site.signedIn.path, true)
      if (
        !await present(page, site.signedIn.marker, false, DRAWN) ||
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
      if (!tabs.size) await add(site.pages[0])
      viewer = frame
      await switchCast()
      return async () => {
        viewer = undefined
        await switchCast()
      }
    },
    checkpoint: async () => {
      if (
        credentialsPresent || !tabs.size || !readable(site, tab().page.url())
      ) {
        return
      }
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

export let managedDriver = async (
  sessions: Sessions<Browser>,
  site: Site,
  {
    time = system,
    hold,
    report,
    opened,
    released,
    checkpoint,
    save,
    extension,
  }: ManagedOptions,
): Promise<Driver> => {
  let allocate = () =>
    openSession(
      {
        ...sessions,
        acquire: async (signal) => {
          let id = await sessions.acquire(signal)
          try {
            await opened?.(id, time.now())
          } catch (error) {
            await sessions.release(id)
            throw error
          }
          return id
        },
      },
      time.now() + (sessions.opening?.total ?? OPEN),
      time,
      {
        hold,
        report: (error) =>
          report('allocating or releasing the browser session', error),
      },
    )
  let open = async () => {
    let { browser, release } = await allocate()
    let end = async () => {
      if (!await release()) return false
      await released?.(time.now())
      return true
    }
    try {
      return {
        browser,
        page: await from(browser, site, time, report, checkpoint, extension),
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
    get waitingForSignIn() {
      return session.page.waitingForSignIn
    },
    act: (action) => recorded(session.page.act(action)),
    signIn: (find) => session.page.signIn(find),
    verify: (code) => session.page.verify(code),
    restore: async (cookies) => {
      let restored = await session.page.restore(cookies)
      if (restored) await capture()
      return restored
    },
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
    maintain: async (heartbeat, failed) => {
      if (session.browser.connected && !targetClosed(failed)) {
        if (!heartbeat) return false
        try {
          await bounded(
            time,
            WAIT,
            () => 'Checking the browser connection',
            () => session.browser.version(),
          )
          await capture()
          return false
        } catch (error) {
          report('checking the browser connection', error)
        }
      }
      if (!await session.end()) {
        throw new Error('Could not release the browser before reconnecting')
      }
      session = await open()
      stop = viewer && await session.page.watch(viewer)
      return true
    },
    close: async () => {
      await session.end()
    },
  }
}
