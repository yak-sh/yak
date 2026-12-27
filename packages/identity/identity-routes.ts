// The identity endpoints the OAuth provider delegates to the platform.
import { INVITE, LINK } from '@yaks/platform/names'
import {
  HANDOFF,
  INVITE_CODE,
  LOGOUT,
  OAUTH,
  PASSKEY,
  SEARCH,
  SIGNIN_ADDRESS,
  SIGNIN_ADDRESS_REMOVE,
  WHO,
} from '@yaks/platform/routes'
import { inviteAt } from '@yaks/member/referral-link'
import type { SigninProvider } from './signin-rules.ts'

type Provider = { name: SigninProvider; at: 'begin' | 'callback' }
type Setup = {
  provider: Provider | null
  sent: string | null
  hasSession: boolean
}
type Form = { form: FormData; field: (name: string) => string }
type Inputs = Setup & Form & { method: string; path: string }
type ResponseOf = Response | undefined | Promise<Response | undefined>
type Act<T = void> = (input: T) => ResponseOf

type Actions = {
  invitation: Act
  acceptInvitation: Act
  joinInvitation: Act
  handoff: Act
  connect: Act
  confirm: Act<{ confirm: RegExpExecArray }>
  close: Act<{ close: RegExpExecArray }>
  logout: Act
  start: Act
  search: Act
  who: Act
  inviteCode: Act
  referral: Act<{ invite: string }>
  signIn: Act
  handoffConsent: Act
  mailCode: Act
  spendCode: Act
  passkey: Act
  removeAddress: Act
  viewRestore: Act
  restoreAddress: Act
  appSignIn: Act<{ sent: string; provider: Provider | null }>
  repostProvider: Act<{ form: FormData }>
  beginProvider: Act<{ provider: Provider }>
  finishProvider: Act<{ provider: Provider }>
  viewLink: Act
  useLink: Act
  manageLinks: Act
  authorize: Act
  allow: Act
}

type Route = (input: Inputs, actions: Actions) => ResponseOf
let at = (
  method: string,
  path: string,
  action: keyof Omit<
    Actions,
    | 'confirm'
    | 'close'
    | 'referral'
    | 'appSignIn'
    | 'repostProvider'
    | 'beginProvider'
    | 'finishProvider'
  >,
): Route =>
(i, a) => i.method == method && i.path == path ? a[action]() : undefined
let form = (i: Inputs): boolean => i.method == 'GET' || i.method == 'POST'

let routes = (
  endpoints: {
    handoff: string
    logout: string
    passkey: string
    authorize: string
    search: string
    who: string
    inviteCode: string
  },
): Route[] => [
  at('GET', INVITE, 'invitation'),
  at('POST', INVITE, 'acceptInvitation'),
  (i, a) => i.path.startsWith(`${INVITE}/`) ? a.joinInvitation() : undefined,
  at('GET', endpoints.handoff, 'handoff'),
  at('GET', '/connect', 'connect'),
  (i, a) => {
    let confirm = /^\/space\/([a-z0-9-]+)\/confirm\/([a-z]+)\/([0-9a-f-]{36})$/
      .exec(i.path)
    if (confirm && form(i)) return a.confirm({ confirm })
  },
  (i, a) => {
    let close = /^\/space\/([a-z0-9-]+)\/delete$/.exec(i.path)
    if (close && form(i)) return a.close({ close })
  },
  (i, a) =>
    i.hasSession ? at('POST', endpoints.logout, 'logout')(i, a) : undefined,
  (i, a) => i.hasSession ? at('POST', '/start', 'start')(i, a) : undefined,
  (i, a) => i.path == endpoints.search && form(i) ? a.search() : undefined,
  at('GET', endpoints.who, 'who'),
  at('GET', endpoints.inviteCode, 'inviteCode'),
  (i, a) => {
    let invite = inviteAt(i.path)
    if (invite && (i.method == 'GET' || i.method == 'HEAD')) {
      return a.referral({ invite })
    }
  },
  at('GET', '/login', 'signIn'),
  // A link to the sign-in is warmed with a HEAD (@yaks/ui/ahead). Answering it
  // as the GET would sign a held session in again, which only a press does.
  (i) =>
    i.method == 'HEAD' && i.path == '/login'
      ? new Response(null, {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'private, no-store',
        },
      })
      : undefined,
  at('POST', '/login/handoff', 'handoffConsent'),
  at('POST', '/login', 'mailCode'),
  at('POST', '/login/code', 'spendCode'),
  (i, a) =>
    i.method == 'POST' && i.path.startsWith(endpoints.passkey)
      ? a.passkey()
      : undefined,
  (i, a) =>
    i.sent ? a.appSignIn({ sent: i.sent, provider: i.provider }) : undefined,
  (i, a) =>
    i.method == 'POST' && i.provider?.at == 'callback'
      ? a.repostProvider({ form: i.form })
      : undefined,
  (i, a) =>
    i.method == 'POST' && i.provider?.at == 'begin'
      ? a.beginProvider({ provider: i.provider })
      : undefined,
  (i, a) =>
    i.method == 'GET' && i.provider?.at == 'callback'
      ? a.finishProvider({ provider: i.provider })
      : undefined,
  at('POST', SIGNIN_ADDRESS_REMOVE, 'removeAddress'),
  at('GET', SIGNIN_ADDRESS, 'viewRestore'),
  at('POST', SIGNIN_ADDRESS, 'restoreAddress'),
  at('GET', LINK, 'viewLink'),
  (i, a) =>
    i.method == 'POST' && i.path == LINK && i.field('t')
      ? a.useLink()
      : undefined,
  at('POST', LINK, 'manageLinks'),
  at('GET', endpoints.authorize, 'authorize'),
  at('POST', '/oauth/allow', 'allow'),
]

export type IdentityRoute = (
  req: Request,
  setup: Setup,
  actions: (input: Form) => Actions,
  lost: () => Response,
) => Promise<Response>

/** The first identity endpoint that returns a response handles the request. */
export let identityRouting = (
  endpoints: Parameters<typeof routes>[0],
): IdentityRoute => {
  let list = routes(endpoints)
  return async (req, setup, actions, lost) => {
    // A POST without a form asks the card again rather than throwing.
    let form = req.method == 'POST'
      ? await req.formData().catch(() => new FormData())
      : new FormData()
    let field = (name: string) => String(form.get(name) ?? '')
    let inputs = {
      ...setup,
      form,
      field,
      method: req.method,
      path: new URL(req.url).pathname,
    }
    let handlers = actions(inputs)
    for (let route of list) {
      let answer = route(inputs, handlers)
      if (answer && (answer = await answer)) return answer
    }
    return lost()
  }
}

/** Select and run a sign-in, handoff, consent, or space closing route. */
export let identityRoute: IdentityRoute = identityRouting({
  handoff: HANDOFF,
  logout: LOGOUT,
  passkey: PASSKEY,
  authorize: OAUTH.authorize,
  search: SEARCH,
  who: WHO,
  inviteCode: INVITE_CODE,
})
