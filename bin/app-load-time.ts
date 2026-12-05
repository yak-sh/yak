#!/usr/bin/env -S deno run -A
// What a first visit to an app's page fetches before its scripts can run, and
// how long, over HTTP/2 as a visitor's browser asks yaks.app: the page, then
// every module script, modulepreload and stylesheet it names at once, then
// each round of what those arrived asking for that nothing fetched yet: a
// module's static imports, resolved by the page's import map, and a
// stylesheet's @imports. Each run opens new connections. Scripts are not
// run, so this is the network's part of a cold load; `yak admin browse <url>
// --cold` gives a whole one, though its browser asks over HTTP/1.1, six
// requests at a time to a host.
//
//   deno run -A bin/app-load-time.ts https://checks.yaks.app/a/ https://…/b/
//   RUNS=5 deno run -A bin/app-load-time.ts <url> …
//
// One line per page: the median and p95 of `html` (ms to the page's bytes)
// and `done` (ms to the last file's bytes), how many files each round asked
// for, the first few a preload missed (`late`), files, KB as served
// (uncompressed), and any file that failed.
import { parse } from 'es-module-lexer/js'

let runs = Number(Deno.env.get('RUNS') ?? 3)

let attr = (tag: string, name: string) =>
  new RegExp(`\\b${name}=["']?([^"' >]+)`, 'i').exec(tag)?.[1] ?? null

let tags = (html: string, re: RegExp) =>
  [...html.matchAll(re)].map(([tag]) => tag)

// What a page asks for at once: module scripts, preloads and stylesheets,
// and the import map its modules resolve by.
let named = (html: string) => {
  let map = /<script[^>]*type=["']?importmap["']?[^>]*>([^<]*)<\/script>/i
    .exec(html)?.[1]
  return {
    imports: (map ? JSON.parse(map).imports : {}) as Record<string, string>,
    first: [
      ...tags(html, /<script[^>]*type=["']?module["']?[^>]*>/gi)
        .map((t) => attr(t, 'src')),
      ...tags(html, /<link[^>]*rel=["']?(?:modulepreload|stylesheet)[^>]*>/gi)
        .map((t) => attr(t, 'href')),
    ].filter((u): u is string => !!u),
  }
}

// What a fetched file asks for in turn: a stylesheet's `@import`s, and a
// module's static imports, lexed. `import('x')` waits until it runs.
let IMPORTED_CSS = /@import\s+(?:url\()?\s*['"]?([^'")\s;]+)/g
let asks = (url: string, text: string): string[] => {
  if (/\.css(\?|$)/.test(url)) {
    return [...text.matchAll(IMPORTED_CSS)].map(([, href]) =>
      new URL(href, url).href
    )
  }
  try {
    return parse(text)[0].flatMap(({ n, d }) => n != null && d == -1 ? [n] : [])
  } catch {
    return []
  }
}

// A specifier by the map, as a browser resolves it: an exact key, else the
// longest key ending in `/` it starts with, else a URL from the importer.
let resolve = (
  spec: string,
  from: string,
  imports: Record<string, string>,
  page: string,
) => {
  let key = /^(\.{0,2}\/|https?:)/.test(spec) ? new URL(spec, from).href : spec
  let mapped = Object.entries(imports).map(([k, v]) =>
    [/^(\.{0,2}\/|https?:)/.test(k) ? new URL(k, page).href : k, v] as const
  )
  let exact = mapped.find(([k]) => k == key)
  if (exact) return new URL(exact[1], page).href
  let prefix = mapped.filter(([k]) => k.endsWith('/') && key.startsWith(k))
    .sort(([a], [b]) => b.length - a.length)[0]
  if (prefix) return new URL(prefix[1] + key.slice(prefix[0].length), page).href
  return /^(\.{0,2}\/|https?:)/.test(spec) ? key : null
}

let visit = async (page: string) => {
  let client = Deno.createHttpClient({ http1: false, http2: true })
  let init = { client, cache: 'no-store' as const }
  // A file that fails names nothing more, as a preload that fails does.
  let failed: string[] = []
  let get = async (url: string) => {
    let res = await fetch(url, init)
    let text = await res.text()
    if (res.ok) return text
    failed.push(`${res.status} ${url}`)
    return ''
  }
  try {
    let t0 = performance.now()
    let html = await get(page)
    let tHtml = performance.now() - t0
    let { imports, first } = named(html)
    let seen = new Set<string>()
    let next = first.map((u) => new URL(u, page).href)
    let rounds: number[] = []
    let late: string[] = []
    let bytes = 0
    while (next.length) {
      next = [...new Set(next)].filter((u) => !seen.has(u))
      next.forEach((u) => seen.add(u))
      if (!next.length) break
      rounds.push(next.length)
      if (rounds.length > 1) late.push(...next)
      let texts = await Promise.all(
        next.map(async (u) => [u, await get(u)] as const),
      )
      bytes += texts.reduce((n, [, t]) => n + t.length, 0)
      next = texts.flatMap(([u, text]) =>
        asks(u, text).map((spec) => resolve(spec, u, imports, page))
          .filter((x): x is string => !!x)
      )
    }
    let done = performance.now() - t0
    return {
      html: tHtml,
      done,
      rounds,
      late,
      files: seen.size,
      kb: bytes / 1024,
      failed,
    }
  } finally {
    client.close()
  }
}

let stat = (xs: number[]) => {
  let s = [...xs].sort((a, b) => a - b)
  return {
    median: Math.round(s[s.length >> 1]),
    p95: Math.round(s[Math.min(s.length - 1, Math.floor(s.length * 0.95))]),
  }
}

for (let page of Deno.args) {
  let all = []
  for (let i = 0; i < runs; i++) all.push(await visit(page))
  let last = all.at(-1)!
  console.log(JSON.stringify({
    page,
    html: stat(all.map((r) => r.html)),
    done: stat(all.map((r) => r.done)),
    rounds: last.rounds,
    late: last.late.slice(0, 5),
    files: last.files,
    kb: Math.round(last.kb),
    failed: last.failed,
  }))
}
