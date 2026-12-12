import { sha256 } from '@yaks/graph/sha256'
import { answered, type Binding, identifier, Refusal } from '@yaks/store'
import { principal, type Who, who } from '@yaks/store/caller'
import { root } from '@yaks/store/request'

/** The app gives the browser its private queue namespace when it opens
 * the editor, so a photo can be saved before the next network request. */
export let photoScope = (request: Request): string | undefined => {
  let { person, via } = who(request)
  let id = person || via
  return id
    ? sha256(JSON.stringify(['book queue', root(request).href, id]))
    : undefined
}

/** A draft names a queue. Only the platform-vouched customer can use it. */
export let photoGroup = (caller: Who, draft: string): string => {
  let { owner, via } = principal(caller)
  return sha256(
    JSON.stringify(['book photos', owner ?? via, identifier(draft)]),
  )
}

export type PhotoInput = { draft: string; photos: string[]; consent: true }
export type Photos = { group: string; photos: string[] }
export const COUNT = 3
export const PHOTO = 8_000_000

let folder = (group: string) => '/pay/references/' + identifier(group)
let image = (group: string, id: string) =>
  folder(group) + '/image/' + identifier(id)
let missing = 'These photos are unavailable. Please choose the photos again.'
let consent = 'Confirm you have permission to use these photos.'
let headers = { 'cache-control': 'private, no-store' }

// The browser may send parts and withdraw an unclaimed photo. Read, claim
// and order cleanup stay on the seller's private binding.
export let photoDoor = async (
  request: Request,
  app: Binding,
  path: string,
): Promise<Response> => {
  let found =
    /^photos\/([a-f0-9-]+)\/(scope|blob\/[a-f0-9]{64}(?:\/[1-9]\d*)?)$/.exec(
      path,
    )
  let deny = (message: string, status: number) =>
    new Response(message, { status, headers })
  if (!found) return deny(missing, 404)
  let [, draft, route] = found
  let group = photoGroup(who(request), draft)
  let { method, headers: sent } = request
  if (route == 'scope' && method == 'GET') {
    return Response.json({ group }, { headers })
  }
  if (
    sent.get('origin') !== root(request).origin ||
    sent.get('x-photo-consent') !== 'yes' ||
    (sent.has('x-photo-scope')
      ? sent.get('x-photo-scope') !== photoScope(request)
      : sent.get('x-photo-group') !== group)
  ) {
    return deny(consent, 403)
  }
  if (
    route == 'scope' ||
    !(route.split('/').length == 3
      ? method == 'PUT'
      : method == 'POST' || method == 'DELETE')
  ) return deny(missing, 405)
  let pass = new Headers()
  for (let key of ['content-type', 'content-length', 'x-yak-state']) {
    let value = sent.get(key)
    if (value) pass.set(key, value)
  }
  let result = await app.fetch(folder(group) + '/' + route, {
    method,
    headers: pass,
    body: request.body,
  })
  let out = new Headers(headers)
  out.set(
    'content-type',
    result.headers.get('content-type') ?? 'application/json',
  )
  return new Response(result.body, { status: result.status, headers: out })
}

export let photoInput = (input: unknown): PhotoInput | undefined => {
  if (input == null) return
  let { draft, photos, consent: agreed } = input as Partial<PhotoInput>
  if (agreed !== true) throw new Refusal(consent)
  if (
    !draft || !Array.isArray(photos) || !photos.length ||
    photos.length > COUNT ||
    new Set(photos).size !== photos.length ||
    photos.some((id) => typeof id != 'string' || !/^[a-f0-9]{64}$/.test(id))
  ) throw new Refusal(missing)
  return { draft: identifier(draft), photos, consent: true }
}

/** Check the complete set on the storage side, including when a browser
 * retries after the order was saved but its answer was lost. */
export let claimPhotos = async (
  app: Binding,
  caller: Who,
  input: unknown,
  book: string,
): Promise<Photos | undefined> => {
  let selection = photoInput(input)
  if (!selection) return
  let { draft, photos } = selection
  let group = photoGroup(caller, draft)
  let answer = await app.fetch(folder(group) + '/claim', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ book: identifier(book), photos }),
  })
  if (answer.status === 413) {
    throw new Refusal('Choose photos totaling up to 8 MB.', 413)
  }
  if (!answer.ok) throw new Refusal(missing, answer.status)
  return { group, photos }
}

/** Read one original after the seller has checked access to the order. */
export let readPhoto = (
  app: Binding,
  group: string,
  id: string,
): Promise<Response> => app.fetch(image(group, id))

export let photoSize = async (
  app: Binding,
  group: string,
  id: string,
): Promise<number | undefined> => {
  let response = await app.fetch(image(group, id), { method: 'HEAD' })
  if (response.status === 404) return
  await answered(response)
  return Number(response.headers.get('content-length'))
}

export let photosAvailable = async (
  app: Binding,
  group: string,
  photos: string[],
): Promise<boolean> =>
  (await Promise.all(
    photos.map((id) => photoSize(app, group, id)),
  )).every((size) => !!size)

/** An accepted edition can go to the printer without its reference files. */
export let clearPhotos = async (app: Binding, group: string): Promise<void> => {
  await answered(await app.fetch(folder(group), { method: 'DELETE' }))
}

/** Whether this platform can process private images for an app's builders. */
export let referenceReady = async (app: Binding): Promise<boolean> =>
  (await app.fetch('/pay/references/ready')).ok
