import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { sha256, token } from '@yaks/graph/sha256'
import { CallError } from '@yaks/tools/errors'
import type { Options } from '@yaks/outside'
import { backoff, http } from '@yaks/outside/http'

let GRAPH = 'https://graph.facebook.com/v27.0'
let DAYS = 90
let MAX_POSTS = 500
let TIMEOUT = 20_000
let ATTACHMENT = 'media_type,media,target,url'
let FIELDS = [
  'id',
  'message',
  'created_time',
  'permalink_url',
  'is_hidden',
  'is_published',
  'privacy',
  `attachments.limit(100){${ATTACHMENT},subattachments.limit(100){${ATTACHMENT}}}`,
].join(',')

type Edge<T> = {
  data: T[]
  paging?: { next?: string; cursors?: { after?: string } }
}
type Page = { id: string; access_token?: string }
type Attachment = {
  media_type?: string
  media?: { image?: { src?: string } }
  target?: { id?: string; url?: string }
  url?: string
  subattachments?: Edge<Attachment>
}
type Post = {
  id: string
  message?: string
  created_time: string
  permalink_url?: string
  is_hidden?: boolean
  is_published?: boolean
  privacy?: { value?: string }
  attachments?: Edge<Attachment>
}
type Photo = { source: string; blob: string }
type Media = { id: string; kind: 'photo' | 'video'; blob: string; mime: string }
type Story = {
  page: string
  id: string
  at: string
  text: string
  permalink: string
  link: string | null
  photos: Photo[]
  media?: Media[]
  removed?: boolean
  revision?: string | null
  media_problem?: string | null
}
type Send = (req: Request) => Promise<Response>

/** What a host lends a sync: `account` asks as the connected person, `fetch`
 * reaches Facebook, and `clock` and `observe` are its calls' own
 * (@yaks/outside). */
export type Feed = Pick<Options, 'clock' | 'observe'> & {
  account: Send
  fetch: typeof fetch
  read: (page: string) => Promise<Bundle[]>
  keep: (
    photo: Response,
    mime: string,
    name: string,
  ) => Promise<{ path: string; bundles: Bundle[] }>
  apply: (rows: Bundle[]) => Promise<unknown>
  problem?: (error: unknown, post: string) => void
}

let ask = (path: string, fields: string, params = {}) =>
  new Request(
    `${GRAPH}/${path}?${new URLSearchParams({
      fields,
      limit: '50',
      ...params,
    })}`,
    { redirect: 'manual' },
  )

// A read of Facebook, asked again when Facebook fails on its own side.
let get = (host: Feed, name: string, req: Request) =>
  http(
    {
      service: 'facebook',
      name,
      replay: { kind: 'read' },
      ...backoff([500, 2_000]),
    },
    (signal) => host.fetch(new Request(req, { signal })),
    { timeout: TIMEOUT, clock: host.clock, observe: host.observe },
  )

// Follow opaque cursors on the original endpoint. Meta's next URL can carry
// credentials and is never used as a destination or written into the graph.
let edge = async function* <T>(send: Send, request: Request, name: string) {
  let url = new URL(request.url), seen = new Set<string>()
  for (;;) {
    let res = await send(new Request(url, request))
    if (!res.ok) {
      let body = await res.json().catch(() => null) as
        | { error?: { code?: number } }
        | null
      let code = body?.error?.code
      if (res.status < 500 && code != null && [10, 190, 200].includes(code)) {
        throw new Error(
          `Facebook refused ${name}. Reconnect Facebook and grant access to the Page.`,
        )
      }
      throw new Error(`Facebook ${name} returned HTTP ${res.status}`)
    }
    let body = await res.json() as Edge<T>
    if (!Array.isArray(body.data)) {
      throw new Error(`Facebook returned no ${name} list`)
    }
    yield body.data
    if (!body.paging?.next) return
    let cursor = body.paging.cursors?.after
    if (!cursor || seen.has(cursor)) {
      throw new Error(`Facebook returned an invalid ${name} cursor`)
    }
    seen.add(cursor)
    url.searchParams.set('after', cursor)
  }
}

let pageToken = async (send: Send, page: string) => {
  for await (
    let pages of edge<Page>(
      send,
      new Request(ask('me/accounts', 'id,access_token'), {
        signal: AbortSignal.timeout(TIMEOUT),
      }),
      'Pages',
    )
  ) {
    let held = pages.find((p) => p.id == page)?.access_token
    if (held) return held
  }
  throw new Error(
    'Connect Facebook as a manager of the selected Page and grant it access.',
  )
}

let asPage = async (host: Feed, page: string): Promise<Send> => {
  let bearer = await pageToken(host.account, page)
  return (req) => {
    req.headers.set('authorization', `Bearer ${bearer}`)
    return get(host, 'page read', req)
  }
}

let posts = async (send: Send, page: string, since: number) => {
  let request = ask(`${page}/published_posts`, FIELDS, {
    since: String(Math.floor(since / 1000)),
  })
  let read = new Map<string, Post>()
  let total = 0
  for await (let batch of edge<Post>(send, request, 'published posts')) {
    total += batch.length
    if (total >= MAX_POSTS) {
      throw new Error(
        'Facebook returned too many posts to reconcile the news feed safely',
      )
    }
    for (let post of batch) {
      let at = Date.parse(post.created_time)
      if (!post.id?.startsWith(page + '_') || !Number.isFinite(at)) {
        throw new Error(
          'Facebook returned a post without its Page ID or publication time',
        )
      }
      let audience = post.privacy?.value
      if (
        at >= since && !post.is_hidden && post.is_published !== false &&
        (!audience || audience == 'EVERYONE')
      ) {
        read.set(post.id, post)
      }
    }
  }
  return [...read.values()]
}

let https = (text?: string) => {
  let url = text ? URL.parse(text) : null
  return url?.protocol == 'https:' && !url.username && !url.password
    ? url
    : null
}

let picture = (a: Attachment) => {
  let url = https(a.media?.image?.src)
  return a.media_type == 'photo' && url && !url.port &&
      url.hostname.endsWith('.fbcdn.net')
    ? [{ url, key: sha256(url.pathname) }]
    : []
}

let attachments = (post: Post) =>
  (post.attachments?.data ?? [])
    .flatMap((a) =>
      a.subattachments?.data?.length ? a.subattachments.data : [a]
    )

let typeOf = (attachment: Attachment): Media['kind'] | undefined =>
  attachment.media_type == 'photo'
    ? 'photo'
    : attachment.media_type?.includes('video')
    ? 'video'
    : undefined

let sourceOf = async (send: Send, kind: Media['kind'], id: string) => {
  let res = await send(ask(id, kind == 'photo' ? 'images' : 'source'))
  if (!res.ok) {
    throw new Error(`Facebook ${kind} ${id} returned HTTP ${res.status}`)
  }
  let { images, source } = await res.json() as {
    images?: { source: string; width: number; height: number }[]
    source?: string
  }
  let largest = images?.sort((a, b) =>
    b.width * b.height - a.width * a.height
  )[0]
  let url = https(kind == 'photo' ? largest?.source : source)
  if (!url || url.port || !url.hostname.endsWith('.fbcdn.net')) {
    throw new Error(`Facebook did not supply original ${kind} ${id}`)
  }
  return url
}

let fetchMedia = async (
  host: Feed,
  url: URL,
  kind: Media['kind'],
  name: string,
) => {
  let res = await get(
    host,
    'media file',
    new Request(url, { redirect: 'manual' }),
  )
  let mime = res.headers.get('content-type')?.split(';')[0].trim() ?? ''
  let accepted = kind == 'photo'
    ? ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
    : ['video/mp4', 'video/webm', 'video/quicktime']
  if (!res.ok || !res.body || !accepted.includes(mime)) {
    await res.body?.cancel()
    throw new Error(
      `Facebook ${kind} returned HTTP ${res.status} or an unsupported ${kind} type`,
    )
  }
  return { ...await host.keep(res, mime, `facebook-${name}`), mime }
}

let originals = async (
  host: Feed,
  send: Send,
  post: Post,
  known: Map<string, Media>,
) => {
  let media = new Map<string, Media>(), rows: Bundle[] = []
  if (
    post.attachments?.paging?.next ||
    post.attachments?.data.some((a) => a.subattachments?.paging?.next)
  ) {
    throw new Error(
      `Facebook returned an incomplete list of media for ${post.id}`,
    )
  }
  for (let attachment of attachments(post)) {
    let kind = typeOf(attachment)
    if (!kind) continue
    let id = attachment.target?.id
    if (!id || !/^\d{1,30}$/.test(id)) {
      throw new Error(
        `Facebook did not supply the ID of a ${kind} in ${post.id}`,
      )
    }
    let file = media.get(id) ?? known.get(id)
    if (!file) {
      let url = await sourceOf(send, kind, id)
      let kept = await fetchMedia(host, url, kind, id)
      file = { id, kind, blob: kept.path, mime: kept.mime }
      rows.push(...kept.bundles)
    }
    media.set(id, file)
  }
  for (let [id, file] of media) known.set(id, file)
  return { media: [...media.values()], rows }
}

let pictures = async (host: Feed, post: Post, prior?: Story) => {
  let photos: Photo[] = [], rows: Bundle[] = []
  let sources = new Map(
    attachments(post).flatMap(picture).map((p) => [p.key, p.url]),
  )
  for (let [source, url] of sources) {
    let known = prior?.photos.find((p) => p.source == source)
    if (known) {
      photos.push(known)
      continue
    }
    let file = await fetchMedia(host, url, 'photo', source.slice(0, 20))
    photos.push({ source, blob: file.path })
    rows.push(...file.bundles)
  }
  return { photos, rows }
}

let storyOf = (page: string, post: Post, photos: Photo[]): Story => ({
  page,
  id: post.id,
  at: new Date(post.created_time).toISOString(),
  text: post.message ?? '',
  permalink: https(post.permalink_url)?.href ??
    `https://www.facebook.com/${page}/posts/${post.id.slice(page.length + 1)}`,
  link:
    attachments(post).flatMap((a) =>
      a.media_type == 'photo' ? [] : https(a.target?.url ?? a.url)?.href ?? []
    )[0] ?? null,
  photos,
})

/** Reconcile the Page's rolling news feed after a complete read. The
 * checkpoint prevents an overlapping, older poll from restoring stale posts. */
export let syncPosts = async (
  host: Feed,
  page: string,
  now: number = Date.now(),
  options: { originalMedia?: boolean; onImport?: string } = {},
): Promise<number> => {
  if (!/^\d{1,30}$/.test(page)) {
    throw new CallError('input', 'Give the Facebook Page ID.')
  }
  let existing = await host.read(page)
  let checkpoint = existing.find((r) => r.facebook_feed)?.facebook_feed as
    | { checked: string }
    | undefined
  let checked = new Date(now).toISOString()
  if (checkpoint && checked <= checkpoint.checked) return 0
  let before = new Map(existing.flatMap((row) => {
    let post = row.facebook_post as Story | undefined
    return post ? [[post.id, { row, post }] as const] : []
  }))
  let send = await asPage(host, page)
  let since = now - DAYS * 86_400_000
  let latest = await posts(send, page, since)
  let known = new Map(
    [...before.values()].flatMap(({ post }) =>
      (post.media ?? []).map((file) => [file.id, file] as const)
    ),
  )
  let patch: Bundle[] = []
  for (let post of latest) {
    let prior = before.get(post.id)
    before.delete(post.id)
    let eid = prior?.row.entity.eid ?? derivedEid(`facebook_post|${post.id}`)
    let mirrored = await withMedia(
      host,
      send,
      page,
      post,
      known,
      prior?.post,
      options.originalMedia,
    )
    let { story, rows, ready } = mirrored
    if (
      prior &&
      (!options.onImport || prior.post.revision || !ready) &&
      Object.entries(story).every(([key, value]) =>
        token(value) == token(prior.post[key as keyof Story])
      )
    ) continue
    patch.push(
      ...rows,
      ...changed(
        eid,
        story,
        prior?.post.revision,
        ready ? options.onImport : undefined,
      ),
    )
  }
  for (let { row, post } of before.values()) {
    if (!options.originalMedia) {
      patch.push({ entity: { eid: row.entity.eid }, $delete: true })
    } else if (!post.removed && Date.parse(post.at) >= since) {
      patch.push(
        ...changed(
          row.entity.eid,
          { removed: true },
          post.revision,
          options.onImport,
        ),
      )
    } else if (
      !post.removed && !post.revision && !post.media_problem && options.onImport
    ) {
      patch.push(
        ...changed(
          row.entity.eid,
          { removed: false },
          undefined,
          options.onImport,
        ),
      )
    }
  }
  await host.apply([{
    entity: { eid: derivedEid(`facebook_feed|${page}`) },
    facebook_feed: { page, checked },
    $was: {
      facebook_feed: { checked: checkpoint ? token(checkpoint.checked) : null },
    },
  }, ...patch])
  return latest.length
}

let changed = (
  source: string,
  post: Partial<Story>,
  before?: string | null,
  to?: string,
): Bundle[] => {
  let revision = to ? token([before, post]) : undefined
  return [
    {
      entity: { eid: source },
      facebook_post: { ...post, ...(revision ? { revision } : {}) },
    },
    ...to && revision
      ? [{
        entity: { eid: derivedEid(`facebook-import|${source}|${revision}`) },
        call: { to, source, args: { source, revision } },
      }]
      : [],
  ]
}

let withMedia = async (
  host: Feed,
  send: Send,
  page: string,
  post: Post,
  known: Map<string, Media>,
  prior?: Story,
  originalMedia?: boolean,
) => {
  if (!originalMedia) {
    let { photos, rows } = await pictures(host, post, prior)
    return { story: storyOf(page, post, photos), rows, ready: true }
  }
  try {
    let { media, rows } = await originals(host, send, post, known)
    let photos = media.filter((m) => m.kind == 'photo').map(({ id, blob }) => ({
      source: id,
      blob,
    }))
    return {
      story: {
        ...storyOf(page, post, photos),
        media,
        removed: false,
        media_problem: null,
      },
      rows,
      ready: true,
    }
  } catch (error) {
    host.problem?.(error, post.id)
    return {
      story: {
        ...storyOf(page, post, prior?.photos ?? []),
        removed: false,
        revision: null,
        media_problem:
          'One or more originals are unavailable. The next Facebook sync will retry.',
      },
      rows: [],
      ready: false,
    }
  }
}
