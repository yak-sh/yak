// The browser's half of passkeys: forms that make one or sign in with one,
// marked in their markup, so a page needs no script of its own.
//
// - `<form data-passkey="add" data-passkey-options="/url">` makes a passkey
//   when submitted: it posts to the options URL for what to make, asks the
//   browser to make it, and posts the answer to its own action in a
//   `passkey` field, following where that answer sends it.
// - `<form data-passkey="sign-in" data-passkey-options="/url">` signs in the
//   same way, submitting itself with the answer, and, when the page has a
//   field whose `autocomplete` ends in `webauthn`, offers the browser's
//   passkeys in that field's autofill from the moment it is bound
//   (conditional mediation).
//
// Mark the forms `hidden`: `reveal` shows them where the browser can do
// passkeys. An answer the person cancelled says nothing; anything else is
// said in the form's `[data-passkey-said]`, when it has one.

type Json = Record<string, unknown>

let bytes = (text: string) =>
  Uint8Array.from(
    atob(text.replaceAll('-', '+').replaceAll('_', '/')),
    (c) => c.charCodeAt(0),
  ).buffer

let text = (buffer: ArrayBuffer | null) =>
  buffer
    ? btoa(String.fromCharCode(...new Uint8Array(buffer)))
      .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
    : null

let ids = (list?: { id: string }[]) =>
  list?.map((c) => ({ ...c, id: bytes(c.id) }))

type PKC = typeof PublicKeyCredential & {
  parseCreationOptionsFromJSON?: (o: Json) => PublicKeyCredentialCreationOptions
  parseRequestOptionsFromJSON?: (o: Json) => PublicKeyCredentialRequestOptions
}

// The options' JSON as the browser takes them, where it cannot read the
// JSON itself.
let creationOf = (o: Json): PublicKeyCredentialCreationOptions =>
  (PublicKeyCredential as PKC).parseCreationOptionsFromJSON?.(o) ?? {
    ...o,
    challenge: bytes(o.challenge as string),
    user: {
      ...(o.user as Json),
      id: bytes((o.user as { id: string }).id),
    },
    excludeCredentials: ids(o.excludeCredentials as { id: string }[]),
  } as PublicKeyCredentialCreationOptions

let requestOf = (o: Json): PublicKeyCredentialRequestOptions =>
  (PublicKeyCredential as PKC).parseRequestOptionsFromJSON?.(o) ?? {
    ...o,
    challenge: bytes(o.challenge as string),
    allowCredentials: ids(o.allowCredentials as { id: string }[]),
  } as PublicKeyCredentialRequestOptions

// A credential's answer as JSON, where the browser cannot say it itself.
let jsonOf = (c: PublicKeyCredential): Json => {
  if (typeof c.toJSON == 'function') return c.toJSON() as unknown as Json
  let r = c.response
  return {
    id: c.id,
    rawId: text(c.rawId),
    type: c.type,
    response: r instanceof AuthenticatorAssertionResponse
      ? {
        clientDataJSON: text(r.clientDataJSON),
        authenticatorData: text(r.authenticatorData),
        signature: text(r.signature),
        userHandle: text(r.userHandle),
      }
      : {
        clientDataJSON: text(r.clientDataJSON),
        authenticatorData: text(
          (r as AuthenticatorAttestationResponse).getAuthenticatorData(),
        ),
        publicKey: text((r as AuthenticatorAttestationResponse).getPublicKey()),
        publicKeyAlgorithm: (r as AuthenticatorAttestationResponse)
          .getPublicKeyAlgorithm(),
        transports: (r as AuthenticatorAttestationResponse).getTransports(),
      },
  }
}

/** Whether this browser can make and use passkeys at all. */
export let able = (): boolean =>
  typeof PublicKeyCredential == 'function' && !!navigator.credentials

// What the options URL answers: the options, with the challenge the server
// now holds for this browser.
let optionsAt = async (url: string) => {
  let r = await fetch(url, { method: 'POST', credentials: 'same-origin' })
  if (!r.ok) throw new Error((await r.text()) || 'Passkeys are unavailable.')
  return await r.json() as Json
}

/** Make a passkey from the options at `url`, as JSON to post back. */
export let make = async (url: string): Promise<Json> => {
  let made = await navigator.credentials.create({
    publicKey: creationOf(await optionsAt(url)),
  })
  return jsonOf(made as PublicKeyCredential)
}

/** Answer the request `options` with a passkey, as JSON to post back. Null
 * when nobody chose one. */
export let answer = async (
  options: Json,
  mediation: CredentialMediationRequirement = 'optional',
  signal?: AbortSignal,
): Promise<Json | null> => {
  let used = await navigator.credentials.get({
    publicKey: requestOf(options),
    mediation,
    signal,
  })
  return used ? jsonOf(used as PublicKeyCredential) : null
}

/** Sign in with a passkey, from the options at `url`: in the page's
 * autofill when `mediation` is `conditional`, else in the browser's own
 * sheet. Null when nobody chose one. */
export let use = async (
  url: string,
  mediation: CredentialMediationRequirement = 'optional',
  signal?: AbortSignal,
): Promise<Json | null> => answer(await optionsAt(url), mediation, signal)

/** Whether a failure is the person's own no: cancelled, timed out, or a
 * ceremony we aborted to start another. */
export let declined = (e: unknown): boolean =>
  e instanceof DOMException &&
  (e.name == 'NotAllowedError' || e.name == 'AbortError')

let say = (form: HTMLFormElement, words: string) => {
  let out = form.querySelector<HTMLElement>('[data-passkey-said]')
  if (out) out.textContent = words
}

// The form's own fields with a ceremony's answer in `passkey`.
let filled = (form: HTMLFormElement, answer: Json) => {
  let field = form.querySelector<HTMLInputElement>('input[name="passkey"]') ??
    form.appendChild(Object.assign(form.ownerDocument.createElement('input'), {
      type: 'hidden',
      name: 'passkey',
    }))
  field.value = JSON.stringify(answer)
  return form
}

// A new passkey posted, and the page its answer sends to followed; or what
// went wrong, thrown to be said.
let added = async (form: HTMLFormElement, answer: Json) => {
  let fields = filled(form, answer).querySelectorAll<HTMLInputElement>(
    'input[name]',
  )
  let r = await fetch(form.getAttribute('action')!, {
    method: 'POST',
    body: new URLSearchParams([...fields].map((f) => [f.name, f.value])),
    credentials: 'same-origin',
  })
  if (!r.ok) throw new Error(await r.text())
  location.assign(r.url)
}

/** Show every form marked `data-passkey` in `root`, where this browser can
 * do passkeys. */
export let reveal = (root: ParentNode = document): void => {
  if (!able()) return
  for (let form of root.querySelectorAll<HTMLElement>('form[data-passkey]')) {
    form.hidden = false
  }
}

/** Run the ceremony of every form marked `data-passkey` in `root`, as it
 * stands now or is drawn later, and offer passkeys in the page's autofill;
 * the answer lets go of it all. */
export let bind = (root: ParentNode = document): () => void => {
  if (!able()) return () => {}
  let offered: AbortController | null = null
  let bound = true
  let ceremony = async (form: HTMLFormElement, conditional = false) => {
    let url = form.dataset.passkeyOptions!
    offered?.abort()
    let mine = new AbortController()
    offered = mine
    try {
      if (form.dataset.passkey == 'add') {
        return await added(form, await make(url))
      }
      let used = await use(
        url,
        conditional ? 'conditional' : 'optional',
        mine.signal,
      )
      if (used) return filled(form, used).submit()
    } catch (e) {
      if (!declined(e)) say(form, e instanceof Error ? e.message : String(e))
    }
    if (offered == mine) offered = null
    if (!conditional) offer()
  }
  // The passkeys in the address field's autofill, offered again whenever
  // the browser's own sheet closes, since starting one ends the other.
  let offer = () => {
    let form = root.querySelector<HTMLFormElement>(
      'form[data-passkey="sign-in"]',
    )
    if (!form || !bound || offered) return
    if (!root.querySelector('input[autocomplete$="webauthn"]')) return
    PublicKeyCredential.isConditionalMediationAvailable?.().then((yes) => {
      if (yes && bound && !offered) ceremony(form, true)
    })
  }
  let submit = (e: Event) => {
    let form = (e.target as Element).closest?.('form[data-passkey]') as
      | HTMLFormElement
      | null
    if (!form) return
    e.preventDefault()
    say(form, '')
    ceremony(form)
  }
  reveal(root)
  root.addEventListener('submit', submit)
  offer()
  return () => {
    bound = false
    root.removeEventListener('submit', submit)
    offered?.abort()
  }
}
