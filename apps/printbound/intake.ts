import { bodyOf, holding } from '@yaks/blob'
import { runtime } from '@yaks/print/runtime'
import { caller } from '@yaks/print/service'
import { Refusal } from '@yaks/store'
import { root } from '@yaks/store/request'
import { begin } from './custom.ts'
import { seller } from './request.ts'
import { intakePage } from './site.ts'
import { limit, type Words } from './site/intake.ts'
import type { Environment } from './worker.ts'

let headers = {
  'cache-control': 'private, no-store',
  'referrer-policy': 'same-origin',
}
let invalid = () =>
  new Refusal('We couldn’t read your form. Please try again.', 400)

// Only text and upload receipts belong in the form.
export let form = async (request: Request) => {
  let type = request.headers.get('content-type') ?? ''
  if (!/^multipart\/form-data;/i.test(type)) throw invalid()
  let bytes = await holding(bodyOf(request), 65536)
  if (!(bytes instanceof Uint8Array)) {
    await bytes.stream.cancel()
    throw invalid()
  }
  let result = await new Response(bytes, { headers: { 'content-type': type } })
    .formData().catch(() => {
      throw invalid()
    })
  return result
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

let check = (words: ReturnType<typeof wordsOf>) => {
  let { recipient, details, email, idea } = words
  if (!recipient) throw new Refusal('Tell us who the book is for.')
  if (!details) throw new Refusal('Add one or two details for the story.')
  if (!idea) {
    throw new Refusal('Give us a story idea.')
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

export let intakeDoor = async (request: Request, env: Environment) => {
  let base = root(request)
  if (request.headers.get('origin') !== base.origin) {
    return new Response(null, { status: 403, headers })
  }
  let words: Words = {}
  try {
    let data = await form(request)
    let brief = wordsOf(data)
    words = brief
    if (data.has('photos') || data.has('references')) {
      throw new Refusal(
        'This form accepts text only. Describe the characters in your story instead.',
      )
    }
    check(brief)
    let ports = await runtime(env, seller(request))
    let id = await begin(ports, caller(request), { ...brief, photos: [] })
    let location = new URL('checkout?book=' + encodeURIComponent(id), base).href
    return new Response(null, {
      status: 303,
      headers: { ...headers, location },
    })
  } catch (error) {
    if (!(error instanceof Refusal)) throw error
    let page = await intakePage(env.FILES, base.href, words, error.message)
    return new Response(page.body, {
      status: error.status,
      headers: { ...headers, 'content-type': 'text/html; charset=utf-8' },
    })
  }
}
