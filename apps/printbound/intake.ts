import { bodyOf, holding, mediaTypeOf, sizeOf } from '@yaks/blob'
import { stored } from '@yaks/print/render'
import { runtime } from '@yaks/print/runtime'
import { caller } from '@yaks/print/service'
import { Refusal } from '@yaks/store'
import { principal } from '@yaks/store/caller'
import { root } from '@yaks/store/request'
import { begin } from './custom.ts'
import { seller } from './request.ts'
import { intakePage } from './site.ts'
import { COUNT, limit, PHOTO, type Words } from './site/intake.ts'
import type { Environment } from './worker.ts'

let headers = {
  'cache-control': 'private, no-store',
  'referrer-policy': 'same-origin',
}
let pictures = `Choose up to ${COUNT} JPEG or PNG photos of ${
  PHOTO / 1e6
} MB each.`
let invalid = () =>
  new Refusal('We couldn’t read your form. Please try again.', 400)

// Bound the multipart parser even for a streamed body without a stated length.
// The extra 64 KB covers all words and field headers.
export let form = async (request: Request) => {
  let type = request.headers.get('content-type') ?? ''
  if (!/^multipart\/form-data;/i.test(type)) throw invalid()
  let bytes = await holding(bodyOf(request), COUNT * PHOTO + 65536)
  if (!(bytes instanceof Uint8Array)) {
    await bytes.stream.cancel()
    throw new Refusal(pictures, 413)
  }
  return new Response(bytes, { headers: { 'content-type': type } })
    .formData().catch(() => {
      throw invalid()
    })
}

let wordsOf = (form: FormData) => {
  let text = (name: keyof typeof limit) => {
    let value = form.get(name) ?? ''
    if (typeof value !== 'string') throw invalid()
    return value.trim()
  }
  return {
    recipient: text('recipient'),
    idea: text('idea'),
    details: text('details'),
    email: text('email'),
  }
}

let check = (words: ReturnType<typeof wordsOf>, count: number) => {
  let { recipient, details, email, idea } = words
  if (!recipient) throw new Refusal('Tell us who the book is for.')
  if (!details) throw new Refusal('Add one or two details for the story.')
  if (!idea && !count) {
    throw new Refusal('Give us a story idea or choose a photo.')
  }
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) {
    throw new Refusal('Enter the email address for your preview.')
  }
  for (let name of Object.keys(limit) as (keyof typeof limit)[]) {
    if (words[name].length > limit[name]) {
      throw new Refusal(
        `Shorten the ${name} to ${limit[name]} characters or fewer.`,
      )
    }
  }
}

// Only bytes sent in this request can become references. A customer's
// filename, MIME label or an artifact ID in a text field does not qualify.
export let photosOf = async (form: FormData) => {
  let photos = []
  for (let file of form.getAll('photos')) {
    if (typeof file == 'string') throw new Refusal(pictures)
    if (!file.name && !file.size) continue
    if (form.get('consent') !== 'yes') {
      throw new Refusal('Confirm you have permission to use these photos.')
    }
    if (photos.length >= COUNT || file.size > PHOTO) {
      throw new Refusal(pictures, 413)
    }
    let bytes = await holding({ stream: file.stream(), size: file.size }, PHOTO)
    if (!(bytes instanceof Uint8Array)) throw new Refusal(pictures, 413)
    let mime = mediaTypeOf(bytes)
    if ((mime !== 'image/png' && mime !== 'image/jpeg') || !sizeOf(bytes)) {
      throw new Refusal(pictures)
    }
    photos.push({ bytes, mime })
  }
  return photos
}

export let intakeDoor = async (request: Request, env: Environment) => {
  let base = root(request)
  if (request.headers.get('origin') !== base.origin) {
    return new Response(null, { status: 403, headers })
  }
  let words: Words = {}, attached = false
  try {
    let data = await form(request)
    let brief = wordsOf(data)
    words = brief
    let files = await photosOf(data)
    attached = files.length > 0
    check(brief, files.length)
    let who = caller(request)
    if (files.length) principal(who)
    let ports = await runtime(env, seller(request))
    let photos = await Promise.all(
      files.map(({ bytes, mime }, i) =>
        stored(env.APP, who, bytes, mime, 'Reference photo ' + (i + 1))
      ),
    )
    let id = await begin(ports, who, { ...brief, photos })
    let location = new URL('checkout?book=' + encodeURIComponent(id), base).href
    return new Response(null, {
      status: 303,
      headers: { ...headers, location },
    })
  } catch (error) {
    if (!(error instanceof Refusal)) throw error
    let message = error.message +
      (attached ? ' Please choose your photos again.' : '')
    let page = await intakePage(env.FILES, base.href, words, message)
    return new Response(page.body, {
      status: error.status,
      headers: { ...headers, 'content-type': 'text/html; charset=utf-8' },
    })
  }
}
