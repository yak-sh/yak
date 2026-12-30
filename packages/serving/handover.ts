/**
 * What a browser kept at a space's old address, handed to its new one.
 *
 * A renamed space is a new origin, so local storage, a tab's own storage and
 * IndexedDB (settings, unsent text, writes waiting to be sent) stay behind.
 * A browser that has opened a page of the space at the old name (it holds
 * `yak_space` there, @yaks/identity/site-data) is answered its next page there
 * with `leaving` in place of the redirect: the page frames `ARRIVE` at the new
 * name, passes it everything the old origin holds, and goes on to the address
 * asked for. Everyone else, a crawler included, is redirected.
 *
 * The frame keeps what the new origin has already and adds the rest, so a
 * handover cut short is simply made again. Nothing is removed at the old name.
 * Both names are one site, so the frame reaches the new origin's own storage.
 *
 * @module
 */
import { claimed, LEFT, SPACE } from '@yaks/identity/site-data'
import { cookieValue } from '@yaks/platform/cookie'
import { type Host, spaceHost } from '@yaks/platform/host'
import { navigating, OURS } from '@yaks/platform/routes'

/** Where the new name takes what the old one, `?from=<name>`, hands it. */
export let ARRIVE: string = `${OURS}/arrive`

/** Whether this browser still has something to hand from here to `host`. */
export let leaves = (req: Request, host: string): boolean => {
  let cookies = req.headers.get('cookie')
  return navigating(req) && !!cookieValue(cookies, SPACE) &&
    cookieValue(cookies, LEFT) != host
}

/** Reads everything this origin keeps, passes it to the frame and goes on. A
 * handover that takes too long is left for the next visit. */
export let leavingProgram: string = `async (to, now, from) => {
  let LONGEST = 6000
  let go = () => location.replace(to + location.hash)
  let late = setTimeout(go, LONGEST)
  let ask = (r) => new Promise((ok, no) => {
    r.onsuccess = () => ok(r.result)
    r.onerror = () => no(r.error)
  })
  let all = (s) => Object.fromEntries(
    Array.from({ length: s.length }, (_, i) => s.key(i)).map((k) => [k, s.getItem(k)]),
  )
  let base = async ({ name }) => {
    let db = await ask(indexedDB.open(name))
    try {
      let stores = await Promise.all([...db.objectStoreNames].map(async (at) => {
        let s = db.transaction(at).objectStore(at)
        let [keys, rows] = await Promise.all([ask(s.getAllKeys()), ask(s.getAll())])
        return {
          name: at, keyPath: s.keyPath, autoIncrement: s.autoIncrement, keys, rows,
          indexes: [...s.indexNames].map((n) => {
            let { name, keyPath, unique, multiEntry } = s.index(n)
            return { name, keyPath, unique, multiEntry }
          }),
        }
      }))
      return { name, version: db.version, stores }
    } finally {
      db.close()
    }
  }
  try {
    let frame = document.createElement('iframe')
    frame.hidden = true
    let heard = (what) => new Promise((ok) => addEventListener('message', (e) => {
      if (e.origin == now && e.source == frame.contentWindow && e.data == what) ok()
    }))
    let ready = heard('ready'), done = heard('done')
    frame.src = from
    document.body.append(frame)
    let named = await indexedDB.databases?.() ?? []
    let bases = await Promise.all(named.map(base))
    await ready
    frame.contentWindow.postMessage(
      { local: all(localStorage), tab: all(sessionStorage), bases }, now,
    )
    await done
    document.cookie = '${LEFT}=' + new URL(now).host +
      '; Path=/; Max-Age=34560000; Secure; SameSite=Lax'
  } catch (error) {
    console.warn('yaks.app: what this browser kept here was not moved', error)
  }
  clearTimeout(late)
  go()
}`

/** Adds what the old origin `was` kept to this one, keeping what is here. A
 * draft's or a waiting write's own address, which says whose it is, is
 * rewritten to this origin; what a person wrote is left as it was. */
export let arrivingProgram: string = `(was) => {
  let here = location.origin
  let moved = (s) => typeof s == 'string' ? s.replaceAll(was, here) : s
  let ask = (r) => new Promise((ok, no) => {
    r.onsuccess = () => ok(r.result)
    r.onerror = () => no(r.error)
  })
  let put = (s, held) => {
    for (let [k, v] of Object.entries(held)) {
      if (s.getItem(moved(k)) == null) s.setItem(moved(k), v)
    }
  }
  let row = (r, key) => r && typeof r == 'object' && [key].flat().some((k) => k in r) || r?.scope
    ? { ...r, ...Object.fromEntries([key, 'scope'].flat().filter((k) => k in r).map((k) => [k, moved(r[k])])) }
    : r
  let open = async (base) => {
    let r = indexedDB.open(moved(base.name), base.version)
    r.onupgradeneeded = () => {
      for (let s of base.stores) {
        if (r.result.objectStoreNames.contains(s.name)) continue
        let at = r.result.createObjectStore(s.name, { keyPath: s.keyPath, autoIncrement: s.autoIncrement })
        for (let i of s.indexes) at.createIndex(i.name, i.keyPath, i)
      }
    }
    // One made here since by newer code keeps its own shape.
    return await ask(r).catch((error) => {
      if (error?.name != 'VersionError') throw error
      return ask(indexedDB.open(moved(base.name)))
    })
  }
  let fill = async (base) => {
    let db = await open(base)
    try {
      let held = base.stores.filter((s) => db.objectStoreNames.contains(s.name))
      if (!held.length) return
      let tx = db.transaction(held.map((s) => s.name), 'readwrite')
      let over = new Promise((ok, no) => {
        tx.oncomplete = ok
        tx.onabort = () => no(tx.error)
      })
      for (let s of held) {
        let at = tx.objectStore(s.name)
        s.rows.forEach((r, i) => {
          let add = at.keyPath == null ? at.add(row(r, []), moved(s.keys[i])) : at.add(row(r, at.keyPath))
          // A row already here stands.
          add.onerror = (e) => {
            e.preventDefault()
            e.stopPropagation()
          }
        })
      }
      await over
    } finally {
      db.close()
    }
  }
  addEventListener('message', async (e) => {
    if (e.origin != was || e.source != parent) return
    put(localStorage, e.data.local)
    put(sessionStorage, e.data.tab)
    await Promise.all(e.data.bases.map(fill))
    parent.postMessage('done', was)
  })
  parent.postMessage('ready', was)
}`

let said = (...args: string[]) =>
  args.map((a) => JSON.stringify(a).replaceAll('<', '\\u003c')).join(', ')
let attr = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')

let page = (body: string, policy: string) =>
  new Response(
    '<!doctype html><html><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width">' +
      '<meta name="color-scheme" content="light dark">' +
      `<title>Opening…</title></head><body>${body}</body></html>`,
    {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'private, no-store',
        'content-security-policy': policy,
        'x-robots-tag': 'noindex',
      },
    },
  )

/** The page at the old name, asked at `url`, on its way to `to`. */
export let leaving = (url: string, to: string): Response => {
  let old = new URL(url).hostname.split('.')[0]
  let { origin } = new URL(to)
  return page(
    `<noscript><meta http-equiv="refresh" content="0;url=${attr(to)}">` +
      `<a href="${attr(to)}">Continue</a></noscript>` +
      `<script>(${leavingProgram})(${
        said(to, origin, `${origin}${ARRIVE}?from=${old}`)
      })</script>`,
    `frame-src ${origin}`,
  )
}

/** What a host lends to take a handover: the space now living at a name, and
 * the one that left it and still answers there. */
export type Arriving = {
  space: (slug: string) => Promise<{ eid: string; store: string } | null>
  formerly: (slug: string) => Promise<{ eid: string } | null>
}

/** The frame at the space `slug`, for the old name `req` says; null where
 * that name is not one this space left. Only a page there may frame it. */
export let arriving = async (
  req: Request,
  slug: string,
  dir: Arriving,
  env: Host = {},
): Promise<Response | null> => {
  let old = new URL(req.url).searchParams.get('from')
  if (req.method != 'GET' || !old || old == slug) return null
  let [here, was] = await Promise.all([dir.space(slug), dir.formerly(old)])
  if (!here || here.eid != was?.eid) return null
  let origin = `https://${spaceHost(env, old)}`
  // Claimed before anything is put here, so a name another space's pages were
  // seen at is cleared of theirs now and not of this after.
  return claimed(
    req,
    page(
      `<script>(${arrivingProgram})(${said(origin)})</script>`,
      `frame-ancestors ${origin}`,
    ),
    here.store,
  )
}
