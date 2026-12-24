import type { SignInSite } from '@yaks/browser/site'
import { markup } from '@yaks/html'
import { Button, Field, Form } from '@yaks/ui/parts'
import { createElement as h } from 'react'

export let PILOT_ROOT: string = '/_yaks/browser-pilot'
export let PILOT_ID: string = 'checks-browser-pilot'

// The two additional spaces are selected by identity so a reused slug
// does not inherit pilot access.
export let pilotIn = ({ eid, slug }: { eid: string; slug: string }) =>
  slug == 'checks' || eid == 'f9e359e0-37cc-4f80-bcc8-0973f06765fb' ||
  eid == 'e7f3a4a5-bf3a-43d5-a3d4-8489aa47495d'

export let pilotSite = (apex: string): SignInSite => ({
  origin: `https://checks.${apex}`,
  pages: [PILOT_ROOT],
  login: {
    path: PILOT_ROOT + '/sign-in',
    submit: PILOT_ROOT + '/sign-in',
    form: '#sign-in',
    username: '#username',
    password: '#password',
    button: '#continue',
  },
  challenge: { path: PILOT_ROOT + '/code', submit: PILOT_ROOT + '/code' },
  signedIn: {
    path: PILOT_ROOT + '/account',
    marker: '#signed-in',
    cookies: ['__Host-browser-pilot'],
  },
})

export type PilotProof = {
  username: string
  passwordHash: string
  codeHash: string
  until: number
}

type Proof = { username: string; until: number }
export type PilotAuth = {
  find(username: string): Promise<PilotProof | undefined>
  seal(stage: 'challenge' | 'account', proof: Proof): Promise<string>
  open(stage: 'challenge' | 'account', text: string): Promise<Proof | null>
  verified(text: string, digest: string): boolean
  consume(username: string, code: string): Promise<boolean>
  now(): number
}

let PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy':
    "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  // Keep Origin on the native form POST so the pilot can check its source.
  'referrer-policy': 'same-origin',
}

let html = (title: string, body: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><main><h1>${title}</h1>${body}</main></html>`,
    {
      status,
      headers: PAGE_HEADERS,
    },
  )

let login = () =>
  html(
    'Pilot sign-in',
    markup(h(
      Form,
      { id: 'sign-in', method: 'post', autoComplete: 'off' },
      h(
        Form.Field,
        null,
        h(Form.Label, { htmlFor: 'username' }, 'Username'),
        h(Field, {
          id: 'username',
          name: 'username',
          required: true,
          placeholder: '',
        }),
      ),
      h(
        Form.Field,
        null,
        h(Form.Label, { htmlFor: 'password' }, 'Password'),
        h(Field, {
          id: 'password',
          name: 'password',
          type: 'password',
          required: true,
          placeholder: '',
        }),
      ),
      h(Button, { id: 'continue', type: 'submit' }, 'Continue'),
    )),
  )

let challenge = () =>
  html(
    'Two-step verification',
    markup(h(
      Form,
      { method: 'post', autoComplete: 'off' },
      h(
        Form.Field,
        null,
        h(Form.Label, { htmlFor: 'code' }, 'One-time code'),
        h(Field, {
          id: 'code',
          name: 'code',
          autoComplete: 'one-time-code',
          required: true,
          placeholder: '',
        }),
      ),
      h(Button, { type: 'submit' }, 'Verify code'),
    )),
  )

let cookie = (name: string, value: string, age: number) =>
  `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}`

let cookieOf = (req: Request, name: string) =>
  req.headers.get('cookie')?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(name + '='))?.slice(name.length + 1) ?? ''

let CHALLENGE = '__Host-browser-pilot-challenge'
let ACCOUNT = '__Host-browser-pilot'

let redirect = (path: string, ...cookies: string[]) => {
  let headers = new Headers({ location: path, 'cache-control': 'no-store' })
  for (let value of cookies) headers.append('set-cookie', value)
  return new Response(null, { status: 303, headers })
}

export let browserPilot = async (
  req: Request,
  site: SignInSite,
  auth: PilotAuth,
): Promise<Response> => {
  let { pathname, origin } = new URL(req.url)
  let check = async (stage: 'challenge' | 'account', name: string) => {
    let proof = await auth.open(stage, cookieOf(req, name))
    return proof && proof.until > auth.now() ? proof : null
  }
  let two = site.challenge!
  if (req.method == 'GET') {
    if (pathname == PILOT_ROOT) {
      return html(
        'Managed browser pilot',
        '<p>This disposable account tests vault sign-in and private two-step verification.</p>',
      )
    }
    if (pathname == site.login.path) return login()
    if (pathname == two.path) {
      return (await check('challenge', CHALLENGE))
        ? challenge()
        : redirect(site.login.path)
    }
    if (pathname == site.signedIn.path) {
      return (await check('account', ACCOUNT))
        ? html(
          'Pilot account',
          '<p id="signed-in">Signed in to the pilot account.</p>',
        )
        : redirect(site.login.path)
    }
  }
  if (
    req.method == 'POST' && req.headers.get('origin') == origin &&
    req.headers.get('content-type')?.startsWith(
      'application/x-www-form-urlencoded',
    )
  ) {
    let length = Number(req.headers.get('content-length'))
    if (length < 1 || length > 4_096) return new Response(null, { status: 400 })
    let fields = new URLSearchParams(await req.text())
    if (pathname == site.login.submit) {
      let username = fields.get('username') ?? ''
      let proof = await auth.find(username)
      if (
        proof && proof.until > auth.now() &&
        auth.verified(fields.get('password') ?? '', proof.passwordHash)
      ) {
        let until = Math.min(proof.until, auth.now() + 5 * 60_000)
        return redirect(
          two.path,
          cookie(
            CHALLENGE,
            await auth.seal('challenge', { username, until }),
            300,
          ),
        )
      }
      return html(
        'Sign-in refused',
        '<p>The pilot account did not accept the sign-in.</p>',
        403,
      )
    }
    if (pathname == two.submit) {
      let challenge = await check('challenge', CHALLENGE)
      let proof = challenge && await auth.find(challenge.username)
      if (
        proof && await auth.consume(proof.username, fields.get('code') ?? '')
      ) {
        let account = { username: proof.username, until: proof.until }
        return redirect(
          site.signedIn.path,
          cookie(CHALLENGE, '', 0),
          cookie(
            ACCOUNT,
            await auth.seal('account', account),
            Math.ceil((proof.until - auth.now()) / 1000),
          ),
        )
      }
      return html(
        'Code refused',
        '<p>The pilot account did not accept the code.</p>',
        403,
      )
    }
  }
  return new Response(null, { status: 404 })
}
