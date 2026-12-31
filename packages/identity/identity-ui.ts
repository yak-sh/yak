// The identity door's pages (identity.ts): asking for an address and its
// code, an invitation's one click, connecting an agent, linking and handing
// off a sign-in, allowing an agent in and closing a space. Apart from pages.ts,
// so a page that only serves a space never compiles the sign-in's phone
// numbers or the connector's words (T-148886).
import { reasonFor, type Why } from '@yaks/connections/why'
import { Reason } from '@yaks/ui/Reason'
import { Button, Card, Field, Form, Loading, Rows } from '@yaks/ui/parts'
import { SENT } from '@yaks/ux/sending'
import { createElement as h, Fragment } from 'react'
import type { Face } from '@yaks/connections/connections-page'
import { appTile as tile } from '@yaks/dashboard/app-tile'
import { shown } from '@yaks/phone'
import type { Failed } from './signin-page.ts'
import { CODE_NOTE } from './signin-copy.ts'
import { texted } from './signin-rules.ts'
import { beginPath, type Offered } from './signin-provider.ts'
import {
  MANAGE,
  managePath,
  MCP_REPL,
  PASSKEY,
  PASSKEY_OPTIONS,
  SIGNIN_ADDRESS,
} from '@yaks/platform/routes'
import { destination, type Preview } from '@yaks/platform/link-preview'
import type { Copy } from './signin-copy.ts'
import { apex, type Host, spaceHost, url } from '@yaks/platform/host'
import { INVITE, PITCH } from '@yaks/platform/names'
import { STARTER } from '@yaks/platform/plans'

import {
  about,
  home,
  type Kids,
  type Offer,
  run,
  type Said,
  said,
} from '@yaks/dashboard/page-presentation'
import { held, send, status } from '@yaks/dashboard/page-parts'
import { howTo, keyBox, logo, signingIn } from '@yaks/connections/connect-parts'
import { credentialLabel } from '@yaks/connections/connect-parts'

export type { Failed } from './signin-page.ts'
export type Page = (env: Host, at: Said, ...parts: Kids[]) => Response

/** What the sign-in's door is pictured with: the sky over it, and the yak on
 * its line. */
export type Scenery = { sky: () => Kids; yak: () => Kids }

/** Sign-in and consent pages drawn through the host's page shell. */
let pages = (page: Page, { sky, yak }: Scenery): IdentityPages => {
  /** The sign-in's door: the home page's hero (@yaks/site/home), its sky
   * over it and the yak on its line, with the sign-in's words laid out in the
   * sky as the hero's are, and no card. The lead, when it is the pitch, is the
   * hero's kicker over the title; any other lead is said under it. The words
   * and the parts are the page's own, so this is only how they look
   * (pages.css `.Door`). Its id is what the home page swaps in when somebody
   * on it goes to sign in (@yaks/site/home door.js). */
  let door = (env: Host, at: Said & { lead: string }, ...parts: Kids[]) => {
    let kicker = at.lead == PITCH
    return page(
      env,
      {
        ...at,
        lead: undefined,
        layout: 'Door',
        preview: at.preview ?? {
          title: `${at.title} · yaks.app`,
          description: at.lead,
        },
      },
      sky(),
      h(
        'section',
        { className: 'Door', id: 'door', 'aria-labelledby': 'door-title' },
        // The words in a frame of their own, so a frame a send draws
        // (@yaks/ux/sending `SENT`) stands in their place under the same sky.
        h(
          'div',
          { className: 'Door_Words' },
          kicker
            ? h('p', { className: 'Hello_Kicker' }, at.lead.replace(/\.$/, ''))
            : null,
          h('h1', { className: 'Door_Title', id: 'door-title' }, at.title),
          kicker ? null : h('p', { className: 'Door_Lead' }, at.lead),
          ...parts,
        ),
        h(
          'div',
          { className: 'Hello_Yak' },
          yak(),
        ),
        h('div', { className: 'Sky_End', 'aria-hidden': 'true' }),
      ),
    )
  }

  // The path of an address, whole or bare; nothing, for one that is neither.
  let pathOf = (href: string) => {
    try {
      return new URL(href, 'https://x').pathname
    } catch {
      return ''
    }
  }

  // What each card carries forward: the authorize request's own query string,
  // so the code form lands back where it started, and the page the person was
  // on before they were asked to sign in, so the code hands them back to it
  // (T-32593). Whether that address is one to follow is the login door's to
  // decide, never this page's.
  let carried = (q: string | null, back?: string | null) =>
    h(
      Fragment,
      null,
      held('q', q),
      held('return', back),
      back &&
        ['/connect', '/manage/connect', managePath('agents'), MCP_REPL]
          .includes(
            pathOf(back),
          )
        ? run(
          'if (location.hash) document.currentScript.previousElementSibling.value += location.hash',
        )
        : null,
    )

  // Where `back` is a page on a space, the line naming that address, on a card
  // that names no app (./signin-door.ts `shopAt`) and on a letter's link: somebody
  // who tapped "sign in" there reads where they are going, not a pitch for
  // building apps. Only a host under the apex is named; any other address is the
  // door's to judge, and the card says nothing.
  let onSpace = (back: string | null, env: Host) => {
    let to = back && URL.canParse(back) ? new URL(back) : null
    return to?.hostname.endsWith(`.${apex(env)}`)
      ? `Sign in to continue to ${
        to.hostname + to.pathname.replace(/\/$/, '')
      }.`
      : null
  }

  let welcome = (back: string | null, env: Host) => onSpace(back, env) ?? PITCH

  // A stranger on the way to a copy of a published app (install.ts) reads which
  // app it is, its picture, and what the copy is: the sign-in is all that stands
  // between them and it (T-2623).
  let copying = (copy: Copy) => ({
    title: `Your own copy of ${copy.title}`,
    lead: `${
      copy.free ? 'Free, at' : 'At'
    } your own address, with your own data.`,
    picture: copy.image
      ? h(
        'figure',
        { className: 'Pictured' },
        h('img', {
          className: 'Pictured_Image',
          src: copy.image,
          alt: copy.title,
          width: 1200,
          height: 630,
        }),
      )
      : null,
  })

  // Ask for an address. `who` names the app asking, when one is (an authorize
  // request signed out starts here, and the consent card follows), and `why` is the
  // soft refusal, when there was one: a sign-in link that had already been used
  // lands here, carrying whatever it was going to finish (identity.ts, T-34351).
  //
  // `texts` is whether a code can go by text (./signin-door.ts `textable`): then the
  // one box takes an email address or a US mobile number (T-136826), and what
  // giving a number agrees to sits under it, where it is read before sending.
  // The note stands aside once the box holds an address, so a person typing
  // their email reads nothing about texts; without script it stays.
  //
  // `copy` is the published app `back` installs, when it is one (`copying`).
  //
  // `shop` names the one app the sign-in is for (./signin-door.ts `appNamed`): the
  // one an assistant asks to use (app-mcp.ts), or the one whose address, on
  // yaks.app or its own domain, they are going back to. Its customer reads the
  // shop's name, never a pitch for building apps.
  //
  // `by` names whoever's invite link a stranger opened (referral.ts `linkOf`):
  // the card says who invited them and what their own space starts with, and
  // the code is kept on their browser (arrival.ts), so signing up here, in the
  // home page's box or by a copy of an app credits that person.
  let askEmail: IdentityPages['askEmail'] = (at, env = {}) => {
    let copy = at.copy && copying(at.copy)
    let invite = at.join ??
      (at.by == null ? null : inviteCard(at.by))
    let shop = !at.shop ? null : at.who
      ? {
        title: `Use ${at.shop} from ${at.who}`,
        lead: `Sign in to use ${at.shop}.`,
      }
      : {
        title: `Sign in to ${at.shop}`,
        lead: `${at.shop} signs you in through yaks.app.`,
      }
    return door(
      env,
      {
        title: shop?.title ?? invite?.title ?? copy?.title ??
          'Sign in or sign up',
        preview: at.join
          ? { title: at.join.title, description: at.join.lead }
          : at.preview ??
            (shop ? undefined : destination(
              at.back ?? (at.q ? '/oauth/authorize' : null),
              env,
            )),
        lead: at.why ?? shop?.lead ?? invite?.lead ?? copy?.lead ??
          welcome(at.back ?? null, env),
        status: at.status ?? 200,
        dates: false,
      },
      copy?.picture,
      codeFrame,
      h(
        Form,
        { method: 'post', action: '/login' },
        carried(at.q ?? null, at.back),
        // The same words for everybody, so a replay shows them
        // (@yaks/replay, sheets.ts `REPLAY`).
        h(
          'p',
          { 'data-replay-show': '' },
          at.who
            ? `${at.who} would like to use ${at.shop ?? 'your apps'}. `
            : '',
          `Enter your ${
            at.texts ? 'email or mobile number' : 'email'
          } to get a sign-in code.`,
          // A press of "Make your own copy" makes the copy as they come back
          // (install.ts); otherwise the install form asks for one press.
          at.copy?.pressed
            ? at.copy.free
              ? ' The code is the last step to your copy.'
              : ' Next you pay for your copy, and then it installs.'
            : copy
            ? " Once you're in, your copy is one press away."
            : '',
          // Where a person decides to sign up: what their first space starts
          // with (@yaks/platform/plans `STARTER`). An agent asking to be let
          // in is someone already deciding something else, as is a shop's
          // customer, and an invite's lead has already said it.
          at.who || shop || invite
            ? ''
            : ` Signing up is free, with $${STARTER} of building credit.`,
        ),
        // The box and its button on one line, as the hero's box is.
        h(
          Form.Field,
          null,
          h(
            Form.Label,
            { htmlFor: 'sign-in-address' },
            at.texts ? 'Email or mobile number' : 'Email',
          ),
          h(
            Form.Line,
            { className: 'Door_Line' },
            h(Field, {
              id: 'sign-in-address',
              className: 'Door_Field',
              name: 'address',
              required: true,
              autofocus: true,
              // The passkeys this browser holds for yaks.app are offered in
              // the field's autofill (@yaks/passkey/browser).
              autocomplete: 'username webauthn',
              ...at.texts
                ? {
                  type: 'text',
                  autocapitalize: 'off',
                  spellcheck: 'false',
                  placeholder: 'you@example.com or 269-555-0142',
                  'aria-label': 'Your email or mobile number',
                  'aria-describedby': 'by-text',
                }
                : {
                  type: 'email',
                  placeholder: 'you@example.com',
                  'aria-label': 'Your email',
                },
            }),
            send('Send me a code'),
          ),
          at.texts
            ? h(
              Fragment,
              null,
              h(
                Form.Hint,
                { id: 'by-text' },
                `${CODE_NOTE} Terms: `,
                h('a', { href: url(env, '/terms') }, 'yaks.app/terms'),
                ' Privacy: ',
                h('a', { href: url(env, '/privacy') }, 'yaks.app/privacy'),
              ),
              run(
                "{let n=document.currentScript.previousElementSibling,f=document.getElementById('sign-in-address'),s=()=>n.hidden=f.value.includes('@');f.addEventListener('input',s);s()}",
              ),
            )
            : null,
        ),
      ),
      at.providers?.length
        ? h(
          Fragment,
          null,
          h('p', { className: 'Note' }, 'Or'),
          at.providers.map((p) =>
            h(
              Form,
              {
                key: p.name,
                method: 'post',
                action: beginPath(p.name),
              },
              carried(at.q ?? null, at.back),
              h(
                Button,
                { type: 'submit' },
                h('span', { dangerouslySetInnerHTML: { __html: p.logo } }),
                ` Continue with ${p.title}`,
              ),
            )
          ),
        )
        : null,
      passkeyForm(at.q ?? null, at.back, !at.providers?.length),
      invite && !at.join
        ? h(
          'p',
          { className: 'Note' },
          'Or ',
          h('a', { href: url(env, '/') }, 'start building on the home page'),
          '.',
        )
        : at.shop
        ? h('p', { className: 'Note' }, `${at.shop}, on yaks.app`)
        : home(env),
    )
  }

  // Signing in with a passkey instead of a code (@yaks/identity/passkeys):
  // shown where the browser can use one, saying "Or" itself when no provider's
  // button said it first.
  let passkeyForm = (q: string | null, back?: string | null, or = true) =>
    h(
      Form,
      {
        method: 'post',
        action: PASSKEY,
        hidden: true,
        'data-passkey': 'sign-in',
        'data-passkey-options': PASSKEY_OPTIONS,
      },
      or ? h('p', { className: 'Note' }, 'Or') : null,
      carried(q, back),
      h(Button, { type: 'submit' }, 'Sign in with a passkey'),
      h(Form.Hint, { role: 'alert', 'data-passkey-said': '' }),
    )

  // What a press of "Send me a code" draws at once (@yaks/ux/sending `SENT`):
  // the card asking for the code is a trip to the server and back, longer than
  // a press may wait to show anything.
  let codeFrame = h(
    'template',
    { [SENT]: '/login' },
    h('h1', null, 'Sending your code'),
    h(Loading, { state: 'sign-in code' }, 'Sending your code…'),
  )

  // What an invite link's card says (`askEmail`'s `by`): who invited them, and
  // that the space is theirs, free, with its building credit.
  let inviteCard = (by: string) => ({
    title: `${by || 'A friend'} invited you to yaks.app`,
    lead: 'Build, host and share web apps in a space of your own. ' +
      `It's free, with $${STARTER} of building credit.`,
  })

  // Ask for the code, and nothing else (T-34236). Signing up is two
  // steps and both are the address: give it, then prove it. What a person is
  // called and where their apps live are theirs to set on their own space page,
  // once they are standing on it — a question in front of the door is a step
  // somebody has to get past to see anything at all. `why` is the soft refusal,
  // when there was one. A code that expired while they looked for the letter, or
  // one that never came, is answered by a second door to the same address: the
  // first step again, without typing it again.
  //
  // `letter` is why the code never left and whether we were told, or null
  // (M-16612). The card is answered before its letter goes
  // (T-149702), so it is said at the card's end once known, everything above it
  // shown and pressable meanwhile (pages.ts `later`): nobody waits on it, and no
  // later card has to ask (T-150301).

  let askCode: IdentityPages['askCode'] = (at, env = {}) => {
    let { address } = at
    let q = at.q ?? null, back = at.back ?? null
    let text = texted(address)
    let to = text ? shown(address) : address
    let failed = (left: Failed | null) =>
      left
        ? h(
          'p',
          { role: 'alert' },
          `The ${text ? 'text' : 'letter'} with your code to ${to} ` +
            `never left: ${left.why.replace(/\.?$/, '.')}` +
            (left.told ? ' We have been told.' : ''),
        )
        : null
    return door(
      env,
      {
        title: text ? 'Check your texts' : 'Check your email',
        lead: at.why ??
          `Look for a six-digit code at ${to}. Delivery can take a moment. ` +
            'The code is valid for ten minutes.',
        status: at.status ?? 200,
        later: at.letter?.then(failed),
      },
      h(
        Form,
        { method: 'post', action: '/login/code' },
        carried(q, back),
        h(
          'p',
          { 'data-replay-show': '' },
          q
            ? 'Enter the code to finish connecting your assistant.'
            : back
            ? 'Enter the code to sign in and continue.'
            : 'Enter the code to open your space.',
        ),
        held('address', address),
        h(
          Form.Field,
          null,
          h(Form.Label, { htmlFor: 'sign-in-code' }, 'Your six-digit code'),
          h(
            Form.Line,
            { className: 'Door_Line' },
            h(Field, {
              id: 'sign-in-code',
              className: 'Code Door_Field',
              placeholder: '6 digits from your code',
              name: 'code',
              inputmode: 'numeric',
              // Or a standing link's twenty-digit password (link.ts), which a
              // directory's reviewer types here.
              pattern: '[0-9]{6}|[0-9]{4}([ \\-]?[0-9]{4}){4}',
              maxlength: 24,
              required: true,
              autofocus: true,
              autocomplete: 'one-time-code',
            }),
            send('Sign in'),
          ),
        ),
      ),
      h(
        Form,
        { className: 'Again', method: 'post', action: '/login' },
        carried(q, back),
        held('address', address),
        h(Button, { type: 'submit' }, 'Send a new code'),
      ),
      home(env),
    )
  }

  // Closing a space (T-33166, erase.ts): the page that stands in front of it.
  // It names what goes — every app, every domain, everyone who loses their way
  // in, and the address — because a person about to lose all of it should read
  // the list rather than remember it.
  //
  // Two acts, and the page says which one this is (T-34431). By default the
  // space goes to the trash, and then each line names something that stops
  // rather than something destroyed; `forever` is the letter's other link, and
  // only then does the page speak of no undo. The lines themselves are the
  // caller's (erase.ts `keeping` and `naming`), so the page never has to know
  // which act it is drawing except to title it.
  //
  // Two ways to say yes, and the page shows whichever the visitor arrived with.
  // Off the letter, with its ticket in hand, one button: opening the letter and
  // following the link is the deliberate act, and the ticket is what carries it
  // (it expires, and the act it opens can only happen once). Straight off the
  // web, with no ticket, they type the name back — the guard that makes this
  // hard to do by accident when nothing was mailed at all.
  //
  // The form POSTs to its own address and needs no script, like every other
  // card here. Whoever may not delete this space never sees this page: the door
  // answers them exactly what it answers for a space that does not exist.
  let askDelete: IdentityPages['askDelete'] = (at, env = {}) => {
    let host = spaceHost(env, at.slug)
    return page(
      env,
      {
        title: `Delete ${host}?`,
        lead: at.stop ?? at.why ??
          (at.forever
            ? 'Permanent erasure deletes all space data and cannot be undone.'
            : 'It goes to the trash for 30 days, and you can bring it back ' +
              'until then. After that it is erased for good.'),
        status: at.status ?? 200,
      },
      at.lines.length
        ? h(
          Card,
          {
            title: at.forever
              ? 'What erasing does'
              : 'What stops while the space is in the trash',
          },
          h(
            'ol',
            { className: 'Card_List' },
            at.lines.map((l) => h('li', { key: l, className: 'Card_Item' }, l)),
          ),
        )
        : null,
      at.stop ? null : [
        h(
          Form,
          {
            method: 'post',
            action: `/space/${at.slug}/delete`,
          },
          held('t', at.token),
          at.token ? null : h(
            Form.Field,
            null,
            h(
              Form.Label,
              { for: 'confirm' },
              'Type ',
              h('b', null, at.slug),
              ' to confirm',
            ),
            h(Field, {
              id: 'confirm',
              placeholder: at.slug,
              name: 'confirm',
              autocomplete: 'off',
              spellcheck: 'false',
              autofocus: true,
            }),
          ),
          send(
            at.forever ? `Delete ${host} forever` : `Put ${host} in the trash`,
          ),
        ),
        h(
          'p',
          { className: 'Note' },
          'Changed your mind? Close this page — nothing has happened.',
        ),
      ],
      home(env),
    )
  }

  // Erasing one app from the trash (identity.ts `erasing`): the page the
  // letter's link opens. One button with the ticket, the app's slug typed back
  // without one, and no form at all when it cannot happen (`stop`).
  // An act only a person may confirm (./confirm.ts):
  // what it destroys, where things stand until they press, and the press, with
  // the letter's ticket held or the target's name to type back.
  let askConfirm: IdentityPages['askConfirm'] = (at, env = {}) =>
    page(
      env,
      {
        title: at.title,
        lead: at.stop ?? at.why ??
          `${
              at.change
                ? ''
                : at.reversible
                ? 'It goes to the trash, where you can restore it.'
                : 'Permanent erasure cannot be undone.'
            } ${at.until} Nothing changes until you press ` +
            'the button.',
        status: at.status ?? 200,
      },
      at.lines.length
        ? h(
          Card,
          {
            title: at.change
              ? 'DNS changes'
              : at.reversible
              ? 'What stops until restored'
              : 'What goes, for good',
          },
          h(
            'ol',
            { className: 'Card_List' },
            at.lines.map((l) => h('li', { key: l, className: 'Card_Item' }, l)),
          ),
        )
        : null,
      at.stop ? null : [
        h(
          Form,
          { method: 'post', action: at.action },
          held('t', at.token),
          at.token ? null : h(
            Form.Field,
            null,
            h(
              Form.Label,
              { for: 'confirm' },
              'Type ',
              h('b', null, at.typed),
              ' to confirm',
            ),
            h(Field, {
              id: 'confirm',
              placeholder: at.typed,
              name: 'confirm',
              autocomplete: 'off',
              spellcheck: 'false',
              autofocus: true,
            }),
          ),
          send(at.press),
        ),
        h(
          'p',
          { className: 'Note' },
          'Changed your mind? Close this page — nothing has happened.',
        ),
      ],
      home(env),
    )

  // And after an act a person confirmed: what was done.
  let acted: IdentityPages['acted'] = (said, env = {}) =>
    page(env, { title: "That's done.", lead: said }, home(env))

  // And after: what went, and the one thing worth knowing next — the address
  // belongs to nobody now, theirs to take again or somebody else's to take
  // later. A space that went to the trash has the opposite next thing: the
  // address is still theirs, and so is everything under it.
  let deleted: IdentityPages['deleted'] = (said, forever = true, env = {}) =>
    page(
      env,
      { title: "That's done.", lead: said },
      h(
        'p',
        { className: 'Note' },
        forever
          ? 'The address is free again. Ask your assistant for a new space whenever you want one.'
          : 'Nothing was erased. The address is held for you, and restoring it puts everything back exactly as it was.',
      ),
      home(env),
    )

  // The one press that signs in as the invited address and accepts (invite.ts
  // `taken`). A browser signed in as somebody else is asked which account: the
  // press switches it, or they stay who they are and accept nothing.
  let pressed = (o: Offer, env: Host) =>
    h(
      Form,
      { method: 'post', action: INVITE },
      held('t', o.t ?? ''),
      h(
        'p',
        null,
        o.as
          ? `It was sent to ${o.email}, and you are signed in as ${o.as}. ` +
            `Accepting signs you in as ${o.email} instead.`
          : `It was sent to ${o.email}. Accepting signs you in with that address.`,
      ),
      send(o.as ? `Accept as ${o.email}` : 'Accept'),
      o.as
        ? h('p', null, h('a', { href: url(env, MANAGE) }, `Stay as ${o.as}`))
        : null,
    )

  /** An invite link opened by somebody signed in: one press joins. */
  let joinPage: IdentityPages['joinPage'] = (at, env = {}) =>
    page(
      env,
      { title: at.title, lead: at.lead, headers: at.headers },
      h(
        Form,
        { method: 'post', action: at.action },
        at.as ? h('p', null, `You are signed in as ${at.as}.`) : null,
        send('Join'),
      ),
      home(env),
    )

  // An invitation opened by somebody who is not signed in as the person it is
  // for (invite.ts): who invited them to what, the app drawn as the dashboard
  // draws it, the address it went to, and the press that signs in as that
  // address and accepts.
  let invited: IdentityPages['invited'] = (o, env = {}) => {
    let host = spaceHost(env, o.space.slug)
    let what = o.app ? o.app.title || o.app.slug : `${o.space.title} at ${host}`
    return page(
      env,
      {
        title: 'You have an invitation',
        lead: `${o.by || 'Someone'} invited you to ${
          o.see ? 'see' : 'use'
        } ${what}.`,
        // The address carries the letter's link, which signs its holder in.
        headers: {
          'cache-control': 'private, no-store',
          'referrer-policy': 'no-referrer',
        },
      },
      o.app
        ? h(
          Card,
          { className: 'Identity_Cards' },
          h(
            Rows,
            { as: 'ul' },
            tile(o.app, {
              at: `https://${host}`,
              host,
              icon: o.app.open ? undefined : url(env, '/connector-512.png'),
            }),
          ),
        )
        : null,
      pressed(o, env),
      home(env),
    )
  }

  // The Connect button an app that asks each person to connect their own
  // account is given (connection-doors.ts `own`): which app, which service and how it
  // looks, whether this person's is connected, and the one form that connects
  // it — a key pasted, or a sign-in at the service. The form posts back to this
  // page.
  let askConnect: IdentityPages['askConnect'] = (at, env = {}) => {
    let what = credentialLabel(at.face)
    return page(
      env,
      {
        title: `Connect ${at.face.title}`,
        lead:
          `${at.app} asks each person who uses it to connect their own ${at.face.title} account. Yours is used only when you use the app, and you can disconnect it from your own connections page.`,
      },
      h(
        Card,
        {
          title: at.face.title,
          subtitle: about(at.face),
          mark: logo(at.face, env),
          status: !at.held
            ? null
            : at.refused
            ? status('Yours needs reconnecting', 'negative')
            : status('Yours is connected', 'positive'),
          actions: at.on && !at.keyed
            ? h(
              Card.Form,
              { method: 'post' },
              signingIn(
                at.face,
                at.held ? 'Connect again' : 'Connect',
                undefined,
                true,
                Card.Action,
              ),
            )
            : null,
          empty: at.on && !at.keyed && at.held && !at.refused,
        },
        !at.held || at.refused
          ? h(Reason, {
            of: [reasonFor(at.why, {
              app: at.app,
              service: at.face.title,
              fields: at.keyed ? at.face.fields : undefined,
              each: true,
            })],
            access: at.access,
          })
          : null,
        howTo(at.face, !at.held || at.refused),
        said(at.say, at.no),
        !at.on
          ? h(Card.Sub, null, 'Saving credentials is currently unavailable.')
          : at.keyed
          ? h(
            Form,
            { method: 'post' },
            keyBox(
              'key',
              'Paste your key',
              send(`Save ${what == 'API key' ? 'key' : what}`),
              '',
              at.face.fields,
            ),
          )
          : null,
      ),
      h(
        'p',
        { className: 'Note' },
        h('a', { href: at.back }, `Back to ${at.app}`),
      ),
    )
  }

  // A one-click link, opened (identity.ts LINK). Opening it spends nothing: a
  // messaging app or mail scanner that fetches the address to draw a preview
  // would otherwise sign itself in and leave the person a dead link. The button
  // carries the pass on, and pressing it is what spends the code. Whoever asked
  // for the letter chose where the link goes on to (`back`), so a page on a
  // space is named before the press, as the sign-in card names it (`welcome`).
  // Every card names its account: the address a letter's code was mailed to, or
  // whose a standing link is. `keeps` says the build this browser began signed
  // out goes to that account on the press (@yaks/directory/newcomer `keep`), and `shop` names
  // the app the letter was for, as its card and the letter did.
  let askLink: IdentityPages['askLink'] = (
    t,
    back,
    env = {},
    account,
    { once = false, keeps = false, shop } = {},
  ) =>
    page(
      env,
      {
        title: `Sign in to ${shop ?? 'yaks.app'}`,
        lead: [
          once
            ? `This link signs you in as ${account}, once, for ten minutes.`
            : `This link signs you in as ${account}.`,
          keeps && 'The build in this browser will be kept in that account.',
          onSpace(back, env),
        ].filter(Boolean).join(' '),
        headers: {
          'cache-control': 'private, no-store',
          'referrer-policy': 'no-referrer',
        },
      },
      h(
        Form,
        { method: 'post', action: '/login/link' },
        held('t', t),
        send('Sign in'),
      ),
      shop ? h('p', { className: 'Note' }, `${shop}, on yaks.app`) : home(env),
    )

  // The link a removed sign-in address's letter carries (./address-removal.ts).
  // Opening it writes nothing: the press puts the address back.
  let askRestore: IdentityPages['askRestore'] = (at, env = {}) =>
    page(
      env,
      {
        ...'why' in at
          ? { title: 'The address was not put back', lead: at.why, status: 400 }
          : {
            title: `Put ${at.address} back?`,
            lead: `${at.address} will sign you in to your account again.`,
          },
        headers: {
          'cache-control': 'private, no-store',
          'referrer-policy': 'no-referrer',
        },
      },
      'why' in at ? null : h(
        Form,
        { method: 'post', action: SIGNIN_ADDRESS },
        held('t', at.t),
        send('Put it back'),
      ),
      home(env),
    )

  // A custom domain asking to sign in: consent names its host and its space.
  let askHandoff: IdentityPages['askHandoff'] = (
    host,
    back,
    consent,
    env = {},
  ) =>
    page(
      env,
      {
        title: `Sign in to ${host}`,
        lead: `The sign-in link grants access only to ${host}.`,
        headers: {
          'cache-control': 'private, no-store',
          'referrer-policy': 'no-referrer',
        },
      },
      h(
        Form,
        { method: 'post', action: '/login/handoff' },
        held('return', back),
        held('consent', consent),
        send(`Continue to ${host}`),
      ),
      h('p', { className: 'Note' }, `${host}, on yaks.app`),
    )

  // An app asking, for a browser that is already signed in: one click is the
  // whole consent. `consent` is the form's own token (identity.ts `consenting`).
  // `shop` names the one app it asks to use (app-mcp.ts), where it asks for
  // that alone rather than the person's apps.
  let askAllow: IdentityPages['askAllow'] = (
    email,
    q,
    who,
    consent,
    env = {},
    shop?,
  ) =>
    page(
      env,
      shop
        ? {
          title: `Use ${shop} from ${who}`,
          lead: `${who} would like to use ${shop} as ${email}.`,
        }
        : {
          title: 'Allow access to your apps on yaks.app',
          lead: `${who} would like to use your apps on yaks.app as ${email}.`,
        },
      h(
        Form,
        { method: 'post', action: '/oauth/allow' },
        carried(q),
        held('consent', consent),
        send('Allow'),
      ),
      shop ? h('p', { className: 'Note' }, `${shop}, on yaks.app`) : home(env),
    )

  return {
    askEmail,
    askCode,
    askDelete,
    askConfirm,
    acted,
    deleted,
    joinPage,
    invited,
    askConnect,
    askLink,
    askRestore,
    askHandoff,
    askAllow,
  }
}

export type IdentityPages = {
  askEmail: (at: {
    q?: string | null
    back?: string | null
    who?: string
    why?: string
    status?: number
    texts?: boolean
    preview?: Preview
    copy?: Copy
    providers?: Offered[]
    by?: string
    /** what signing in here joins, for an invite link (invite.ts `joining`) */
    join?: { title: string; lead: string }
    shop?: string
  }, env?: Host) => Response
  askCode: (at: {
    address: string
    q?: string | null
    back?: string | null
    why?: string
    status?: number
    letter?: Promise<Failed | null>
  }, env?: Host) => Response
  askDelete: (at: {
    slug: string
    lines: string[]
    token?: string | null
    // Whether this link erases the space instead of trashing it (erase.ts
    // `Ticket`). Only a ticket the platform signed can say so.
    forever?: boolean
    // Why this cannot happen at all — a space that is still paying, or one
    // already in the trash (erase.ts `refused`, @yaks/directory/closing `closing`). The page
    // then names the reason and offers no form.
    stop?: string
    why?: string
    status?: number
  }, env?: Host) => Response
  askConfirm: (at: {
    action: string
    title: string
    until: string
    typed: string
    press: string
    change?: boolean
    reversible?: boolean
    lines: string[]
    token?: string | null
    stop?: string
    why?: string
    status?: number
  }, env?: Host) => Response
  acted: (said: string, env?: Host) => Response
  deleted: (said: string, forever?: boolean, env?: Host) => Response
  joinPage: (at: {
    title: string
    lead: string
    as: string | null
    action: string
    headers: Record<string, string>
  }, env?: Host) => Response
  invited: (o: Offer, env?: Host) => Response
  askConnect: (at: {
    app: string
    face: Face
    keyed: boolean
    /** whether a key can be kept here at all */
    on: boolean
    /** whether this person's connection holds a credential */
    held: boolean
    /** whether its service refused the credential it holds */
    refused: boolean
    /** the app's own address, to go back to */
    back: string
    /** why the app asks, in its maker's words */
    why?: Why
    /** what connecting asks for, in plain words */
    access?: string[]
    say?: string
    no?: boolean
  }, env?: Host) => Response
  askLink: (
    t: string,
    back: string | null,
    env: Host | undefined,
    account: string,
    options?: {
      once?: boolean
      keeps?: boolean
      shop?: string
    },
  ) => Response
  askRestore: (
    at: { t: string; address: string } | { why: string },
    env?: Host,
  ) => Response
  askHandoff: (
    host: string,
    back: string,
    consent: string,
    env?: Host,
  ) => Response
  askAllow: (
    email: string,
    q: string,
    who: string,
    consent: string,
    env?: Host,
    shop?: string,
  ) => Response
}
export let identityPages: (
  page: Page,
  scenery: Scenery,
) => IdentityPages = pages
