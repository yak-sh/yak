import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { sha256, token } from '@yaks/graph/sha256'
import { CallError } from '@yaks/tools/errors'

let GRAPH = 'https://graph.facebook.com/v27.0'
let DAYS = 90
let MAX_POSTS = 500
let FIELDS = [
  'id',
  'message',
  'created_time',
  'permalink_url',
  'is_hidden',
  'is_published',
  'privacy',
  'attachments.limit(100){media_type,media,target,url,subattachments.limit(100){media_type,media,target,url}}',
].join(',')

type Edge<T> = {
  data: T[]
  paging?: { next?: string; cursors?: { after?: string } }
}
type Page = { id: string; access_token?: string }
type Attachment = {
  media_type?: string
  media?: { image?: { src?: string } }
  target?: { url?: string }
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
type Story = {
  page: string
  id: string
  at: string
  text: string
  permalink: string
  link: string | null
  photos: Photo[]
}
type Send = (req: Request) => Promise<Response>

export type Feed = {
  account: Send
  fetch: typeof fetch
  read: (page: string) => Promise<Bundle[]>
  keep: (
    photo: Response,
    mime: string,
    name: string,
  ) => Promise<{ path: string; bundles: Bundle[] }>
  apply: (rows: Bundle[]) => Promise<unknown>
}

let ask = (path: string, fields: string, params = {}) =>
  new Request(
    `${GRAPH}/${path}?${new URLSearchParams({
      fields,
      limit: '50',
      ...params,
    })}`,
    {
      redirect: 'manual',
      signal: AbortSignal.timeout(20_000),
    },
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
      ask('me/accounts', 'id,access_token'),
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

let posts = async (host: Feed, page: string, since: number) => {
  let bearer = await pageToken(host.account, page)
  let send: Send = (req) => {
    req.headers.set('authorization', `Bearer ${bearer}`)
    return host.fetch(req)
  }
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
    let res = await host.fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    })
    let mime = res.headers.get('content-type')?.split(';')[0].trim() ?? ''
    if (
      !res.ok || !res.body ||
      !['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mime)
    ) {
      await res.body?.cancel()
      throw new Error(
        `Facebook photo returned HTTP ${res.status} or an unsupported image type`,
      )
    }
    let file = await host.keep(
      res,
      mime,
      `facebook-${source.slice(0, 20)}`,
    )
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
export let syncPosts = async (host: Feed, page: string, now = Date.now()) => {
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
  let latest = await posts(host, page, now - DAYS * 86_400_000)
  let patch: Bundle[] = []
  for (let post of latest) {
    let prior = before.get(post.id)
    before.delete(post.id)
    let { photos, rows } = await pictures(host, post, prior?.post)
    let story = storyOf(page, post, photos)
    if (
      prior &&
      Object.entries(story).every(([key, value]) =>
        token(value) == token(prior.post[key as keyof Story])
      )
    ) continue
    patch.push(...rows, {
      entity: { eid: derivedEid(`facebook_post|${post.id}`) },
      facebook_post: story,
    })
  }
  for (let { row } of before.values()) {
    patch.push({ entity: { eid: row.entity.eid }, $delete: true })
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
