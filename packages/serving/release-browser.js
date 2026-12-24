import { caught } from '@yaks/client/caught'
import { followRepair } from './repair-browser.js'
import { copyControls } from './copy.js'
import { isCode } from './release-code.js'
import { unanswered } from './release-fetch.js'
import { pageUpdates } from './release-page.js'
import { reloadState } from './release-state.js'
import { previewSheets, swapSheets } from './release-sheets.js'
import { appReferralLink } from '@yaks/platform/app-referral'

// The platform's store client this page runs, by the name of its bytes, as
// its import map points the app's `api/client.js` at it (asset-url.ts
// `imported`). A module runs once per load, so a page left open across a
// platform deploy keeps the client it loaded, and none of the client's fixes
// reach it until it loads again.
let clientOf = (document, at) => {
  let key = at.pathname + 'api/client.js'
  for (
    let el of document.querySelectorAll?.('script[type="importmap"]') ?? []
  ) {
    try {
      let named = JSON.parse(el.textContent).imports?.[key]
      if (typeof named == 'string') return named.split('/').at(-1)
    } catch { /* a malformed map names no client */ }
  }
  return null
}

let playing = (document) =>
  [...document.querySelectorAll?.('audio, video') ?? []].some((el) =>
    !el.paused
  )

// Keep the app's existing socket and events as the delivery paths for updates.
export let listen = (win, updater = pageUpdates) => {
  let { document, location } = win
  let on = (...args) => win.addEventListener(...args)
  let script = document.currentScript
  if (!script) return
  let version = Number(script.dataset.yakVersion)
  let at = new URL(script.dataset.yakAt, location.href)
  let { yakReferralApp: app, yakReferralOrigin: origin } = script.dataset
  if (app && origin) {
    // The server already marks links it served. Mark links made by the app
    // when a visitor opens one or asks their browser for its link menu.
    let refer = (event) => {
      let link = event.composedPath().find((el) =>
        el.matches?.('a[href]:not([download]),area[href]:not([download])')
      )
      if (!link) return
      let href = link.getAttribute('href')
      let to = appReferralLink(href, app, origin, document.baseURI)
      if (to != href) link.setAttribute('href', to)
    }
    for (let kind of ['click', 'auxclick', 'contextmenu']) on(kind, refer, true)
  }
  // The app's own `api/`, under its mount unless the tag says it is elsewhere
  // (`data-yak-api`): the home app's at yaks.app, whose `/api/` is the
  // platform's.
  // Why this page reloads itself, for the reloaded page's telemetry to count
  // (@yaks/platform/interaction-browser `reloaded`).
  let stamp = (cause) => {
    try {
      win.sessionStorage.setItem('yak-reload', cause)
    } catch { /* a sandboxed page's reload is counted without its cause */ }
  }
  let api = new URL(
    script.dataset.yakApi || script.dataset.yakAt,
    location.href,
  )
  if (script.dataset.yakRepair != null) {
    followRepair(win, api, script.dataset.yakRepair)
  }
  copyControls(win, at, api)
  let save = reloadState(win, at)
  let reload = (cause) => {
    if (!save()) return false
    stamp(cause)
    location.reload()
    return true
  }
  let report = (error) => caught(error, 'app page update', undefined, win)
  let link = script.dataset.yakDraft
  let apply = updater(win, at, link)
  let timer = win.setTimeout.bind(win)
  let clear = (id) => win.clearTimeout?.(id)
  let ready = (fn) => {
    if (document.readyState == 'loading') {
      document.addEventListener('DOMContentLoaded', fn, { once: true })
    } else fn()
  }
  let following = () => {
    let framed = win.parent != null && win.parent != win
    let queue
    let pending
    let edits = new Map()
    let reloadDraft = () => reload('draft')
    let follow = async (news) => {
      if (!news.files.length) return reloadDraft()
      let signal = AbortSignal.timeout(12000)
      try {
        let pairs = previewSheets(document, at, news.files)
        if (pairs) {
          await swapSheets(pairs, signal)
          return
        }
        let scripts = news.files.filter(({ path }) => isCode(path))
          .flatMap(({ path, entries }) => entries?.length ? entries : [path])
        let took = await apply(
          { styles: false, scripts, edits: [...edits.values()] },
          signal,
        )
        if (took == 'retry') {
          timer(() => {
            if (news == pending) applyDraft(news)
          }, 2000)
          return
        }
        if (took) return
      } catch (error) {
        report(error)
        return
      }
      reloadDraft()
    }
    let applyDraft = (news) => {
      let work = queue ? queue.then(() => follow(news)) : follow(news)
      queue = work
      work.finally(() => {
        if (queue == work) queue = undefined
      })
    }
    let took = (news) => {
      if (news.link != link || !Array.isArray(news.files)) return
      if (framed) {
        win.parent.postMessage({
          'yak-draft': {
            files: news.files.map((f) => ({ path: f.path, sha: f.sha })),
            at: news.at,
          },
        }, '*')
      }
      // Each file with the address it serves at; a page that took the write
      // and could not use it calls `reload`, the one this page would have had.
      let files = news.files.map((file) => ({
        ...file,
        url: String(new URL(file.path, at)),
        ...(file.entries
          ? {
            entries: file.entries.map((entry) => String(new URL(entry, at))),
          }
          : {}),
      }))
      let event = new win.CustomEvent('yak-draft', {
        detail: { ...news, files },
        cancelable: true,
      })
      event.reload = reloadDraft
      if (!win.dispatchEvent(event)) return
      for (let file of news.files) edits.set(file.path, file)
      pending = news
      applyDraft(news)
    }
    let door = new URL('api/ws', api)
    door.protocol = door.protocol == 'https:' ? 'wss:' : 'ws:'
    let wait = 1000
    let connect = () => {
      let socket = new win.WebSocket(door)
      socket.addEventListener('open', () => {
        wait = 1000
      })
      socket.addEventListener('message', ({ data }) => {
        if (typeof data != 'string' || !data.startsWith('{"draft":')) return
        try {
          took(JSON.parse(data).draft)
        } catch { /* a malformed packet is not a write */ }
      })
      socket.addEventListener('close', () => {
        timer(connect, wait)
        wait = Math.min(wait * 2, 30000)
      })
    }
    connect()
  }
  if (link) return following()
  let door = new URL('api/release', api)
  door.searchParams.set('version', String(version))
  door.searchParams.set('hot', '1')
  let socketDoor = new URL('api/ws', api)
  let latest = version
  let announced
  let busy = false
  let again = false
  let retry
  let delay = 1000
  let failed = false
  let visibleAt = -Infinity
  let box
  // A page running an older platform client, or older platform scripts
  // (this one, the reporter and the rest woven into the page), than the
  // release check names loads again once out of sight, its fields and place
  // kept (release-state.js). In view, or playing sound or video, it waits.
  let loaded = clientOf(document, at)
  let worn = script.dataset.yakScripts
  let behind = false
  let catchUp = () => {
    if (
      behind && document.visibilityState == 'hidden' && !playing(document)
    ) reload('platform')
  }
  let dismissed = (n) => {
    try {
      return win.sessionStorage.getItem(`yak-release:${door.pathname}:${n}`) ==
        'dismissed'
    } catch {
      return false
    }
  }
  let notice = ({ version: n, reload: level }) => {
    if (level == 'optional' && dismissed(n)) return
    ready(() => {
      if (n != latest) return
      box?.remove()
      box = document.createElement('div')
      box.id = 'yak-release'
      box.setAttribute('role', 'status')
      // In document flow, never an overlay: input stays reachable and copyable.
      let dark = win.matchMedia?.('(prefers-color-scheme: dark)').matches
      box.style.cssText =
        'display:flex;align-items:center;gap:1rem;flex-wrap:wrap;' +
        'padding:.7rem 1rem;box-sizing:border-box;' +
        "font:500 .95rem/1.5 'Nunito',system-ui,sans-serif;" +
        (dark
          ? 'background:#2b231f;color:#f1e6d8'
          : 'background:#fdf7ee;color:#523828')
      let words = document.createElement('span')
      words.textContent = level == 'required'
        ? 'This app has changed. Reload to keep using it'
        : 'A new version of this app is out'
      let button = (text, press) => {
        let b = document.createElement('button')
        b.type = 'button'
        b.textContent = text
        b.style.cssText = 'font:inherit;color:inherit;background:transparent;' +
          'border:1px solid currentColor;border-radius:.4rem;padding:.2rem .6rem;cursor:pointer'
        b.addEventListener('click', press)
        return b
      }
      box.append(
        words,
        button('Reload', () => {
          if (!reload('release')) {
            words.textContent =
              'Save or clear password and file fields before reloading.'
          }
        }),
      )
      if (level == 'optional') {
        box.append(button('Dismiss', () => {
          try {
            win.sessionStorage.setItem(
              `yak-release:${door.pathname}:${n}`,
              'dismissed',
            )
          } catch { /* a tab without storage can still dismiss this notice */ }
          box.remove()
        }))
      }
      document.body.prepend(box)
    })
  }
  // A page can reach HTTP while its socket is still down. Retry an
  // unanswered check in a visible tab without polling on a healthy page.
  let later = () => {
    if (retry != null || document.visibilityState != 'visible') return
    retry = timer(() => {
      retry = undefined
      if (document.visibilityState == 'visible') check()
    }, delay)
    delay = Math.min(delay * 2, 30000)
  }
  let check = async () => {
    if (busy) {
      again = true
      return
    }
    clear(retry)
    retry = undefined
    busy = true
    let stop = new AbortController()
    let deadline = timer(() => stop.abort(), 10000)
    try {
      let release
      try {
        let res = await win.fetch(door, {
          cache: 'no-store',
          credentials: 'same-origin',
          signal: stop.signal,
        })
        failed = res.status >= 500 || res.status == 408 || res.status == 429
        if (!res.ok) return
        release = await res.json()
      } catch (error) {
        if (!unanswered(error)) throw error
        failed = true
        return
      }
      behind = !!loaded && typeof release.client == 'string' &&
          release.client != loaded ||
        !!worn && typeof release.scripts == 'string' &&
          release.scripts != worn
      catchUp()
      if (!Number.isSafeInteger(release.version) || release.version == latest) {
        return
      }
      let accept = () => {
        latest = version = release.version
        document.documentElement.dataset.yakVersion = String(version)
        door.searchParams.set('version', String(version))
        box?.remove()
        box = undefined
      }
      if (release.reload != 'optional' && release.reload != 'required') {
        return accept()
      }
      if (announced != release.version) {
        announced = release.version
        let event = new win.CustomEvent('yak-release', {
          detail: release,
          cancelable: true,
        })
        event.reload = () => reload('release')
        if (!win.dispatchEvent(event)) {
          latest = release.version
          return
        }
      }
      if (release.update && release.reload == 'optional') {
        await new Promise(ready)
        let took = await apply(
          { ...release.update, version: release.version },
          stop.signal,
        )
        if (took == 'retry') {
          failed = true
          return
        }
        if (took) return accept()
      }
      latest = release.version
      notice(release)
    } catch (error) {
      // The check's own deadline is no answer for now either.
      if (!stop.signal.aborted) report(error)
      failed = true
    } finally {
      clear(deadline)
      busy = false
      if (again) {
        again = false
        check()
      } else if (failed) later()
      else delay = 1000
    }
  }
  let Native = win.WebSocket
  if (Native) {
    win.WebSocket = new Proxy(Native, {
      construct(target, args, next) {
        let socket = Reflect.construct(target, args, next)
        let url = new URL(args[0], location.href)
        if (
          url.host == socketDoor.host && url.pathname == socketDoor.pathname &&
          url.protocol == (socketDoor.protocol == 'https:' ? 'wss:' : 'ws:')
        ) {
          socket.addEventListener('open', check)
          socket.addEventListener('close', ({ code, wasClean }) => {
            if (!wasClean || (code != 1000 && code != 1005)) later()
          })
          socket.addEventListener('message', ({ data }) => {
            // Position relays only pay this prefix check, not JSON parsing.
            if (typeof data != 'string' || !data.startsWith('{"release":')) {
              return
            }
            try {
              let n = JSON.parse(data).release?.version
              if (Number.isSafeInteger(n) && n != latest) check()
            } catch { /* a malformed packet is not a release */ }
          })
        }
        return socket
      },
    })
  }
  let returned = () => {
    if (document.visibilityState != 'visible') return
    let now = (win.Date ?? Date).now()
    if (!failed && now - visibleAt < 60000) return
    visibleAt = now
    check()
  }
  document.addEventListener('visibilitychange', returned)
  document.addEventListener('visibilitychange', catchUp)
  on('online', () => {
    if (failed && document.visibilityState == 'visible') check()
  })
  on('pageshow', (event) => {
    if (event.persisted) returned()
  })
}
