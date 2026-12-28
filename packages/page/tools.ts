// `feed_read`: what many sources published since a time, in one call. Every
// source asked for is in the answer, with its news, its silence or its failure,
// so whoever reads it can't mistake a source nobody reached for a quiet one.

import type { Bundle, Comp, Graph } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { type Clock, system } from '@yaks/fp'
import type { Observe } from '@yaks/outside'
import { backoff, http } from '@yaks/outside/http'
import { bodyOf, decode, holding } from '@yaks/blob'
import { refuse } from '@yaks/tools/arguments'
import { type Entry, type News, read } from './feed.ts'

let AGENT = 'yaks-feed/1.0 (+https://yaks.app)'
let TWO_DAYS = 48 * 3600_000
// The largest feed followed so far is eleven megabytes.
let MOST = 32 * 1024 * 1024
// An entry of a feed is one item, linked to the rest of it. A day of a
// changelog is many, with nowhere else to read them.
let ITEM = 500
let DAY = 6000
let ENTRIES = 40

/** What the host lends the tool. */
export type Host = {
  report?: (
    error: unknown,
    context?: { fault?: string; tags?: Record<string, unknown> },
  ) => void | Promise<void>
  observed?: Observe
  fetch?: (request: Request) => Promise<Response>
  clock?: Clock
}

/** One source, read or not. */
export type Source = { url: string } & (News | { failed: string })

/// listed('- https://a.example/rss (A)\nSee https://b.example.') -> ['https://a.example/rss']
/** The addresses that open a list item in a Markdown body. */
export let listed = (body: string): string[] => [
  ...new Set(
    [...body.matchAll(/^\s*[-*]\s+<?(https?:\/\/[^\s>)]+)/gm)].map((m) => m[1]),
  ),
]

let got = async (url: string, host: Host): Promise<string> => {
  let res = await http(
    {
      service: new URL(url).hostname,
      name: 'feed',
      replay: { kind: 'read' },
      ...backoff([1000, 3000]),
    },
    (signal) =>
      (host.fetch ?? fetch)(
        new Request(url, { headers: { 'user-agent': AGENT }, signal }),
      ),
    { timeout: 30_000, clock: host.clock, observe: host.observed },
  )
  if (!res.ok) {
    await res.body?.cancel()
    throw new Error(`HTTP ${res.status}`)
  }
  let bytes = await holding(bodyOf(res), MOST)
  if (bytes instanceof Uint8Array) return decode(bytes)
  await bytes.stream.cancel()
  throw new Error(`more than ${MOST / 1024 / 1024} MB`)
}

/** Every source's news since `since`, all asked at once. One that fails is
 * reported, and says why in its place. */
export let gathered = (
  urls: string[],
  since: number,
  host: Host = {},
): Promise<Source[]> =>
  Promise.all(urls.map(async (url) => {
    try {
      return { url, ...read(await got(url, host), url, since) }
    } catch (error) {
      void host.report?.(error, { fault: `feed ${url}`, tags: { feed: url } })
      return {
        url,
        failed: error instanceof Error ? error.message : `${error}`,
      }
    }
  }))

let date = (at: number): string => new Date(at).toISOString().slice(0, 10)

let cut = (text: string, most: number): string =>
  text.length <= most
    ? text
    : `${text.slice(0, most)}… (${text.length - most} more characters there)`

let line = (source: string) => (e: Entry): string =>
  `- ${e.at == null ? 'undated' : date(e.at)} ${e.title}` +
  (e.url == source ? '' : ` ${e.url}`) +
  (e.at == null || !e.text.includes(' ')
    ? ''
    : `\n  ${cut(e.text, e.url == source ? DAY : ITEM)}`)

/** The sources in words: the count first, then each with its entries. */
export let told = (sources: Source[], since: number): string => {
  let failed = sources.filter((s) => 'failed' in s).length
  let head = `Read ${sources.length - failed} of ${sources.length} sources ` +
    `since ${new Date(since).toISOString()}; ${failed} failed.`
  return [
    head,
    ...sources.map((s) => {
      if ('failed' in s) return `## ${s.url}\nFAILED: ${s.failed}`
      let more = s.entries.length - ENTRIES
      return [
        `## ${s.url}`,
        ...s.entries.length ? [] : [
          `Nothing new${s.newest ? `; its newest is ${date(s.newest)}` : ''}.`,
        ],
        ...s.entries.slice(0, ENTRIES).map(line(s.url)),
        ...more > 0 ? [`(${more} more entries)`] : [],
      ].join('\n')
    }),
  ].join('\n\n')
}

let asked = async (args: Comp, graph: Graph): Promise<string[]> => {
  if (Array.isArray(args.urls) && args.urls.length) return args.urls.map(String)
  if (!args.of) throw refuse('arguments', 'Give of or urls: what to read')
  let [row] = await graph.get([String(args.of)], ['doc'])
  let urls = listed(String((row?.doc as Comp | undefined)?.body ?? ''))
  if (!urls.length) throw refuse('arguments', 'of: its body lists no addresses')
  return urls
}

/** The implementation of the tool ./vocab.json declares. */
export let runs = (host: Host = {}): Runs => ({
  feed_read: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let since = args.since
      ? Date.parse(String(args.since))
      : (host.clock ?? system).now() - TWO_DAYS
    if (Number.isNaN(since)) throw refuse('arguments', 'since: an ISO date')
    let urls = await asked(args, graph)
    let odd = urls.find((u) => !/^https?:\/\//.test(u) || !URL.canParse(u))
    if (odd) throw refuse('arguments', `${odd} is not a web address`)
    let body = told(await gathered(urls, since, host), since)
    return [{ entity: { eid: '$said' }, content: { body } }]
  },
})
