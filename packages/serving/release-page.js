import { parseUrl } from '@yaks/fp'
import { caught } from '@yaks/client/caught'
import { Idiomorph } from 'idiomorph'
import { unanswered } from './release-fetch.js'
import { withPageState } from './release-state.js'
import { previewHref, stylesheetLinks, swapSheets } from './release-sheets.js'

let platform =
  'script[data-yak-at], script#yak-storage, script[src$="/api/storage.js"]'
let scriptTags = (doc) =>
  [...doc.querySelectorAll('script')].filter((el) => !el.matches(platform))
let appPath = (url, at) => {
  if (url.origin != at.origin || !url.pathname.startsWith(at.pathname)) {
    return null
  }
  let path = url.pathname.slice(at.pathname.length)
    .replace(/^api\/assets\/[^/]+\//, '')
  try {
    return decodeURIComponent(path)
  } catch {
    return null
  }
}
let urlOf = (el, attr, base) => parseUrl(el.getAttribute(attr) ?? '', base)
let attributes = (el, skip) =>
  [...el.attributes]
    .filter(({ name }) => !skip.includes(name))
    .map(({ name, value }) => [name, value]).sort(([a], [b]) =>
      a.localeCompare(b)
    )

// The platform rewrites local import-map addresses to immutable files.
// Their paths stay stable across releases; the manifest detects code changes.
let scriptText = (el, at) => {
  let text = el.textContent
  if (el.getAttribute('type') != 'importmap') return text
  return text.replace(/"([^"]+)"/g, (whole, ref) => {
    if (!ref.startsWith(at.pathname)) return whole
    let stable = ref.slice(at.pathname.length)
      .replace(/^(api\/assets\/)(?:[a-f0-9]{64}|[a-f0-9-]{36})\//, '$1')
      .replace(/^api\/client\.[a-f0-9]{10}\.js$/, 'api/client.js')
    return JSON.stringify(at.pathname + stable)
  })
}

let watchedScripts = (doc, base, at) =>
  scriptTags(doc).map((el) => {
    let url = el.hasAttribute('src') ? urlOf(el, 'src', base) : null
    let path = url && appPath(url, at)
    return {
      el,
      url,
      path,
      hot: path && el.getAttribute('type') == 'module' &&
        el.hasAttribute('data-yak-hot'),
      shape: JSON.stringify([
        path ? path + url.search : url?.href,
        attributes(el, ['src', 'nonce']),
        scriptText(el, at),
      ]),
    }
  })

// A declaration on both pages is required. A changed dependency is only
// accepted when the preview knows which entry it rebuilt.
let modules = (was, next, files) => {
  if (was.length != next.length) return null
  let changed = new Set(files)
  let run = []
  for (let [i, prior] of was.entries()) {
    let script = next[i]
    if (prior.shape != script.shape) return null
    if (!changed.has(script.path)) continue
    if (!prior.hot || !script.hot) return null
    run.push(script)
  }
  return files.every((path) => run.some((script) => script.path == path))
    ? run
    : null
}

let runModule = (doc, { el, url }, signal) =>
  new Promise((resolve, reject) => {
    let tag = doc.createElement('script')
    for (let [name, value] of attributes(el, ['src'])) {
      tag.setAttribute(name, value)
    }
    tag.src = url.href
    let done = (error) => {
      signal?.removeEventListener('abort', abort)
      tag.remove()
      if (error) {
        reject(error)
      } else resolve()
    }
    let abort = () => done(signal.reason)
    if (signal?.aborted) return abort()
    signal?.addEventListener('abort', abort, { once: true })
    tag.onload = () => done()
    tag.onerror = () => done(new Error('Updated app module could not load'))
    doc.head.append(tag)
  })

let baseOf = (doc, href) =>
  parseUrl(doc.querySelector('base[href]')?.getAttribute('href') ?? '', href)
    ?.href ?? href

let changedSheets = (doc, next, base) => {
  let was = stylesheetLinks(doc)
  let fresh = stylesheetLinks(next)
  if (was.length != fresh.length) return null
  return fresh.flatMap((el, i) => {
    let href = urlOf(el, 'href', base)?.href
    let old = was[i]
    if (!href || href == urlOf(old, 'href', doc.baseURI)?.href) return []
    let sheet = el.cloneNode()
    sheet.setAttribute('href', href)
    return [[old, sheet]]
  })
}

// The release already rewrites most asset URLs. A preview or a page with
// its own base can still use bare URLs, which need the hash of the new bytes.
let refreshedAssets = (doc, base, at, files) => {
  for (
    let [selector, attr] of [['link[href]', 'href'], ['[src]', 'src'], [
      'video[poster]',
      'poster',
    ]]
  ) {
    for (let el of doc.querySelectorAll(selector)) {
      let url = urlOf(el, attr, base)
      let sha = url &&
        !url.pathname.slice(at.pathname.length).startsWith('api/assets/') &&
        files.get(appPath(url, at))
      if (sha) el.setAttribute(attr, previewHref(url, sha))
    }
  }
}

let keepEmptyRoot = (old, next) =>
  old.id && old.children.length && old.id == next.id &&
  !next.firstChild && /^(div|main|section)$/i.test(old.localName)

export let pageUpdates = (win, at, link, morph = Idiomorph.morph) => {
  let doc = win.document
  let seen
  let files = new Map()
  return async ({ version, styles, scripts, edits = [] }, signal) => {
    let href = win.location.href
    let live = watchedScripts(doc, doc.baseURI, at)
    if (scripts.length && !live.some(({ hot }) => hot)) return false
    let html
    try {
      let response = await win.fetch(href, {
        cache: 'no-store',
        credentials: link ? 'omit' : 'same-origin',
        headers: { accept: 'text/html' },
        // A page whose address now redirects reloads to land on its new one.
        redirect: 'manual',
        signal,
      })
      if (link && response.status == 202) return 'retry'
      if (response.status >= 500 || response.status == 429) {
        throw new Error(`Updated page answered HTTP ${response.status}`)
      }
      if (
        !response.ok ||
        !response.headers.get('content-type')?.startsWith('text/html')
      ) return false
      html = await response.text()
    } catch (error) {
      if (unanswered(error)) return 'retry'
      throw error
    }
    let next = new win.DOMParser().parseFromString(html, 'text/html')
    let tag = [...next.querySelectorAll('script[data-yak-at]')].find((el) =>
      new URL(el.dataset.yakAt, href).href == at.href
    )
    if (link && !next.querySelector('script[data-yak-draft]')) return false
    if (!link && Number(tag?.dataset.yakVersion) != version) {
      // The release pointer can move before the edge's HTML has been replaced.
      return tag ? 'retry' : false
    }

    let base = baseOf(next, href)
    let fresh = watchedScripts(next, base, at)
    let run = modules(seen ?? live, fresh, scripts)
    if (!run) return false
    for (let { path, sha } of edits) files.set(path, sha)
    refreshedAssets(next, base, at, files)
    let sheets = changedSheets(doc, next, base)
    if (sheets) await swapSheets(sheets, signal)
    if (!styles || !sheets) {
      // Only explicitly opted-in modules are executed, separately below.
      next.querySelectorAll('script').forEach((el) => el.remove())
      withPageState(win, next, (callbacks) => {
        morph(doc.documentElement, next.documentElement, {
          head: { style: 'morph' },
          restoreFocus: false,
          callbacks: {
            ...callbacks,
            beforeNodeRemoved: (node) =>
              node.localName != 'script' && callbacks.beforeNodeRemoved(node),
            beforeNodeMorphed: (old, fresh) =>
              old.localName != 'script' && !keepEmptyRoot(old, fresh) &&
              callbacks.beforeNodeMorphed(old, fresh),
          },
        })
      })
    }
    for (let script of run) {
      if (link) {
        script.url = urlOf(script.el, 'src', base)
        script.url = new URL(
          previewHref(script.url, files.get(script.path) ?? edits.at(-1).sha),
        )
      } else if (
        script.url.href == live.find((el) => el.path == script.path)?.url.href
      ) {
        // An explicit base or a worker can still serve a module at a bare URL.
        script.url.searchParams.set('yak-release', String(version))
      }
      try {
        await runModule(doc, script, signal)
      } catch (error) {
        caught(error, 'app module update', undefined, win)
        return false
      }
    }
    seen = fresh
    return true
  }
}
