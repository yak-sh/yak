// @ts-self-types="./page.d.ts"
// Browser capture and the empty-page fallback, woven inline into every page
// an app serves, ahead of the page's own scripts (page-script.ts). Wrapped,
// so none of its names land in the page's global scope, where a classic
// script declaring its own `send` or `version` would refuse to run.
;(() => {
  let installed = Symbol.for('yaks.page-report')
  if (globalThis[installed]) return
  let script = document.currentScript
  let door = new URL(`${script.dataset.yakAt}api/report`, location.href).href
  // Keep the version this page loaded, even after another release is served.
  let version = Number(script.dataset.yakVersion)
  let deployment = script.dataset.yakDeploy
  let repairs = script.dataset.yakRepair != null &&
    (globalThis[Symbol.for('yaks.page-repair')] ??= {})
  let follow = (key) => {
    if (repairs && key) {
      repairs.key = key
      repairs.follow?.(key)
    }
  }
  let sent = 0
  let stalled = 0
  let crumbs = []
  // What the person did and what the page said back, kept here and sent only
  // with a report: a break, a failure the page shows, or what the person
  // asks us with the page open (operator-page-context.ts). Support reads it
  // there instead of asking them what they pressed or saw.
  let crumb = (category, message) => {
    crumbs.push({ at: new Date().toISOString(), category, message })
    crumbs = crumbs.slice(-30)
  }
  globalThis[Symbol.for('yaks.report-context')] = () =>
    crumbs.filter(({ category }) => category != 'navigation').map((
      { category, message },
    ) => ({
      category,
      message: message
        .replace(/(https?:\/\/[^?\s]+)\?\S+/g, '$1')
        .replace(
          /(Bearer\s+|(?:password|secret|token|api[_ -]?key)\s*[:=]\s*)\S+/gi,
          '$1[redacted]',
        )
        .replace(/\b(?:\d[ -]?){13,19}\b/g, '[redacted]')
        .slice(0, 120),
    }))
  // What the page's own code says the person did where no press says it: a
  // value changed in place, a form sent. Names only, never a value.
  globalThis[Symbol.for('yaks.report-crumb')] = (category, message) =>
    crumb(String(category).slice(0, 20), String(message))
  crumb('navigation', location.pathname)
  addEventListener('popstate', () => crumb('navigation', location.pathname))
  addEventListener('hashchange', () => crumb('navigation', location.pathname))

  // A press: the control's own words and the nearest id around it, which
  // says which of several alike it was ("Connect in #gmail-mailbox"), and a
  // link's path. Never a field's value or anything typed.
  let wordsOf = (el) =>
    (el.getAttribute('aria-label') || el.textContent || el.title ||
      el.getAttribute('name') || el.tagName.toLowerCase())
      .replace(/\s+/g, ' ').trim().slice(0, 60)
  let PRESSABLE = 'button, a[href], summary, [role=button], [role=link], ' +
    '[role=menuitem], [role=tab], [role=option], [role=switch], ' +
    'input[type=submit], input[type=button], input[type=checkbox], ' +
    'input[type=radio]'
  let pressed = (e) => {
    try {
      let el = e.target?.closest?.(PRESSABLE)
      if (!el) return
      let input = el.tagName == 'INPUT'
      let said = input && el.type != 'submit' && el.type != 'button'
        ? wordsOf(el.labels?.[0] ?? el)
        : input
        ? el.value.slice(0, 60)
        : wordsOf(el)
      let around = el.parentElement?.closest('[id]')?.id
      let to = el.tagName == 'A' && at(el.getAttribute('href'))
      crumb(
        'press',
        [
          said,
          around && `in #${around}`,
          to && to.origin == location.origin && `to ${to.pathname}`,
        ].filter(Boolean).join(' '),
      )
    } catch { /* a reporter that throws is worse than one that misses */ }
  }
  addEventListener('click', pressed, true)

  // What the page told the person: the words of an alert or a status line
  // (role=alert, as ErrorNotice's text is), each time they change or
  // come into view. One drawn hidden, waiting for its moment, was not told to
  // anyone. Other live regions hold the person's own content, which stays out.
  let LIVE = '[role=alert], [role=alertdialog], [role=status], output'
  let UNSEEN = '[hidden], details:not([open]), dialog:not([open])'
  let shownBy = new WeakMap()
  let shown = (region) => {
    if (region.closest(UNSEEN)) return shownBy.delete(region)
    let text = (region.textContent || '').replace(/\s+/g, ' ').trim()
    if (!text || shownBy.get(region) == text) return
    shownBy.set(region, text)
    crumb('shown', text.slice(0, 160))
  }
  let showing = (records) => {
    try {
      let regions = new Set()
      for (let r of records.slice(0, 200)) {
        let el = r.target.nodeType == 1 ? r.target : r.target.parentElement
        let region = el?.closest(LIVE)
        if (region) regions.add(region)
        if (r.type == 'attributes') {
          for (let inner of el.querySelectorAll(LIVE)) regions.add(inner)
        }
        for (let n of r.addedNodes) {
          if (n.nodeType != 1) continue
          if (n.matches(LIVE)) regions.add(n)
          for (let inner of n.querySelectorAll(LIVE)) regions.add(inner)
        }
      }
      regions.forEach(shown)
    } catch { /* a reporter that throws is worse than one that misses */ }
  }
  if (globalThis.MutationObserver && document.documentElement) {
    new globalThis.MutationObserver(showing).observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['hidden', 'open'],
    })
  }

  // A private preview has no error intake. Its trail stays in the page
  // until the visitor chooses to include it in feedback.
  if (script.dataset.yakTrail != null) return

  // Pages are written in ES2023, the language of the oldest browsers they
  // support, Safari 16 and Chrome 110 (check-platform.ts `LIBS`), and
  // `toSorted` is among its newest built-ins. In a browser without it, a page
  // breaking on a built-in it lacks is expected, not news: nothing is filed,
  // and the soft state asks the person to update the browser.
  let dated = !Array.prototype.toSorted

  let send = (body) => {
    // A render loop that throws every frame must not become a write loop.
    if (dated || (body.mechanism == 'loading' ? stalled++ : sent++) >= 20) {
      return
    }
    try {
      let blob = new Blob([
        // The page it happened on, beside `url`, which names where: the
        // script that threw, or the file that would not load.
        JSON.stringify({
          ...body,
          page: location.href,
          version,
          deployment,
          breadcrumbs: crumbs,
        }),
      ], {
        type: 'application/json',
      })
      // A beacon always sends credentials, and a sandboxed app's page — an
      // opaque origin, `self.origin` "null" — reports to a door that answers
      // any origin only because it takes none (@yaks/platform/installs), so the
      // browser refuses the beacon. A keepalive fetch sends none from there.
      let beacon = self.origin != 'null' && navigator.sendBeacon
      let key = repairs && !body.filed && !(body.status < 500) &&
        body.mechanism != 'console' && globalThis.crypto?.randomUUID?.()
      let address = key ? door + '?repair=' + key : door
      if (!beacon || !navigator.sendBeacon(address, blob)) {
        Promise.resolve(
          fetch(address, { method: 'POST', body: blob, keepalive: true }),
        ).catch(() => {})
      }
      follow(key)
    } catch { /* a reporter that throws is worse than one that misses */ }
  }

  let said = (e) => (e && e.message) || String(e)
  // Preserve the reason a handled, thrown, or rejected error wraps.
  let causes = (error) => {
    let out = []
    let seen = new Set([error])
    for (let c = error?.cause; c != null && !seen.has(c) && out.length < 5;) {
      seen.add(c)
      out.push(
        c instanceof Error ? c.stack || `${c.name}: ${c.message}` : said(c),
      )
      c = c instanceof Error ? c.cause : undefined
    }
    return out.join('\nCaused by: ').slice(0, 4000) || undefined
  }
  let lastError
  let remember = ({ message, stack }) => {
    lastError = {
      page: location.href,
      cause: [message, stack].filter(Boolean).join('\n').slice(0, 4000),
    }
  }

  // A break, and the page's own account of it: everything that goes through
  // here is something nobody chose, so it may also draw the soft state.
  let broke = (body) => {
    remember(body)
    send(body)
    sorry()
  }

  // The element a resource error happened on, if that is what this was: a
  // script, link, img, or the module graph one of them pulled. A script that
  // threw targets the window instead, and has an `error` of its own.
  // On the app's own origin, and not this script's door: what happened there
  // is the app's, and what happened on somebody else's server is not ours to
  // file — a script on another origin may have 404'd, or been blocked by the
  // visitor, or been put in the page by the edge, and from here those are one
  // event. The test is the origin and not a list of hostnames, which would rot
  // the first time the platform injected something new. The reporter itself
  // needs no line of its own: a script that never loaded never listens.
  let mine = (url) =>
    url.origin == location.origin && url.href.split('?')[0] != door

  // A failed graph query needs its filter to be diagnosable. Other API query
  // strings may carry credentials or an outbound URL, so their path is enough.
  let asked = (url) =>
    url.pathname +
    (url.pathname.endsWith('/api/query') ? url.search : '')

  // Where a src points, or nothing if the browser handed us something that is
  // not an address: a reporter that throws is worse than one that misses.
  function at(url) {
    try {
      return new URL(url, document.baseURI)
    } catch {
      return null
    }
  }

  let missed = (e) =>
    e.target && e.target != globalThis && e.target.tagName && !e.error
      ? e.target
      : null

  // A browser that runs a script of its own in the page, as Firefox on iPhone
  // does (`__firefox__`), has a failure there placed at the page's own
  // address, on the first line of its snippet. None of the page's scripts are
  // on that line: this one is woven ahead of all of them (apps.ts `reported`),
  // and its own text runs many lines.
  let here = location.href.split('#')[0]
  let foreign = (e) => e.lineno == 1 && (e.filename || '').split('#')[0] == here

  // A script from another origin that throws is muted by the browser: the
  // event says "Script error." with no file, line or error. What the page can
  // still say is where it was and which scripts from elsewhere it held, as the
  // frames of its stack. The inventory is evidence of what the page held,
  // not proof of which script threw: injected scripts may already be gone.
  let muted = (e) => e.error == null && !e.filename && !e.lineno
  let scripts = () =>
    Array.from(document.scripts || [], (s) => ({
      src: s.src || '',
      type: s.type || 'classic',
      crossOrigin: s.crossOrigin || '',
    }))
  let elsewhere = (all) =>
    all.map((s) => s.src).filter((src) => src && !mine(at(src) || location))
  // A muted "Script error." on a page that loaded no script from another
  // origin without `crossorigin` came from none of the page's scripts: the
  // browser mutes only such a script, so it was an extension's or the
  // browser's own. The platform's own scripts load with it.
  let stranger = (e) =>
    muted(e) && e.message == 'Script error.' &&
    !elsewhere(scripts().filter((s) => !s.crossOrigin)).length
  // A module the browser would not link (an import naming what its module
  // does not export) throws before any of the page's code ran, so its
  // SyntaxError's stack names no frame: Chrome's is its message alone,
  // Firefox's is empty. The event still says where, which becomes its frame.
  let placed = (e) => {
    if (e.error == null) return undefined
    let stack = e.error.stack || `${e.error.name || 'Error'}: ${said(e.error)}`
    if (!e.filename || stack.includes(e.filename)) return stack
    return `${stack}\n    at ${e.filename}:${e.lineno || 0}:${e.colno || 0}`
  }
  let mutedStack = () => {
    let all = scripts()
    return [
      ...[location.href, ...elsewhere(all)].map((u) => `    at ${u}`),
      `Browser: ${navigator.userAgent || 'unknown'}`,
      `Scripts: ${JSON.stringify(all)}`,
    ].join('\n')
  }

  // The page's own fetch, from before the wrapper below.
  let plain = globalThis.fetch

  // What refused a file asked for again: its status, the headers that say who
  // answered, and the sentence a JSON refusal gives as its reason. Cloudflare's
  // edge, a proxy or an extension can refuse a file before any Worker sees the
  // request, and then only the page saw the answer.
  let SAYS = ['server', 'cf-ray', 'cf-mitigated', 'content-type', 'via']
  let reason = (r) => {
    if (/json/.test(r.headers.get('content-type') ?? '')) {
      return r.json().then((b) => b?.error?.message, () => undefined)
    }
    r.body?.cancel()
  }
  let refusal = async (r) => {
    let message = await reason(r)
    return {
      status: r.status,
      ...typeof message == 'string' ? { message: message.slice(0, 300) } : {},
      ...r.redirected ? { redirected: r.url } : {},
      ...Object.fromEntries(
        SAYS.flatMap((name) => {
          let value = r.headers.get(name)
          return value == null ? [] : [[name, value.slice(0, 200)]]
        }),
      ),
      userAgent: navigator.userAgent,
    }
  }

  // The refusal of a file that is not there, or null where it is, asked of the
  // server and not the cache. A file's bytes are let go.
  let gone = (url) =>
    plain(url, { cache: 'no-store' }).then((r) => {
      if (!r.ok && !r.headers.has('x-yak-filed')) return refusal(r)
      r.body?.cancel()
      return null
    })

  // A load can fail with the file in place: Safari stops every load of a page
  // the moment the person heads elsewhere, and a stopped stylesheet or module
  // fires this same event while the page is still up, as does a phone dropping
  // its connection. So a miss is asked for again, and only one the server
  // refuses is news. One that answers, or that cannot be asked because the
  // connection or the page is gone, is not a fault of the app's or ours. A
  // page of an opaque origin cannot read its own server's answer, so its
  // misses are said as they come.
  let unasked = () => self.origin == 'null'

  // A module's miss says only that its graph did not load: the entry, or any
  // file it imports. So the graph is asked for again, the entry and then each
  // file of this origin it imports by address, and the answer is the first
  // file the server refuses, with its answer, or null when every one is there.
  // A bare name resolves through the page's import map, which only the browser
  // reads. An address on a scheme no browser loads a module from, as `node:fs`
  // is, is refused without asking: a bundle that kept one is dead in every
  // browser.
  let IMPORTS =
    /(?:^|[;\s}])(?:import|export)\s*(?:[\w$*{}\s,]+from\s*)?['"]([^'"\n]+)['"]/g
  let GRAPH = 32
  let LOADABLE = ['http:', 'https:', 'data:', 'blob:']
  let unloadable = (name) => {
    try {
      let url = new URL(name)
      return LOADABLE.includes(url.protocol) ? null : url
    } catch {
      return null
    }
  }
  let refused = async (url, seen = new Set()) => {
    if (seen.has(url.href) || seen.size >= GRAPH) return null
    seen.add(url.href)
    let r = await plain(url.href, { cache: 'no-store' })
    if (!r.ok) return { url, answer: await refusal(r) }
    for (let [, name] of (await r.text()).matchAll(IMPORTS)) {
      let dead = unloadable(name)
      if (dead) return { url: dead }
      if (!/^\.{0,2}\//.test(name)) continue
      let next
      try {
        next = new URL(name, r.url || url.href)
      } catch {
        continue
      }
      let missing = mine(next) && await refused(next, seen)
      if (missing) return missing
    }
    return null
  }
  let module = (el) => el.tagName == 'SCRIPT' && el.type == 'module'

  // A module `import()` that fails says no more than a module element's miss:
  // its graph did not load. So it is judged the same way, asked again, and it
  // is news only where the server refuses a file of it. Chrome and Firefox name
  // the entry. Safari names nothing, so there the app's own server is asked
  // whether it answers at all: one that cannot be reached is the connection
  // gone, and one that answers leaves the failure news. An entry on another
  // origin is not asked about; it is said as it comes.
  let IMPORT =
    /^(?:Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed\.)(?::\s*(\S+))?/
  let root = new URL(script.dataset.yakAt, location.href).href
  let importOf = (reason) => {
    for (let r = reason, n = 0; r && typeof r == 'object' && n < 5; n++) {
      let m = IMPORT.exec(said(r))
      if (m) return { url: m[1] ? at(m[1]) : null }
      r = r.cause
    }
    return null
  }
  let passed = ({ url }) =>
    url
      ? refused(url).then((missing) => !missing, () => true)
      : plain(root, { cache: 'no-store' }).then((r) => {
        r.body?.cancel()
        return false
      }, () => true)
  // Files the failure `reason` with `file` at once, or, where it holds a
  // failed import, once that import asked again is news.
  let news = (reason, file) => {
    let failed = importOf(reason)
    if (!failed || unasked() || failed.url && !mine(failed.url)) return file()
    return passed(failed).then((gone) => gone ? undefined : file())
  }

  // What the fetch below already answered for: a rejection it judged (no
  // answer, or one the page gave up on, said there). The caller hears it
  // either way, and one it leaves uncaught, as itself or as another's cause,
  // was decided once: a page losing its server is not a break, and a timeout
  // is said once.
  let judged = new WeakSet()
  let decided = (reason) => {
    for (let r = reason, n = 0; r && typeof r == 'object' && n < 5; n++) {
      if (judged.has(r)) return true
      r = r.cause
    }
    return false
  }

  // What the server already filed where it caught it: an error
  // ./api/client.js built from an answer that said so (`x-yak-filed`), as
  // itself or as another's cause. The report says so, and the door files it
  // no second time (report.ts `broken`).
  let onFile = (reason) => {
    for (let r = reason, n = 0; r && typeof r == 'object' && n < 5; n++) {
      if (r.filed === true) return { filed: true }
      r = r.cause
    }
    return {}
  }

  // What an answer says of its failure being on file (`x-yak-filed`): the
  // occurrence the server filed, where it names one, else only that it did.
  let filedBy = (r) => {
    let named = r.headers.get('x-yak-filed')
    return named == null ? false : named == '1' || named
  }

  // Whether an answer is marked a refusal somebody meant (@yaks/api
  // `REFUSED`), or is Cloudflare's challenge, which no code of ours answered.
  // Always said, so the door can tell this reporter from an older one.
  let marked = (r) =>
    r.headers.has('x-yak-refused') || r.headers.has('cf-mitigated')

  // A ResizeObserver loop names neither the code that resized a box nor the
  // box. The sizes the page's observers were told of around it do (the early
  // buffer keeps them, @yaks/tracker/early-report): the callback told just
  // before the notice ran while sizes were delivered, and the box it left out
  // is told in a frame after. Elements are named by tag, id and class alone.
  let LOOP = /^ResizeObserver loop/
  let AROUND = 500
  let boxed = ({ target: el, contentRect: r }) =>
    `${String(el.tagName).toLowerCase()}${el.id ? '#' + el.id : ''}${
      (el.getAttribute?.('class') || '').trim().split(/\s+/).filter(Boolean)
        .slice(0, 4).map((c) => '.' + c).join('')
    } ${Math.round(r.width)}x${Math.round(r.height)}`
  let resized = (told, noticed) =>
    [
      `Window ${globalThis.innerWidth}x${globalThis.innerHeight}`,
      'Sizes told, in ms from the notice:',
      ...told.filter(({ at }) => Math.abs(at - noticed) <= AROUND).map((
        { at, run, entries },
      ) =>
        `${Math.round(at - noticed)} ${
          entries.slice(0, 6).map(boxed).join(', ')
        } to ${String(run).replace(/\s+/g, ' ').slice(0, 120)}`
      ),
    ].join('\n').slice(0, 4000)

  // A miss is answered with its handling, settled once it is said or let go.
  let error = (e) => {
    let el = missed(e)
    if (el) {
      // The address that 404'd is the news — the page is dead for the want of
      // it — so it is both what this says and where it says it happened.
      let src = el.src || el.href || ''
      let where = at(src)
      // Off the app's origin is not the app's file: the analytics beacon the
      // edge injects, blocked in the visitor's browser, is the platform's news
      // and not this app's.
      if (where && !mine(where)) return
      let load = where && (el.tagName == 'SCRIPT' ||
          el.tagName == 'LINK' && /^(stylesheet|modulepreload)$/.test(el.rel))
        ? globalThis[Symbol.for('yaks.resource-load')]?.(e, where.href)
        : null
      if (load?.passing) return
      // A module names its entry, and `url` the file that was refused: the
      // entry loads it, and whoever fixes the break needs both.
      let miss = (url = src, answer) => {
        let cause = [
          load && 'Resource load: ' + JSON.stringify(load),
          answer && 'Asked again: ' + JSON.stringify(answer),
        ].filter(Boolean).join('\n')
        return broke({
          message: `failed to load ${el.tagName.toLowerCase()}${
            src ? ` ${src}` : ''
          }`,
          url: url || location.href,
          cause: cause || undefined,
          mechanism: 'onerror',
        })
      }
      if (!where || unasked()) return miss()
      if (module(el)) {
        return refused(where).then(
          (no) => no ? miss(no.url.href, no.answer) : sorry(),
          sorry,
        )
      }
      return gone(where.href).then(
        (answer) => answer ? miss(src, answer) : sorry(),
        sorry,
      )
    }
    // A fetch with no answer is judged where it rejected (the wrapper below),
    // whether the page leaves it uncaught or hands it to reportError.
    if (foreign(e) || stranger(e) || decided(e.error)) return
    // A notice the browser raises itself, such as a ResizeObserver loop, has
    // no error: its own message is the one that says what happened.
    let body = {
      message: (e.error == null && e.message) || said(e.error),
      stack: muted(e) ? mutedStack() : placed(e),
      cause: causes(e.error),
      url: e.filename || location.href,
      line: e.lineno,
      mechanism: 'onerror',
      ...onFile(e.error),
    }
    let told = globalThis[Symbol.for('yaks.resizes')]
    if (e.error == null && told && LOOP.test(e.message)) {
      let noticed = performance.now()
      setTimeout(
        () => broke({ ...body, cause: resized(told, noticed) }),
        AROUND,
      )
      return
    }
    return news(e.error, () => broke(body))
  }
  addEventListener('error', error, true)

  // CefSharp, a desktop program's embedded Chromium that some mail link scanners
  // open pages with, rejects a call to an object its host has let go with these
  // words and no stack. The object is the host program's, never the page's.
  let BRIDGE =
    /^Object Not Found Matching Id:\d+, MethodName:\w+, ParamCount:\d+$/
  let bridged = (reason) => !reason?.stack && BRIDGE.test(said(reason))

  // A refusal from ./api/client.js that the page never caught carries the
  // answer's status, and goes to the door as the fetch below sends it: the door
  // judges a no somebody meant, and only a break draws over the page.
  let rejection = (e) => {
    if (decided(e.reason) || bridged(e.reason)) return
    let status = e.reason && e.reason.status
    let body = {
      message: `unhandled rejection: ${said(e.reason)}`,
      stack: e.reason && e.reason.stack,
      cause: causes(e.reason),
      url: location.href,
      status,
      ...typeof e.reason?.answer == 'string'
        ? { answer: e.reason.answer, refused: e.reason.refused === true }
        : {},
      mechanism: 'onunhandledrejection',
      ...onFile(e.reason),
    }
    return news(e.reason, () => (status < 500 ? send : broke)(body))
  }
  addEventListener('unhandledrejection', rejection)

  // A page that catches and shows a failure can file it with context the
  // fetch wrapper cannot see. Its UI already tells the person what happened.
  // A fetch with no answer it caught is the same fetch, judged where it
  // rejected.
  globalThis[Symbol.for('yaks.report-caught')] = (error, place, tags) => {
    if (decided(error)) return
    let body = {
      message: `${place}: ${said(error)}`,
      stack: error?.stack,
      cause: error && causes(error),
      url: location.href,
      mechanism: 'catch',
      tags: { place, ...tags },
      ...onFile(error),
    }
    return news(error, () => send(body))
  }

  let consoleError = globalThis.console?.error
  if (consoleError) {
    globalThis.console.error = (...args) => {
      // Console arguments can carry user data; only the first sentence is
      // kept, and the stack of an error logged beside it, which says where
      // the code that logged it was, as an uncaught one's does, and its cause,
      // which says what it was wrapped around.
      let message = said(args[0]).slice(0, 2000)
      let error = args.find((a) => a instanceof Error)
      crumb('console', message)
      // A fetch with no answer the page logs is the same fetch, judged where
      // it rejected: a page losing its server is not a break.
      if (decided(error)) return consoleError.apply(console, args)
      let cause = error && causes(error)
      let body = {
        message,
        stack: error && error.stack,
        ...cause ? { cause } : {},
        url: location.href,
        mechanism: 'console',
        ...onFile(error),
      }
      news(error, () => {
        remember(body)
        send(body)
      })
      consoleError.apply(console, args)
    }
  }

  // A 5xx or timeout without an attempt id is held while the page asks it
  // again, and let go once it is answered. It is said once the page has not
  // asked again for `HOLD` (an ask with no answer is asking), a minute after
  // it was first held (`LONGEST`) whatever the page does, or as the page is
  // left; the soft state waits with it.
  let HOLD = 10_000
  let LONGEST = 60_000
  let held = new Map()
  let pending = new Map()
  let drop = (key) => {
    let h = held.get(key)
    if (!h) return null
    held.delete(key)
    clearTimeout(h.quiet)
    clearTimeout(h.cap)
    return h
  }
  let say = (key) => {
    let h = drop(key)
    if (!h) return
    send(h.body)
    sorry()
  }
  let hold = (key, body) => {
    let h = held.get(key)
    if (!h) held.set(key, h = { cap: setTimeout(() => say(key), LONGEST) })
    h.body = body
  }
  let asking = (key) => {
    pending.set(key, (pending.get(key) ?? 0) + 1)
    clearTimeout(held.get(key)?.quiet)
    return () => {
      let left = pending.get(key) - 1
      if (left) return pending.set(key, left)
      pending.delete(key)
      let h = held.get(key)
      if (h) h.quiet = setTimeout(() => say(key), HOLD)
    }
  }
  addEventListener('pagehide', () => {
    for (let key of [...held.keys()]) say(key)
  })

  let reads = new Map()
  let read = (name, phase) => {
    let key = {}
    reads.set(key, { name, phase })
    return () => reads.delete(key)
  }
  let timedOut = (error, signal) =>
    error?.name == 'TimeoutError'
      ? error
      : error?.name == 'AbortError' && signal?.reason?.name == 'TimeoutError'
      ? signal.reason
      : null

  // Each read of the answer's body, timed under `name` when one is given, and
  // what failed reading it handed to `failed` with when the read began. A body
  // the page had already read refuses at once, its own mistake, and passes by.
  let reading = (response, name, failed) => {
    for (
      let method of ['arrayBuffer', 'blob', 'bytes', 'formData', 'json', 'text']
    ) {
      let consume = response[method]
      if (!consume) continue
      response[method] = async function () {
        if (this.bodyUsed) return consume.call(this)
        let done = name ? read(name, 'reading response') : () => {}
        let began = performance.now()
        try {
          return await consume.call(this)
        } catch (e) {
          failed(e, began)
          throw e
        } finally {
          done()
        }
      }
    }
  }

  let attemptOf = (headers, method, where) => {
    if (!headers) return
    let sent = new Headers(headers)
    let id = sent.get('x-yak-page-request')
    if (!id) return
    let query = where.searchParams
    let operation = query.has('line')
      ? 'line'
      : query.has('talk')
      ? 'refresh'
      : query.has('counts')
      ? 'counts'
      : 'open'
    return {
      page_request: id,
      page_operation: `${method.toUpperCase()} ${operation}`,
      page_retry: sent.get('x-yak-page-retry') ?? undefined,
    }
  }

  let elapsed = (began) => String(Math.round(performance.now() - began))
  // A computer that slept while the page waited (its lid shut) wakes to a
  // wait its wall clock says ran far longer than the page's own clock, which
  // stopped with it. The answer was lost to the sleep, not late from the
  // server, and the page asks again: a connection dropping, said as one.
  let SLEPT = 2_000
  let slept = (began, wall) =>
    Date.now() - wall - (performance.now() - began) > SLEPT
  let server = (r) => {
    let timing = ''
    for (
      let [, metric] of (r.headers.get('server-timing') ?? '').matchAll(
        /(?:^|,\s*)([\w-]+;dur=\d+(?:\.\d+)?)(?=;|,|$)/g,
      )
    ) {
      let next = timing ? `${timing}, ${metric}` : metric
      if (next.length > 500) break
      timing = next
    }
    return timing
  }

  let probe = Symbol.for('yaks.reachability-probe')
  // A fetch the page began before this script wrapped fetch, which rejected:
  // the early buffer (@yaks/tracker/early-report) watched it and hands it
  // here, to be judged as one asked through the wrapper below is. An answer
  // that never came is the connection dropping, not a break. A timeout is left
  // to whoever caught it: from here no try of it can be named.
  let earlier = (input, init, e) => {
    if (input?.[probe]) return
    let where = at((input && input.url) || input)
    if (!where || !mine(where)) return
    if (timedOut(e, init?.signal ?? input?.signal)) return
    if (e && typeof e == 'object') judged.add(e)
    crumb('fetch', `${where.pathname}: ${said(e)}`)
  }
  globalThis.fetch = async (input, init) => {
    // The socket uses this probe as evidence for its own outage report.
    if (input?.[probe]) return plain(input, init)
    // Against the page's base, not its address: the kernel gives every page a
    // `<base>` at the app's own root (apps.ts `based`), so that is what the
    // browser resolved `./api/query` against — resolving it against
    // `location.href` here would name a path nothing was ever asked for.
    let where = new URL((input && input.url) || input, document.baseURI)
    let method = (init && init.method) || (input && input.method) || 'GET'
    let key = `${method} ${where.href}`
    let local = mine(where)
    let settle = local && asking(key)
    let name = local && /^(GET|HEAD)$/i.test(method) &&
      `${method.toUpperCase()} ${asked(where)}`
    let done = name && read(name, 'waiting for headers')
    let attempt = local &&
      attemptOf(init?.headers ?? input?.headers, method, where)
    let began = performance.now()
    let wall = Date.now()
    let signal = init?.signal ?? input?.signal
    let timeout = (e, late, tags) => {
      if (judged.has(e)) return
      judged.add(e)
      if (slept(began, wall)) {
        return crumb('fetch', `${asked(where)}: ${said(late)} across a sleep`)
      }
      let body = {
        message: `${asked(where)}: ${said(late)}`,
        url: location.href,
        mechanism: 'wrapper',
        tags,
      }
      remember(body)
      if (tags) send(body)
      else hold(key, body)
    }
    // An answer that never came, decided here once: the caller hears it, and
    // the crumb says which request it was (report.ts `unanswered`).
    let dropped = (e) => {
      if (e && typeof e == 'object') judged.add(e)
      crumb('fetch', `${where.pathname}: ${said(e)}`)
    }
    try {
      let r = await plain(input, init)
      let answered = attempt && {
        ...attempt,
        page_headers_ms: elapsed(began),
        page_ray: r.headers.get('cf-ray') ?? undefined,
        page_server_timing: server(r),
      }
      done && done()
      // This browser's store for the app moved at this answer: a stranger's
      // first write, the page's own or one the app's worker made for them, gave
      // them a store of their own (@yaks/visits/visits). Every answer the
      // page sees passes here, so this is where ./api/client.js hears it
      // (`yak-moved`), and opens its socket again on the new store.
      if (local && r.headers.has('x-yak-moved')) {
        dispatchEvent(new CustomEvent('yak-moved', { detail: where.href }))
      }
      if (local && where.pathname.includes('/api/')) {
        crumb('fetch', `${r.status} ${where.pathname}`)
      }
      if (r.ok && drop(key)) {
        crumb('fetch', `${asked(where)}: answered once asked again`)
      }
      if (!r.ok && local) {
        follow(r.headers.get('x-yak-repair'))
        let why = await r.clone().text().catch(() => '')
        let tags = answered || undefined
        let body = {
          message: `${r.status} ${asked(where)}: ${why}`.slice(0, 2000),
          url: location.href,
          // The answer as it came, so the door can tell a no it meant — a
          // signed-out visitor sent to sign in — from one it did not
          // (report.ts `meant`). This script decides nothing: it is cached
          // in browsers we cannot reach, and the rule lives where we can.
          status: r.status,
          answer: why.slice(0, 2000),
          refused: marked(r),
          // The server reported this answer itself where it caught it
          // (report.ts `FILED`); the door files it no second time. Where the
          // answer names the occurrence it filed, a no it said or not, the
          // trail sent with this joins that one.
          filed: filedBy(r),
          mechanism: 'wrapper',
          tags,
        }
        // The two things this script does read the status for: whether to
        // draw over the page, and whether the page may yet recover. A no
        // somebody meant is the platform working. A 5xx with an attempt id
        // is reported even if the page later recovers.
        if (r.status >= 500 && !tags) hold(key, body)
        else send(body)
      }
      // A body that stops arriving is an answer that never finished: the
      // connection dropped partway, as a laptop's does when it sleeps, and
      // Chrome rejects with the same "Failed to fetch" as a request with no
      // answer, or the page aborted it. Either is judged as that request is.
      // Bytes that are not what was asked for (`json` of a page: SyntaxError)
      // arrived whole, and are the server's or the page's to fix.
      if (local) {
        reading(r, name, (e, began) => {
          let late = timedOut(e, signal)
          if (late && answered) {
            timeout(e, late, { ...answered, page_body_ms: elapsed(began) })
          } else if (!late && e?.name != 'SyntaxError') dropped(e)
        })
      }
      return r
    } catch (e) {
      // A fetch that rejects never had an answer. One the page gave up waiting
      // for carries its attempt id if the caller tracks each try. Any other
      // rejection is the connection dropping, the person
      // leaving, or the page's own abort, none of them the app's fault or
      // ours (release.js checks again later), and a held failure asked again
      // this way is still being asked. The caller hears it either way, and
      // one it leaves uncaught is let go at `unhandledrejection` above, since
      // it is decided here.
      let late = local && timedOut(e, signal)
      if (late) {
        timeout(
          e,
          late,
          attempt ? { ...attempt, page_wait_ms: elapsed(began) } : undefined,
        )
      } else if (local) dropped(e)
      throw e
    } finally {
      done && done()
      settle && settle()
    }
  }

  // Only when the break left the person with nothing to look at. "Painted" is
  // judged the cheap way — the body's own words, and whether anything that draws
  // pixels is in it — because a heading and empty space is a page every paint
  // timing in the browser calls a paint. A shell is under a line of text and
  // has no picture in it; a page doing its job has one or the other.
  let SHELL = 80
  let bare = () => {
    let b = document.body
    if (!b) return true
    if ((b.innerText || '').trim().length > SHELL) return false
    return !b.querySelector('img, canvas, svg, video, iframe')
  }

  // Judged after the page has had its chance: a module that 404s reports before
  // anything could have painted, so the answer waits for `load` — or two
  // seconds, since a page that never finishes loading never fires it.
  let settled = (draw) => {
    let t
    let now = () => {
      clearTimeout(t)
      removeEventListener('load', now)
      draw()
    }
    if (document.readyState == 'complete') return setTimeout(now, 0)
    t = setTimeout(now, 2000)
    addEventListener('load', now)
  }

  // The home page's own colors (public/style.css): warm linen and warm brown,
  // cocoa in the dark, never black. Set through CSSOM rather than a <style>
  // element, so an app with its own strict CSP still shows it.
  let SORRY = 'Something went wrong. Try reloading the page.'
  let DATED = 'This browser is too old for this page. Update it and reload.'

  let dark = () =>
    globalThis.matchMedia &&
    matchMedia('(prefers-color-scheme: dark)').matches

  let told = false

  let sorry = () => {
    if (told) return
    told = true
    settled(() => {
      if (!bare() || !dated && [...marks()].some(visible)) return
      try {
        let box = document.createElement('div')
        box.id = 'yak-sorry'
        box.setAttribute('role', 'status')
        box.textContent = dated ? DATED : SORRY
        box.style.cssText = 'position:fixed;inset:0;z-index:2147483647;' +
          'display:flex;align-items:center;justify-content:center;' +
          'margin:0;padding:2rem;text-align:center;' +
          "font:600 1.05rem/1.6 'Nunito',system-ui,-apple-system,'Segoe UI'," +
          'Roboto,sans-serif;' +
          (dark()
            ? 'background:#2b231f;color:#f1e6d8'
            : 'background:#fdf7ee;color:#523828')
        ;(document.body || document.documentElement).append(box)
      } catch { /* a reporter that throws is worse than one that misses */ }
    })
  }

  // While ./api/client.js waits out a connection that dropped, before asking
  // again (its `again`), the page says so, and stops saying so once it is
  // answered: the person's work is held, not lost, and the page is not empty
  // because there is nothing.
  let RECONNECTING = 'Reconnecting…'
  let line = null
  addEventListener('yak-reconnecting', (e) => {
    try {
      if (!e.detail) {
        line?.remove()
        line = null
        return
      }
      if (line) return
      line = document.createElement('div')
      line.id = 'yak-reconnecting'
      line.setAttribute('role', 'status')
      line.textContent = RECONNECTING
      line.style.cssText = 'position:fixed;left:50%;bottom:1rem;' +
        'transform:translateX(-50%);z-index:2147483647;' +
        'padding:.4rem .9rem;border-radius:999px;' +
        "font:600 .9rem/1.4 'Nunito',system-ui,-apple-system,'Segoe UI'," +
        'Roboto,sans-serif;' +
        (dark()
          ? 'background:#2b231f;color:#f1e6d8'
          : 'background:#fdf7ee;color:#523828;box-shadow:0 1px 4px #5238283d')
      ;(document.body || document.documentElement).append(line)
    } catch { /* a reporter that throws is worse than one that misses */ }
  })

  // The Loading kit marks pending reads in both server HTML and client draws.
  // The reporter can see the mark even when the code meant to clear it fails.
  let MARK = '[data-yak-loading]'
  let marks = () => document.querySelectorAll?.(MARK) ?? []
  let visible = (mark) =>
    mark.isConnected &&
    !mark.closest('[hidden], [inert], details:not([open]), dialog:not([open])')
  let waits = new Map()
  let deadline = 15_000
  let active = () => document.visibilityState != 'hidden'
  let stop = (mark, wait) => {
    clearTimeout(wait.timer)
    wait.failure?.remove()
    if (wait.words) wait.words.hidden = false
    mark.removeAttribute('data-yak-loading-failed')
    waits.delete(mark)
  }
  let overdue = (mark, wait) => {
    if (!active() || !mark.matches(MARK) || !visible(mark)) {
      return stop(mark, wait)
    }
    let open = [...reads.values()].slice(0, 12).map(({ name, phase }) =>
      `${name.slice(0, 115)} (${phase})`
    )
    if (reads.size > open.length) {
      open.push(`and ${reads.size - open.length} more`)
    }
    if (document.readyState == 'loading') open.push('Document (receiving HTML)')
    if (wait.state == 'page opening') {
      // Use the same stylesheet test as the opening screen. Pending fetches
      // may be unrelated, and the screen can remain even with no sheet pending.
      let sheets = [...document.querySelectorAll('link[rel=stylesheet]')]
      let pending = sheets.filter((link) => !link.sheet)
      crumb(
        'loading',
        `Page opening: document ${document.readyState}, ${pending.length} of ${sheets.length} stylesheets pending`,
      )
      let local = pending.filter((link) => link.hasAttribute('href'))
        .map((link) => at(link.href))
        .filter((url) => url && mine(url))
      for (let url of local.slice(0, 5)) {
        open.push(`Stylesheet ${url.pathname.slice(0, 115)}`)
      }
    }
    crumb(
      'loading',
      open.length ? `Open reads: ${open.join(', ')}` : 'No open reads',
    )
    let stage = mark.closest('[data-yak-loading-stage]')?.dataset
      .yakLoadingStage
    if (stage) {
      crumb(
        'loading',
        `Stage: ${stage.slice(0, 100)} (document: ${document.readyState})`,
      )
    }
    send({
      message: `Loading timed out: ${mark.dataset.yakLoading.slice(0, 100)}`,
      url: location.origin + location.pathname,
      mechanism: 'loading',
      cause: lastError?.page == location.href ? lastError.cause : undefined,
    })
    let failure = document.createElement('span')
    let retry = document.createElement('button')
    failure.className = 'Loading_Failed'
    retry.className = 'Button Button-quiet'
    retry.type = 'button'
    retry.textContent = 'Try again'
    retry.onclick = () => {
      stop(mark, wait)
      if (
        mark.dispatchEvent(
          new CustomEvent('yak-loading-retry', {
            bubbles: true,
            cancelable: true,
          }),
        )
      ) location.reload()
      else scan()
    }
    failure.append('This took too long to load. ', retry)
    mark.setAttribute('data-yak-loading-failed', '')
    let words = mark.querySelector('[data-yak-loading-words]')
    if (words && !words.hidden) {
      wait.words = words
      words.hidden = true
    }
    mark.append(wait.failure = failure)
  }
  let scan = () => {
    for (let [mark, wait] of waits) {
      if (
        wait.state != mark.dataset.yakLoading || !visible(mark) ||
        (wait.failure ? wait.failure.parentNode != mark : !active())
      ) {
        stop(mark, wait)
      }
    }
    if (!active()) return
    for (let mark of marks()) {
      if (!visible(mark) || waits.has(mark)) continue
      let wait = { state: mark.dataset.yakLoading }
      wait.timer = setTimeout(() => overdue(mark, wait), deadline)
      waits.set(mark, wait)
    }
  }
  if (globalThis.MutationObserver && document.documentElement) {
    let hasMark = (node) => node.matches?.(MARK) || node.querySelector?.(MARK)
    new globalThis.MutationObserver((changes) => {
      if (
        changes.some((change) =>
          change.type == 'attributes'
            ? change.attributeName == 'data-yak-loading' ||
              hasMark(change.target)
            : [...change.addedNodes, ...change.removedNodes].some(hasMark) ||
              [...change.removedNodes].some((node) =>
                node.matches?.('.Loading_Failed')
              )
        )
      ) scan()
    }).observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-yak-loading', 'hidden', 'inert', 'open'],
    })
    document.addEventListener('visibilitychange', scan)
    scan()
  }

  let earlyKey = Symbol.for('yaks.early-report')
  let early = globalThis[earlyKey]?.(earlier) ?? []
  globalThis[installed] = true
  for (let event of early) {
    if (event.type == 'error') error(event)
    else rejection(event)
  }
})()
