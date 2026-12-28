// An app's own sign-in page (D-523), at `/_yaks/signin` under the app's
// address: the app's name, icon, colours and one line of its words, then an
// email address or mobile number, then the code. Browser windows continue
// at the platform's own origin. Installed windows can still sign in locally
// with a code that only opens their space.
//
// The other ways in (Google, Apple, a passkey) happen at yaks.app's own
// address: one client is registered with each provider, and a passkey is made
// for yaks.app, whose ceremony only yaks.app's own origin may answer, since
// any page on a space's address may run one. The page sends the person there
// with a sealed `Errand` saying where they go back to (`sendAway`), and
// `awayPage` is what is drawn there.
import { REFUSED } from '@yaks/api/headers'
import { markup } from '@yaks/html'
import { mode, reads } from '@yaks/member'
import { shown } from '@yaks/phone'
import { Button, Card, Field, Form } from '@yaks/ui/parts'
import { createElement as h, type ReactNode } from 'react'
import { esc } from '@yaks/html/escape'
import { type Host, url as hostUrl } from '@yaks/platform/host'
import { type Preview, tags } from '@yaks/platform/link-preview'
import {
  APP_GUIDE_CSS,
  PASSKEY,
  PASSKEY_OPTIONS,
  returnOn,
  shownRoot,
  SIGNIN_PAGE,
} from '@yaks/platform/routes'
import { asset } from '@yaks/platform/site-assets'
import { opened, seal } from '@yaks/platform/seal'

/** What a code that opened nothing is told. */
export let MISTYPED =
  'The sign-in code expired or was mistyped. Re-enter the code or request a new one.'

/** What a letter's link that opens nothing is told. */
export let EXPIRED =
  'The sign-in link expired or was already used. Ask for a new code.'

/** What a sign-in that began at an app and took too long is told. */
export let LAPSED = 'That sign-in page has expired. Sign in again.'

/** What a page says when the failure is ours: the words of what failed go to
 * the tracker, never to a person. */
export let OUR_FAULT = 'something went wrong on our side'

/** Why a code's letter never left, and whether the tracker heard of it. */
export type Failed = { why: string; told: boolean }

/** What asking for a code at what was typed came to: the address as kept,
 * and either why no code goes there or what becomes of its letter. */
export type Asked =
  & { address: string }
  & (
    | { why: string; status: number }
    | {
      letter: Promise<Failed | null>
      /** the nonce this browser holds in `BEGAN`, for the letter's link */
      nonce?: string
    }
  )

/** A page sent in two parts: `later` replaces `marker` once it is known. */
export type Stage = (
  open: string,
  close: string,
  later: { marker: string; contents: Promise<string> } | undefined,
  init: ResponseInit,
) => Response

export type Doors = {
  /** whether this browser is signed in here already */
  signedIn(): Promise<boolean>
  /** what a shared link to this page says of the address it hands back to,
   * where that says more than the app's name */
  preview(back: string): Promise<Preview | undefined>
  /** whether a code can go by text */
  texts(): Promise<boolean>
  /** what a text agrees to, said under the box */
  note: string
  /** The ordinary browser uses the platform form; the installed window keeps this one. */
  apexCodes?: boolean
  /** ask for a code, to be handed back to `back` */
  ask(typed: string, back: string): Promise<Asked>
  /** spend a typed code: signed in here and sent to `back`, or null where
   * the code opened nothing */
  code(address: string, code: string, back: string): Promise<Response | null>
  /** send a letter's link that names this page on to yaks.app, where it is
   * spent, or null for no link of this page's */
  link(t: string): Promise<Response | null>
  /** the ways in beside a code that this deploy offers */
  ways(): Promise<Way[]>
  /** send them to yaks.app to sign in that way and be handed back to `back`
   * (`sendAway`), or null for a way that isn't one */
  away(way: string, back: string): Promise<Response | null>
  stage: Stage
}

/** A way in beside a code, as its button says it, with its mark (an SVG). */
export type Way = { name: string; label: string; logo?: string }

export type Look = {
  name: string
  lead?: string | null
  /** the icon's address */
  icon: string
  theme?: {
    themeColor?: string | null
    backgroundColor?: string | null
  } | null
}

// The page's look, and the preview tags a shared link to it unfurls into.
type Drawn = Look & { head?: string }

/** The name a stranger is shown: the app's where they may open it or the
 * address is the app's own (`mounted`, its own domain), else `space`, what a
 * stranger may call the space (./space-name.ts), so a guessed address never
 * says a private app's title.
 *
 * ```ts
 * import { shownName } from '@yaks/identity/signin-page'
 * import { assertEquals } from '@std/assert'
 * let app = { slug: 'books', title: 'Books', access: 'private' }
 * assertEquals(shownName('Ada', app, false), 'Ada')
 * assertEquals(shownName('Ada', app, true), 'Books')
 * assertEquals(shownName('Ada', { ...app, access: 'public' }, false), 'Books')
 * ```
 */
export let shownName = (
  space: string,
  app: { slug: string; title?: string | null; access?: string | null },
  mounted: boolean,
): string =>
  mounted || reads(mode(app.access), null) ? app.title || app.slug : space

// A `#rgb` or `#rrggbb` colour's relative luminance (WCAG), else null.
let luminance = (color: string): number | null => {
  let hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color)?.[1]
  if (!hex) return null
  let full = hex.length == 3 ? [...hex].map((c) => c + c).join('') : hex
  let [r, g, b] = [0, 2, 4].map((i) => {
    let v = parseInt(full.slice(i, i + 2), 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** The app's colours on its page: `backgroundColor` around the card, and
 * `themeColor` filling the send button, its words black or white, whichever
 * reads. The card is light or dark as the background is, whatever the device
 * prefers. A colour that is no hex one leaves the page's own.
 *
 * ```ts
 * import { painted } from '@yaks/identity/signin-page'
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   painted({ themeColor: '#123', backgroundColor: 'red;}' }),
 *   '.SignIn .Button-go{--button-fill:#123;--button-ink:#fff}',
 * )
 * assertEquals(
 *   painted({ backgroundColor: '#fff' }),
 *   ':root{color-scheme:light}.SignIn{background:#fff}',
 * )
 * ```
 */
export let painted = (theme: Look['theme']): string => {
  let fill = theme?.themeColor ?? '', around = theme?.backgroundColor ?? ''
  let light = luminance(fill), ground = luminance(around)
  return (ground == null
    ? ''
    : `:root{color-scheme:${
      ground > 0.179 ? 'light' : 'dark'
    }}.SignIn{background:${around}}`) +
    (light == null
      ? ''
      : `.SignIn .Button-go{--button-fill:${fill};--button-ink:${
        light > 0.179 ? '#000' : '#fff'
      }}`)
}

let CSS = '.SignIn{min-height:100svh;display:grid;place-items:center;' +
  'padding:1rem;box-sizing:border-box}' +
  '.SignIn_Card{box-sizing:border-box;width:min(100%,26rem);display:grid;' +
  'gap:var(--gap);padding:1.5rem 1.25rem}' +
  '.SignIn_Card :where(h1,p){margin:0;overflow-wrap:anywhere}' +
  '.SignIn_Icon{width:4.5rem;height:4.5rem;border-radius:22%}' +
  '.SignIn_Head{display:grid;gap:.5rem;justify-items:center;' +
  'text-align:center}' +
  '.SignIn_Why{color:var(--negative)}' +
  '.SignIn_Ways:not([hidden]){display:grid;gap:.5rem}' +
  '.SignIn_Ways>.Button{justify-self:stretch;justify-content:center;' +
  'gap:.5rem}' +
  '.SignIn_Or{color:var(--muted);text-align:center}' +
  '.SignIn_On{color:var(--muted);font-size:var(--small);text-align:center}'

let LATER = '<div data-later=""></div>'

let document = (
  app: Drawn,
  kids: ReactNode[],
  doors: { stage: Stage },
  status = 200,
  later?: Promise<ReactNode>,
): Response => {
  let open = '<!doctype html><html lang="en" data-yak-kit><head>' +
    '<meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="color-scheme" content="light dark">' +
    '<meta name="robots" content="noindex">' +
    `<title>Sign in to ${esc(app.name)}</title>` +
    (app.head ?? '') +
    `<link rel="icon" href="${esc(app.icon)}">` +
    `<link rel="stylesheet" href="${APP_GUIDE_CSS}">` +
    `<style>${CSS}${painted(app.theme)}</style>` +
    '</head><body class="SignIn">' +
    markup(h(
      Card,
      { as: 'main', className: 'SignIn_Card' },
      h(
        'header',
        { className: 'SignIn_Head' },
        h('img', {
          className: 'SignIn_Icon',
          src: app.icon,
          alt: '',
          width: 72,
          height: 72,
        }),
        h('h1', null, app.name),
        app.lead ? h('p', null, app.lead) : null,
      ),
      ...kids,
      later ? h('div', { 'data-later': '' }) : null,
      h('p', { className: 'SignIn_On' }, 'on yaks.app'),
    ))
  return doors.stage(
    open,
    '</body></html>',
    later && { marker: LATER, contents: later.then((it) => markup(it)) },
    {
      status,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'private, no-store',
        'referrer-policy': 'no-referrer',
        'content-security-policy': "frame-ancestors 'none'",
        // A card asked again says why in words, never in JSON.
        ...status >= 400 && status < 500 ? { [REFUSED]: '1' } : {},
      },
    },
  )
}

let held = (name: string, value: string) =>
  h(Form.Hidden, { name, defaultValue: value })

let why = (said?: string) =>
  said ? h('p', { className: 'SignIn_Why', role: 'alert' }, said) : null

let send = (label: string) => h(Button, { type: 'submit', mod: 'go' }, label)

type At = { action: string; back: string; env: Host; errand?: string }

let context = (at: At) =>
  at.errand ? held('app', at.errand) : held('return', at.back)

// One form, a button a way: the press says which in `with`.
let waysForm = (at: At, ways: Way[]) =>
  ways.length
    ? [
      h('p', { className: 'SignIn_Or' }, 'Or'),
      h(
        Form,
        { method: 'post', action: at.action, className: 'SignIn_Ways' },
        context(at),
        ...ways.map((way) =>
          h(
            Button,
            { key: way.name, type: 'submit', name: 'with', value: way.name },
            way.logo
              ? h('span', { dangerouslySetInnerHTML: { __html: way.logo } })
              : null,
            way.label,
          )
        ),
      ),
    ]
    : []

let addressForm = async (
  app: Drawn,
  at: At,
  doors: Pick<Doors, 'stage' | 'texts' | 'ways' | 'note' | 'apexCodes'>,
  said?: string,
  status = 200,
) => {
  let [texts, ways] = await Promise.all([doors.texts(), doors.ways()])
  return document(
    app,
    [
      why(said),
      h(
        Form,
        {
          method: 'post',
          action: at.action,
          hidden: doors.apexCodes,
          'data-local-code': doors.apexCodes || undefined,
        },
        context(at),
        h(
          Form.Field,
          null,
          h(
            Form.Label,
            { htmlFor: 'sign-in-address' },
            texts ? 'Email or mobile number' : 'Email',
          ),
          h(
            Form.Line,
            null,
            h(Field, {
              id: 'sign-in-address',
              name: 'address',
              required: true,
              autofocus: true,
              ...texts
                ? {
                  type: 'text',
                  autocomplete: 'username',
                  autocapitalize: 'off',
                  spellcheck: 'false',
                  placeholder: 'you@example.com',
                  'aria-describedby': 'by-text',
                }
                : {
                  type: 'email',
                  autocomplete: 'email',
                  placeholder: 'you@example.com',
                },
            }),
            send('Send me a code'),
          ),
          texts
            ? h(
              Form.Hint,
              { id: 'by-text' },
              `${doors.note} Terms: `,
              h('a', { href: hostUrl(at.env, '/terms') }, 'yaks.app/terms'),
              ' Privacy: ',
              h('a', { href: hostUrl(at.env, '/privacy') }, 'yaks.app/privacy'),
            )
            : null,
        ),
      ),
      doors.apexCodes
        ? h(
          Form,
          {
            method: 'post',
            action: at.action,
            'data-apex-code': '',
          },
          context(at),
          h(
            Button,
            { type: 'submit', name: 'with', value: 'code', mod: 'go' },
            'Continue with email or text',
          ),
        )
        : null,
      doors.apexCodes
        ? h('script', {
          dangerouslySetInnerHTML: {
            __html:
              "if(navigator.standalone || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches){document.querySelector('[data-local-code]').hidden=false;document.querySelector('[data-apex-code]').hidden=true}",
          },
        })
        : null,
      ...waysForm(at, ways),
    ],
    doors,
    status,
  )
}

let codeForm = (
  app: Look,
  at: At,
  doors: Pick<Doors, 'stage'>,
  address: string,
  { said, status = 200, letter }: {
    said?: string
    status?: number
    letter?: Promise<Failed | null>
  } = {},
) => {
  let text = !address.includes('@')
  let to = text ? shown(address) : address
  return document(
    app,
    [
      why(said),
      h(
        'p',
        null,
        `${text ? 'Check your texts' : 'Check your email'} for a six-digit ` +
          `code at ${to}. Delivery can take a moment. The code is valid for ` +
          'ten minutes.',
      ),
      h(
        Form,
        { method: 'post', action: at.action },
        context(at),
        held('address', address),
        h(
          Form.Field,
          null,
          h(Form.Label, { htmlFor: 'sign-in-code' }, 'Your six-digit code'),
          h(
            Form.Line,
            null,
            h(Field, {
              id: 'sign-in-code',
              name: 'code',
              inputmode: 'numeric',
              pattern: '[0-9]{6}',
              maxlength: 6,
              required: true,
              autofocus: true,
              autocomplete: 'one-time-code',
              placeholder: '6 digits',
            }),
            send('Sign in'),
          ),
        ),
      ),
      h(
        Form,
        { method: 'post', action: at.action },
        context(at),
        held('address', address),
        h(Button, { type: 'submit' }, 'Send a new code'),
      ),
    ],
    doors,
    status,
    letter?.then((left) =>
      why(
        left
          ? `The ${text ? 'text' : 'letter'} with your code to ${to} never ` +
            `left: ${left.why.replace(/\.?$/, '.')}` +
            (left.told ? ' We have been told.' : '')
          : undefined,
      )
    ),
  )
}

/** The app's branded address and code forms, served and posted on the apex. */
export let apexCodePage = (
  env: Host,
  app: Errand,
  errand: string,
  doors: Pick<Doors, 'stage' | 'texts' | 'note'>,
  result?: Asked,
  mistyped?: string,
): Response | Promise<Response> => {
  let at = { action: '/login', back: app.to, env, errand }
  let forms = { ...doors, ways: () => Promise.resolve([]) }
  if (mistyped != null) {
    return codeForm(app, at, forms, mistyped, { said: MISTYPED, status: 400 })
  }
  if (!result || 'why' in result) {
    return addressForm(app, at, forms, result?.why, result?.status)
  }
  return codeForm(app, at, forms, result.address, { letter: result.letter })
}

/** Answer an app's sign-in page. `mount` is the root the app answers at for
 * the browser that asked. */
export let signInPage = async (
  req: Request,
  app: Look,
  mount: string,
  env: Host,
  doors: Doors,
): Promise<Response> => {
  let root = shownRoot(req, mount)
  let page = new URL(SIGNIN_PAGE.slice(1), root)
  let back = (to?: string | null) => returnOn(page, to) ?? root.href
  let at = (to: string): At => ({ action: page.pathname, back: to, env })
  let go = (to: string) =>
    new Response(null, { status: 303, headers: { location: to } })
  let expired = () => addressForm(app, at(root.href), doors, EXPIRED, 400)
  if (req.method == 'GET' || req.method == 'HEAD') {
    let q = new URL(req.url).searchParams
    let to = back(q.get('return'))
    // A letter's link from before they opened on yaks.app: sent there, and
    // never spent here, where the app's own code can read the address.
    let t = q.get('t')
    if (t) return await doors.link(t) ?? expired()
    if (await doors.signedIn()) return go(to)
    let preview = await doors.preview(to) ?? {
      title: `Sign in to ${app.name}`,
      description: app.lead || `Sign in to ${app.name}.`,
      image: new URL(app.icon, root).href,
    }
    let head = tags(env, preview)
    return addressForm({ ...app, head }, at(to), doors)
  }
  if (req.method != 'POST') {
    return new Response(null, {
      status: 405,
      headers: { allow: 'GET, HEAD, POST' },
    })
  }
  let form = await req.formData().catch(() => new FormData())
  let field = (name: string) => String(form.get(name) ?? '')
  let t = field('t')
  if (t) return await doors.link(t) ?? expired()
  let to = back(field('return'))
  let way = field('with')
  if (way) {
    return await doors.away(way, to) ??
      addressForm(app, at(to), doors, undefined, 400)
  }
  let address = field('address')
  if (form.has('code')) {
    return await doors.code(address, field('code'), to) ??
      codeForm(app, at(to), doors, address, { said: MISTYPED, status: 400 })
  }
  let asked = await doors.ask(address, to)
  if ('why' in asked) {
    return addressForm(app, at(to), doors, asked.why, asked.status)
  }
  let { letter, nonce } = asked
  let card = await codeForm(app, at(to), doors, asked.address, { letter })
  if (nonce) card.headers.append('set-cookie', began(nonce))
  return card
}

/** What an app's page sends to yaks.app with a person signing in there: the
 * app as its page looks, the page itself, where they go back to, the space and
 * app signed in to, and what the browser that began here holds in `BEGAN`. */
export type Errand = Look & {
  page: string
  to: string
  space: string
  /** none where the page is the space's own */
  app?: string
  nonce: string
}

/** The cookie on an app's host saying this browser began a sign-in there. A
 * handoff to that host is spent without a consent press only by the browser
 * that holds what its token names. */
export let BEGAN = '__Host-yak_began'

// How long a sign-in begun at an app is good for, in seconds: a provider's
// own screens and an app's page both have to be got through in it.
let BEGUN = 1200

/** The cookie that says so, for `nonce`. */
export let began = (nonce: string, age: number = BEGUN): string =>
  `${BEGAN}=${nonce}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`

/** The cookie that forgets a sign-in once it has come back. */
export let finished: string = began('', 0)

/** Send a browser from an app's page to yaks.app's `path`, with `errand`
 * sealed in its `app` query. */
export let sendAway = async (
  env: Host,
  secret: string,
  path: string,
  errand: Errand,
): Promise<Response> => {
  let to = new URL(hostUrl(env, path))
  let held = { ...errand, until: Date.now() + BEGUN * 1000 }
  to.searchParams.set('app', await seal('app-signin', held, secret))
  return new Response(null, {
    status: 303,
    headers: { location: to.href, 'set-cookie': began(errand.nonce) },
  })
}

/** The errand `t` carries, or null for one that is none or has run out. */
export let errandIn = async (
  secret: string,
  t: string | null | undefined,
): Promise<Errand | null> => {
  let held = t
    ? await opened<Errand & { until: number }>('app-signin', t, secret)
    : null
  return held && held.until > Date.now() ? held : null
}

/** yaks.app's page for a person an app sent there, wearing the app's look:
 * the passkey button for `passkey` (the errand, posted back with the answer),
 * or `said`, why signing in failed, and the way back to the app's page. */
export let awayPage = (
  env: Host,
  errand: Errand,
  doors: { stage: Stage },
  { passkey, said, status = 200 }: {
    passkey?: string
    said?: string
    status?: number
  } = {},
): Response => {
  let { name, icon, theme } = errand
  let head = passkey
    ? `<script type="module" src="${esc(asset(env, '_passkey.js'))}"></script>`
    : ''
  return document(
    { name, icon, theme, head },
    [
      why(said),
      // A passkey signs them in wherever the errand says, so it is said.
      passkey
        ? h('p', null, `This signs you in at ${new URL(errand.to).host}.`)
        : null,
      passkey
        ? h(
          Form,
          {
            method: 'post',
            action: PASSKEY,
            className: 'SignIn_Ways',
            hidden: true,
            'data-passkey': 'sign-in',
            'data-passkey-options': PASSKEY_OPTIONS,
          },
          held('app', passkey),
          h(Button, { type: 'submit', mod: 'go' }, 'Sign in with a passkey'),
          h(Form.Hint, { role: 'alert', 'data-passkey-said': '' }),
        )
        : null,
      h(
        'p',
        { className: 'SignIn_Or' },
        h(
          'a',
          { href: `${errand.page}?return=${encodeURIComponent(errand.to)}` },
          'Sign in another way',
        ),
      ),
    ],
    doors,
    status,
  )
}
