#!/usr/bin/env -S deno run --allow-net=0f9613dfd3f0451df0bd0f12a1372ea3.r2.cloudflarestorage.com --allow-read --allow-write --allow-env=HOME,XDG_CACHE_HOME,OP_SERVICE_ACCOUNT_TOKEN --allow-run=op,rg
// bin/app-grep — ripgrep over every yaks app's files, live and kept.
//
//   deno task app-grep [rg flags] PATTERN [sha/<sha> | space/.releases/...]
//
// Each match prints as `sha/<sha>:line: text` for an app's bytes, or as the
// key it matched under for anything else. A path after the pattern narrows the
// search, as it would for rg.
//
// `\b`, `\w` and `-i` know ASCII alone, which keeps a search of the whole mirror
// cheap; `--unicode` makes them know every letter, for a search that needs it.
//
// An app's files are objects in the R2 bucket yak-blobs, stored once for the
// whole bucket under their SHA-256 at `sha/<sha>` (packages/platform/release-record.ts
// `addressed`). A release's index, `<space>/.releases/<app eid>/<uuid>.json`,
// names which sha each path is, and `<space>/.declarations/<app eid>/` holds
// the words each deploy declared (declaration.ts); a draft's paths are the
// directory's `written` rows (written.ts), and every version's are its
// `deploy.files`. So a sha match is code that a draft, a release or a kept
// version holds. The rest of the bucket is not an app's code: what people
// uploaded (`<space>/.apps/<app eid>/blobs/`), the registry packages apps
// depend on (`__packages/`, @yaks/platform/package-files), and the objects under `git/`
// (packages/platform/git-objects.ts), which name the same bytes again.
//
// It reads production and never writes to it, through R2's S3 endpoint: the
// key is 1Password's "yak-blobs R2 S3 read-only", an account token holding
// only Workers R2 Storage Bucket Item Read on yak-blobs, and the only calls are
// listings and gets. The Cloudflare API it once used allows 1,200 calls in five
// minutes, which held a first run to about 220 files a minute; the S3 endpoint
// has no such pace. The
// copies live under ~/.cache/yak-apps and are kept between runs. Each run
// lists only what it mirrors, at once: `sha/` as sixteen listings, one per
// first hex digit, and each space's `.releases/` and `.declarations/`. A
// listing of the whole bucket, uploads and packages included, took 31 s of
// serial pages on its own. A run then gets only the keys whose etag moved (a
// sha's never does), removes every copy of a key the bucket no longer has,
// and hands the rest to rg.

let ACCOUNT = '0f9613dfd3f0451df0bd0f12a1372ea3' // workers/yak/wrangler.toml
let BUCKET = 'yak-blobs' // the BLOBS binding in workers/yak/wrangler.toml
let KEY = 'op://Yak Shaving LLC/yak-blobs R2 S3 read-only'
let HOST = `${ACCOUNT}.r2.cloudflarestorage.com`

let cache = Deno.env.get('XDG_CACHE_HOME') ?? `${Deno.env.get('HOME')}/.cache`
export let MIRROR = `${cache}/yak-apps`
let FILES = `${MIRROR}/files`
let ETAGS = `${MIRROR}/etags.json`
// How many calls a run has open at once.
let WIDTH = 64

export type Obj = { key: string; etag: string }
export type Etags = Record<string, string>

let HEX = [...'0123456789abcdef']

// What a run lists, given the bucket's top-level prefixes (`jeff/`, `sha/`):
// the kept bytes, and each space's release indexes and declarations. A
// top-level prefix that is not a space is the platform's.
export let prefixes = (top: string[]) => [
  ...HEX.map((h) => `sha/${h}`),
  ...top.filter((p) => !/^(\.|sha\/|git\/|__packages\/)/.test(p))
    .flatMap((space) => [`${space}.releases/`, `${space}.declarations/`]),
]

// Bytes a kept version names.
export let isKept = (key: string) => /^sha\/[0-9a-f]{64}$/.test(key)

// A key that names a place under the mirror, never above it.
export let isPlace = (key: string) =>
  !key.split('/').some((p) => p == '' || p == '.' || p == '..')

// The keys a run gets: new since the last run, or moved. A kept key's bytes
// never move, so a copy of it on disk is all it needs; any other copy is right
// while the etag it was got at is the bucket's.
export let stale = (objs: Obj[], had: Etags, held: Set<string>) =>
  objs.filter((o) => isKept(o.key) ? !held.has(o.key) : had[o.key] != o.etag)

// rg separates a match's fields with NUL (`--field-match-separator`), so a
// path holding a colon cannot be misread; the answer reads `path:line: text`.
export let shown = (line: string) => {
  let f = line.split('\0')
  return f.length < 3 ? f.join(':') : `${f.slice(0, -1).join(':')}: ${f.at(-1)}`
}

// op needs the box's 1Password service-account token, which only a shell that
// sourced ~/.op/env carries; a run reads it from ~/.op/sa-token itself, so it
// works from any shell.
let SA_TOKEN = `${Deno.env.get('HOME')}/.op/sa-token`

let secret = async (ref: string) => {
  let env: Record<string, string> = {}
  if (!Deno.env.get('OP_SERVICE_ACCOUNT_TOKEN')) {
    try {
      env.OP_SERVICE_ACCOUNT_TOKEN = Deno.readTextFileSync(SA_TOKEN).trim()
    } catch { /* op answers for itself without one */ }
  }
  let out = await new Deno.Command('op', { args: ['read', ref], env })
    .output()
  if (!out.success) {
    throw new Error(
      `op read failed: ${ref}: ${new TextDecoder().decode(out.stderr).trim()}`,
    )
  }
  return new TextDecoder().decode(out.stdout).trim()
}

// RFC 3986 encoding, as SigV4 wants it: encodeURIComponent leaves !'()* bare.
export let uri = (x: string) =>
  encodeURIComponent(x).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  )

let bytes = (x: string) => new TextEncoder().encode(x)
let hex = (b: ArrayBuffer) =>
  [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
let hmac = async (key: BufferSource, data: string) =>
  crypto.subtle.sign(
    'HMAC',
    await crypto.subtle.importKey(
      'raw',
      key,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    ),
    bytes(data),
  )

export type Key = { id: string; secret: string }

// The headers that sign an S3 GET of `path` (each segment already encoded)
// with `query`, at `now`: AWS Signature Version 4, region auto, as R2 takes it.
export let signed = async (
  key: Key,
  host: string,
  path: string,
  query: Record<string, string>,
  now = new Date(),
) => {
  let at = now.toISOString().replace(/[-:]|\.\d+/g, '')
  let day = at.slice(0, 8)
  let scope = `${day}/auto/s3/aws4_request`
  let headers: Record<string, string> = {
    host,
    'x-amz-content-sha256': 'UNSIGNED-PAYLOAD',
    'x-amz-date': at,
  }
  let names = Object.keys(headers).sort()
  let canonical = [
    'GET',
    path,
    Object.keys(query).sort().map((k) => `${uri(k)}=${uri(query[k])}`)
      .join('&'),
    ...names.map((n) => `${n}:${headers[n]}`),
    '',
    names.join(';'),
    'UNSIGNED-PAYLOAD',
  ].join('\n')
  let toSign = [
    'AWS4-HMAC-SHA256',
    at,
    scope,
    hex(await crypto.subtle.digest('SHA-256', bytes(canonical))),
  ].join('\n')
  let k: BufferSource = bytes(`AWS4${key.secret}`)
  for (let part of [day, 'auto', 's3', 'aws4_request']) k = await hmac(k, part)
  let { host: _, ...sent } = headers
  return {
    ...sent,
    authorization:
      `AWS4-HMAC-SHA256 Credential=${key.id}/${scope}, SignedHeaders=${
        names.join(';')
      }, Signature=${hex(await hmac(k, toSign))}`,
  }
}

let client = async (): Promise<Key> => ({
  id: await secret(`${KEY}/access_key_id`),
  secret: await secret(`${KEY}/secret_access_key`),
})

let get = async (
  key: Key,
  path: string,
  query: Record<string, string> = {},
) => {
  let q = Object.entries(query).map(([k, v]) => `${uri(k)}=${uri(v)}`)
    .join('&')
  let res = await fetch(`https://${HOST}${path}${q ? `?${q}` : ''}`, {
    headers: await signed(key, HOST, path, query),
  })
  if (!res.ok) {
    throw new Error(
      `GET ${path}: ${res.status} ${(await res.text()).slice(0, 300)}`,
    )
  }
  return res
}

let unescaped = (x: string) =>
  x.replace(
    /&(lt|gt|quot|apos|amp|#x?[0-9a-f]+);/gi,
    (_, e: string) =>
      ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' } as Record<
        string,
        string
      >)[e] ??
        String.fromCodePoint(
          e[1] == 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)),
        ),
  )

let tag = (xml: string, name: string) =>
  [...xml.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'g'))]
    .map((m) => m[1])

// One page of an S3 ListObjectsV2 answer: its objects (etag unquoted, as the
// Cloudflare API gave it, so etags.json carries over), the prefixes a
// delimiter folded, and the token for the next page.
export let page = (xml: string) => ({
  objs: tag(xml, 'Contents').map((c) => ({
    key: unescaped(tag(c, 'Key')[0]),
    etag: unescaped(tag(c, 'ETag')[0] ?? '').replaceAll('"', ''),
  })),
  folded: tag(xml, 'CommonPrefixes').map((c) => unescaped(tag(c, 'Prefix')[0])),
  next: tag(xml, 'IsTruncated')[0] == 'true'
    ? unescaped(tag(xml, 'NextContinuationToken')[0])
    : '',
})

// Runs `go` on every item, `n` at a time.
let pooled = async <T>(items: T[], n: number, go: (t: T) => Promise<void>) => {
  let todo = [...items]
  let work = async () => {
    for (let t; (t = todo.pop()) !== undefined;) await go(t)
  }
  await Promise.all(Array.from({ length: n }, work))
}

// The objects under a prefix, and the prefixes a delimiter folds them into.
let listing = async (key: Key, prefix: string, delimiter = '') => {
  let objs: Obj[] = []
  let folded: string[] = []
  let cursor = ''
  do {
    let q: Record<string, string> = { 'list-type': '2', 'max-keys': '1000' }
    if (prefix) q.prefix = prefix
    if (delimiter) q.delimiter = delimiter
    if (cursor) q['continuation-token'] = cursor
    let p = page(await (await get(key, `/${BUCKET}`, q)).text())
    objs.push(...p.objs)
    folded.push(...p.folded)
    cursor = p.next
  } while (cursor)
  return { objs, folded }
}

let listed = async (key: Key) => {
  let { folded } = await listing(key, '', '/')
  let objs: Obj[] = []
  await pooled(prefixes(folded), WIDTH, async (p) => {
    objs.push(...(await listing(key, p)).objs)
  })
  return objs.filter((o) =>
    o.key.startsWith('sha/') ? isKept(o.key) : isPlace(o.key)
  )
}

let copied = async (key: Key, o: Obj) => {
  let res = await get(
    key,
    `/${BUCKET}/${o.key.split('/').map(uri).join('/')}`,
  )
  let path = `${FILES}/${o.key}`
  await Deno.mkdir(path.slice(0, path.lastIndexOf('/')), { recursive: true })
  await Deno.writeFile(path, new Uint8Array(await res.arrayBuffer()))
}

let read = (): Etags => {
  try {
    return JSON.parse(Deno.readTextFileSync(ETAGS))
  } catch {
    return {}
  }
}

// Every copy on disk, by its key.
let copies = async function* (root: string, at = ''): AsyncGenerator<string> {
  for await (let e of Deno.readDir(`${root}/${at}`)) {
    let key = at ? `${at}/${e.name}` : e.name
    if (e.isDirectory) yield* copies(root, key)
    else yield key
  }
}

// Removes a copy, and each directory above it left empty.
let removed = async (key: string) => {
  await Deno.remove(`${FILES}/${key}`)
  for (let at = key; (at = at.slice(0, at.lastIndexOf('/')));) {
    if (await Deno.remove(`${FILES}/${at}`).then(() => false, () => true)) {
      break
    }
  }
}

// Brings the copies up to the bucket: removes every copy no listing names,
// then gets what is stale. A key that fails is never recorded at its new etag,
// so the next run tries it again.
let synced = async () => {
  let key = await client()
  let had = read()
  let held = new Set<string>()
  let [objs] = await Promise.all([
    listed(key),
    (async () => {
      for await (let key of copies(FILES)) held.add(key)
    })(),
  ])
  let named = new Set(objs.map((o) => o.key))
  let dropped = [...held].filter((key) => !named.has(key))
  for (let key of dropped) await removed(key)
  for (let key in had) if (!named.has(key) || isKept(key)) delete had[key]
  let todo = stale(objs, had, held)
  let failed = 0
  await pooled(todo, WIDTH, async (o) => {
    try {
      await copied(key, o)
      if (!isKept(o.key)) had[o.key] = o.etag
    } catch (e) {
      failed++
      console.error(`app-grep: ${o.key}: ${e instanceof Error ? e.message : e}`)
    }
  })
  Deno.writeTextFileSync(ETAGS, JSON.stringify(had))
  console.error(
    `app-grep: ${objs.length} files, ${todo.length - failed} fetched, ` +
      `${dropped.length} removed${failed ? `, ${failed} failed` : ''}`,
  )
}

let main = async () => {
  if (!Deno.args.length) {
    console.error(
      'usage: deno task app-grep [rg flags] PATTERN [sha/<sha> | path...]',
    )
    Deno.exit(2)
  }
  await Deno.mkdir(FILES, { recursive: true })
  await synced()
  let rg = new Deno.Command('rg', {
    args: [
      '--no-heading',
      '--with-filename',
      '--line-number',
      '--hidden',
      '--no-ignore',
      '--color=never',
      '--field-match-separator=\\x00',
      // A Unicode `\b` puts rg on its slow engine wherever a file holds a
      // byte past ASCII: one search of the mirror took 20 CPU minutes and most
      // of the box's cores. A `--unicode` of the caller's own wins over this.
      '--no-unicode',
      ...Deno.args,
    ],
    cwd: FILES,
    stdin: 'null',
    stdout: 'piped',
  }).spawn()
  let rest = ''
  for await (let chunk of rg.stdout.pipeThrough(new TextDecoderStream())) {
    let lines = (rest + chunk).split('\n')
    rest = lines.pop() ?? ''
    for (let line of lines) console.log(shown(line))
  }
  if (rest) console.log(shown(rest))
  Deno.exit((await rg.status).code)
}

if (import.meta.main) await main()
