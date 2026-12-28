// What a source of news says is new. A feed (RSS or Atom), a changelog in
// Markdown and a changelog page in HTML all come down to one list of dated
// entries, newest kept, so a reader of many sources sees only what changed and
// never the megabytes around it.
//
// Feeds are cut into items by their tags before anything is parsed: some run to
// ten megabytes, and only the few items inside the window are worth a parser.

import { DOMParser } from 'linkedom'

/** One thing a source published. */
export type Entry = {
  title: string
  /** its own address, or the source's where it names none */
  url: string
  /** when, in milliseconds; absent where the source gives no date */
  at?: number
  /** its opening words, as plain text */
  text: string
}

let words = (html: string): string =>
  new DOMParser().parseFromString(
    `<html><body>${html}</body></html>`,
    'text/html',
  ).body.textContent ?? ''

/// flat('  a\n  b ') -> 'a b'
/** Text on one line, its spaces single. */
export let flat = (text: string): string => text.trim().replace(/\s+/g, ' ')

let plain = (html: string): string =>
  flat(words(
    html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
      .replace(/<[^>]*>/g, ' '),
  ))

let CDATA = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/

// The markup a feed's element holds: inside CDATA as it is, else escaped once.
let field = (item: string, ...names: string[]): string => {
  for (let name of names) {
    let got = item.match(
      new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'),
    )?.[1]
    if (got?.trim()) return got.match(CDATA)?.[1] ?? words(got)
  }
  return ''
}

let when = (text: string): number | undefined => {
  let at = Date.parse(text.trim())
  return Number.isNaN(at) ? undefined : at
}

let linkOf = (item: string): string => {
  let links = [...item.matchAll(/<link\b([^>]*)>/gi)].map((m) => m[1])
  let own = links.find((l) => /rel=["']alternate/i.test(l)) ??
    links.find((l) => /href=/i.test(l) && !/rel=/i.test(l))
  let href = own?.match(/href=["']([^"']*)/i)?.[1]
  return (href ? words(href) : field(item, 'link')).trim()
}

let ITEM = /<(item|entry)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi

/** What a source holds that is new, and the date of its newest entry, which
 * tells a quiet source from an abandoned one. */
export type News = { entries: Entry[]; newest?: number }

let later = (a: number | undefined, b: number | undefined) =>
  a == null || b == null ? a ?? b : Math.max(a, b)

/** The entries of an RSS or Atom feed published since `since`, and those it
 * gives no date. */
export let fed = (xml: string, url: string, since: number): News => {
  let newest: number | undefined
  let entries: Entry[] = []
  for (let [item] of xml.matchAll(ITEM)) {
    let at = when(field(item, 'pubDate', 'published', 'updated', 'dc:date'))
    newest = later(newest, at)
    if (at != null && at < since) continue
    let title = plain(field(item, 'title'))
    if (!title && at == null) continue
    entries.push({
      title,
      url: linkOf(item) || url,
      ...at == null ? {} : { at },
      text: plain(
        field(item, 'description', 'summary', 'content', 'content:encoded'),
      ),
    })
  }
  return { entries, newest }
}

let MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')
let MONTH = '(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?:[a-z]*)\\.?'
let ISO = /^(\d{4})-(\d\d)-(\d\d)(?!\d)/
let MDY = new RegExp(`^${MONTH} (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})\\b`, 'i')
let DMY = new RegExp(`^(\\d{1,2}) ${MONTH},? (\\d{4})\\b`, 'i')
let MD = new RegExp(`^${MONTH} (\\d{1,2})$`, 'i')
let MY = new RegExp(`^${MONTH},? (\\d{4})$`, 'i')

let day = (y: string, m: string | number, d: string): number =>
  Date.UTC(
    Number(y),
    typeof m == 'number' ? m : MONTHS.indexOf(m.slice(0, 3).toLowerCase()),
    Number(d),
  )

/// dated('December 22, 2026') -> Date.UTC(2026, 11, 22)
/// dated('17 Dec 2026') -> Date.UTC(2026, 11, 17)
/// dated('2026-12-16.preview') -> Date.UTC(2026, 11, 16)
/// dated('Dec 21', '2026') -> Date.UTC(2026, 11, 21)
/// dated('Dec 21') -> undefined
/** The day a heading opens with. `year` is the one the page last named, for a
 * page that groups its days under months. */
export let dated = (text: string, year?: string): number | undefined => {
  let m = text.match(ISO)
  if (m) return day(m[1], Number(m[2]) - 1, m[3])
  if ((m = text.match(MDY))) return day(m[3], m[1], m[2])
  if ((m = text.match(DMY))) return day(m[3], m[2], m[1])
  if (year && (m = text.match(MD))) return day(year, m[1], m[2])
}

// A line that can head a day: a Markdown heading, a line all in bold, or a
// line that is little more than a date. A bold date inside a sentence is prose.
let heading = (line: string): string => {
  let text = line.replace(/^[\s#*_]+/, '').replace(/[\s*_]+$/, '')
  return /^\s*(#|\*\*[^*]+\*\*\s*$)/.test(line) || text.length < 20 ? text : ''
}

/** The days of a changelog written as text, each from its date to the next:
 * those since `since`, and the newest day it names at all. */
export let days = (text: string, url: string, since: number): News => {
  let year: string | undefined
  let newest: number | undefined
  let entries: (Entry & { lines: string[] })[] = []
  let open: { lines: string[] } | undefined
  for (let line of text.split('\n')) {
    let head = heading(line)
    let month = head.match(MY)
    if (month) year = month[2]
    let at = head ? dated(head, year) : undefined
    if (at == null) {
      open?.lines.push(line)
      continue
    }
    newest = later(newest, at)
    let entry = { title: head, url, at, text: '', lines: [] }
    open = entry
    if (at >= since) entries.push(entry)
  }
  return {
    newest,
    entries: entries.map(({ lines, ...entry }) => ({
      ...entry,
      text: flat(lines.join(' ')),
    })),
  }
}

let BLOCK = /<\/?(?:p|div|li|ul|ol|h[1-6]|section|article|tr|time|br)\b[^>]*>/gi

/** An HTML page as lines of text, one to a block. */
export let lined = (html: string): string =>
  html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
    .replace(BLOCK, '\n')
    .replace(/<[^>]*>/g, ' ')
    .split('\n').map((l) => l.trim() && flat(words(l))).filter(Boolean)
    .join('\n')

/** What a source published since `since`, whichever of the three it is. A
 * document with nothing to read as an entry throws: a page that changed shape
 * is a failure, not a quiet day. */
export let read = (body: string, url: string, since: number): News => {
  let opens = body.slice(0, 2000)
  let got = /<(rss|feed|rdf:RDF)\b/i.test(opens) ? fed(body, url, since) : days(
    /<(!doctype html|html)\b/i.test(opens) ? lined(body) : body,
    url,
    since,
  )
  if (got.newest == null && !got.entries.length) {
    throw new Error('no dated entries found')
  }
  return got
}
