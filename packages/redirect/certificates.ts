/**
 * A certificate at Google Certificate Manager for each name sent on, for a
 * host behind Google's load balancer. A name is authorized by a DNS record, so
 * its certificate is issued while the name still points at its old site.
 *
 * Each name goes through three things of one id: an authorization, which says
 * the record its DNS needs; a certificate, asked for once that record answers;
 * and an entry in the load balancer's certificate map. The name is `ready` once
 * the load balancer answers HTTPS for it ten times in a row. The list's host is
 * told both.
 *
 * @module
 */
import { type Clock, pause, system } from '@yaks/fp'
import type { Send } from './google.ts'

/** The DNS record that lets a name's certificate be issued and renewed. */
export type Proof = { type: string; name: string; content: string }

/** How a name's certificate stands: the record its DNS needs, where it needs
 * one, and whether the name would be served over HTTPS once it points here. */
export type Standing = { record?: Proof; ready: boolean }

/** Tell the list's host how names stand. */
export type Report = (names: Record<string, Standing>) => Promise<unknown>

/** What certificates are kept through. */
export type CertificatePorts = {
  /** the certificate map, `projects/…/locations/global/certificateMaps/…` */
  map: string
  /** a request to Google as this service */
  send: Send
  /** whether DNS answers a record */
  points: (record: Proof) => Promise<boolean>
  /** whether the load balancer answers HTTPS for a name */
  serves: (name: string) => Promise<boolean>
  report: Report
  failed: (error: unknown) => void
  clock?: Clock
}

const API = 'https://certificatemanager.googleapis.com/v1/'

// How often every name is reported again, since one may have been let go and
// connected again between two looks at the list.
const AGAIN = 600_000

// How often certificates of names no longer sent on are looked for, and how
// long one stays off the list before it goes. Its authorization is kept, so a
// name put back needs no other DNS record.
const TIDY = 3_600_000
const GONE = 86_400_000

// A new certificate reaches Google's servers one by one: HTTPS for a name came
// and went for half a minute on 2026-12-31. So a name is ready after this many
// handshakes in a row, this far apart.
const STEADY = 10
const APART = 3_000

let idOf = async (name: string): Promise<string> => {
  let hash = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(name)),
  )
  return `r-${
    [...hash.slice(0, 20)].map((b) => b.toString(16).padStart(2, '0')).join('')
  }`
}

/** Tells the list's host how names stand: what is new, and all of it again now
 * and then. */
export let telling = (
  p: { report: Report; failed: (error: unknown) => void; clock?: Clock },
): (standing: Map<string, Standing>) => Promise<void> => {
  let clock = p.clock ?? system
  let told = new Map<string, string>()
  let at = clock.now()
  return async (standing) => {
    if (clock.now() - at >= AGAIN) told.clear(), at = clock.now()
    for (let name of told.keys()) if (!standing.has(name)) told.delete(name)
    let news = [...standing].filter(([name, s]) =>
      told.get(name) != JSON.stringify(s)
    )
    if (!news.length) return
    try {
      await p.report(Object.fromEntries(news))
      for (let [name, s] of news) told.set(name, JSON.stringify(s))
    } catch (error) {
      p.failed(error)
    }
  }
}

/** Keeps a certificate for each name it is given, run again and again. */
export let certificates = (
  p: CertificatePorts,
): (names: string[]) => Promise<void> => {
  let clock = p.clock ?? system
  let parent = p.map.split('/certificateMaps/')[0]
  let standing = new Map<string, Standing>()
  let tell = telling(p)
  let missing = new Map<string, number>()
  let tidiedAt = -Infinity

  let said = async (r: Response): Promise<Record<string, unknown>> => {
    let text = await r.text()
    if (!r.ok) {
      throw new Error(`redirect: Certificate Manager ${r.status} ${text}`)
    }
    return JSON.parse(text)
  }
  let got = async (path: string) => {
    let r = await p.send(API + path)
    if (r.status != 404) return await said(r)
    await r.body?.cancel()
  }
  // Another region may make the same thing at once, which is as good.
  let made = async (within: string, key: string, id: string, body: unknown) => {
    let path = `${within}/${id}`
    let had = await got(path)
    if (had) return had
    let r = await p.send(`${API}${within}?${key}=${id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (r.status == 409) await r.body?.cancel()
    else await said(r)
    for (let i = 0; i < 10; i++) {
      await pause(2_000, clock)
      let now = await got(path)
      if (now) return now
    }
    throw new Error(`redirect: ${path} is still being made`)
  }
  let removed = async (path: string) => {
    let r = await p.send(API + path, { method: 'DELETE' })
    if (r.status == 404) return void await r.body?.cancel()
    await said(r)
    for (let i = 0; i < 10; i++) {
      await pause(2_000, clock)
      if (!await got(path)) return
    }
    throw new Error(`redirect: ${path} is still being removed`)
  }

  let steady = async (name: string): Promise<boolean> => {
    for (let i = 0; i < STEADY; i++) {
      if (i) await pause(APART, clock)
      if (!await p.serves(name)) return false
    }
    return true
  }

  let brought = async (name: string): Promise<Standing> => {
    let id = await idOf(name)
    let record = standing.get(name)?.record
    if (!record) {
      let authorized = await made(
        `${parent}/dnsAuthorizations`,
        'dnsAuthorizationId',
        id,
        { domain: name, type: 'PER_PROJECT_RECORD' },
      )
      let r = authorized.dnsResourceRecord as
        | { name: string; type: string; data: string }
        | undefined
      if (!r) throw new Error(`redirect: no DNS record for ${name} yet`)
      let bare = (s: string) => s.replace(/[.]$/, '')
      record = { type: r.type, name: bare(r.name), content: bare(r.data) }
    }
    if (!await p.points(record)) return { record, ready: false }
    await made(`${parent}/certificates`, 'certificateId', id, {
      managed: {
        domains: [name],
        dnsAuthorizations: [`${parent}/dnsAuthorizations/${id}`],
      },
    })
    await made(
      `${p.map}/certificateMapEntries`,
      'certificateMapEntryId',
      id,
      { hostname: name, certificates: [`${parent}/certificates/${id}`] },
    )
    return { record, ready: await steady(name) }
  }

  // The certificate goes last, so a run cut off is taken up again.
  let tidied = async (names: Set<string>) => {
    let page = ''
    do {
      let { certificates = [], nextPageToken = '' } = await said(
        await p.send(
          `${API}${parent}/certificates?pageSize=500&pageToken=${page}`,
        ),
      ) as {
        certificates?: { name: string; managed?: { domains?: string[] } }[]
        nextPageToken?: string
      }
      for (let { name: path, managed } of certificates) {
        let id = path.split('/').at(-1)!
        let name = managed?.domains?.[0]
        // One made by hand is left alone.
        if (!name || id != await idOf(name)) continue
        if (names.has(name)) {
          missing.delete(name)
          continue
        }
        let since = missing.get(name) ?? clock.now()
        missing.set(name, since)
        if (clock.now() - since < GONE) continue
        await removed(`${p.map}/certificateMapEntries/${id}`)
        await removed(path)
        missing.delete(name)
      }
      page = encodeURIComponent(nextPageToken)
    } while (page)
  }

  return async (names) => {
    // No names is a list that could not be had.
    if (!names.length) return
    let on = new Set(names)
    for (let name of standing.keys()) {
      if (!on.has(name)) standing.delete(name)
    }
    let waiting = names.filter((n) => !standing.get(n)?.ready)
    for (let i = 0; i < waiting.length; i += 8) {
      await Promise.all(
        waiting.slice(i, i + 8).map((name) =>
          brought(name).then((s) => void standing.set(name, s), p.failed)
        ),
      )
    }
    await tell(standing)
    if (clock.now() - tidiedAt < TIDY) return
    tidiedAt = clock.now()
    await tidied(on).catch(p.failed)
  }
}
