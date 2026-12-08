// The side panel's own part, drawn from what the extension knows: whether the
// person signed in, the space they chose and how the socket to it is, the
// site of the tab the panel follows and whether they allowed it, and what the
// agent waits on them for. Under it the panel frames the host's chat
// (./frame.ts), which this does not draw. It is HTML text of @yaks/ui's
// parts, so a test reads it on a parsed document. Each button names what it
// does in `data-do` (and a site in `data-site`); the panel's glue runs that.

import {
  Button,
  Card,
  Field,
  More,
  Notice,
  Rows,
  State as Standing,
} from '@yaks/ui/parts'
import { heading } from '@yaks/ui/Card'
import { createElement as h, Fragment, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Config } from './connect.ts'
import { spaceHost } from './connect.ts'
import { allowed, type Consent, host, site } from './consent.ts'

/** How the socket to the space is. */
export type Link = 'connecting' | 'connected' | 'offline'

/** A step the agent asks the person to let it do. */
export type Asked = { site: string; doing: string }

/** What the panel shows. */
export type State = {
  signed: boolean
  space?: string
  link?: Link
  consent: Consent
  /** The address of the tab the panel follows: the active one in its
   * window. */
  tab?: string
  /** The site of a tab the agent wants a screenshot of, waiting on the
   * person's click on the extension's button there. */
  lend?: string
  /** A step waiting on the person's Do it: the site it is on, and what it
   * does, in words that may be the page's. */
  confirm?: Asked
  /** The last thing that went wrong, said to the person. */
  error?: string
}

let ENTITY: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

/// esc('<a href="x">') -> '&lt;a href=&quot;x&quot;&gt;'
/** Text as HTML. */
export let esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ENTITY[c])

/** A press that names what it does, and the site it does it to. */
let press = (
  does: string,
  label: string,
  { site, mod }: { site?: string; mod?: string } = {},
) =>
  h(Button, {
    type: 'button',
    mod,
    'data-do': does,
    ...site ? { 'data-site': site } : {},
  }, label)

let LINKS: Record<Link, { tone: string; word: string }> = {
  connecting: { tone: 'active', word: 'Connecting' },
  connected: { tone: 'positive', word: 'Connected' },
  offline: { tone: 'negative', word: 'Offline, trying again' },
}

let welcome = (config: Config) =>
  h(
    Card,
    { className: 'Panel_Welcome' },
    heading(config.name),
    h(
      Card.Sub,
      null,
      config.description ?? `Lets ${config.name} see the page you're on.`,
    ),
    h(
      Card.Actions,
      null,
      press('signin', `Sign in to ${config.name}`, {
        mod: 'go',
      }),
    ),
  )

let choose = (config: Config) =>
  h(
    Card,
    { className: 'Panel_Welcome' },
    heading('Which space?'),
    h(
      Card.Sub,
      null,
      'Your agent runs in one of your spaces. Type its name, or paste its address.',
    ),
    h(
      'form',
      { 'data-do': 'space', className: 'Panel_Space' },
      h(
        'label',
        { className: 'Panel_Name' },
        h(Field, {
          name: 'space',
          placeholder: 'e.g. oak-street',
          autoComplete: 'off',
          'aria-label': 'Your space',
          required: true,
        }),
        h('span', null, `.${new URL(config.origin).host}`),
      ),
      h(Button, { mod: 'go' }, 'Connect'),
    ),
  )

// The space, how the socket to it stands, and folded under them what most
// people seldom change: the sites allowed, the space, signing out.
let space = (config: Config, s: State, at: string) => {
  let { tone, word } = LINKS[s.link ?? 'connecting']
  return h(
    More,
    { className: 'Panel_Space' },
    h(
      More.Summary,
      null,
      h('strong', null, spaceHost(config, at)),
      h(Standing, { mod: tone }, word),
    ),
    h(
      More.Body,
      null,
      s.consent.sites.length
        ? h(
          Rows,
          { 'aria-label': 'Sites it can see' },
          s.consent.sites.map((at) =>
            h(
              Rows.Item,
              { key: at },
              h(Rows.Name, null, host(at)),
              h(
                Rows.Actions,
                null,
                press('revoke', 'Remove', { site: at, mod: 'quiet' }),
              ),
            )
          ),
        )
        : h(Notice, null, 'No site is shared yet.'),
      h(
        'div',
        { className: 'Panel_Account' },
        press('change', 'Change space', { mod: 'quiet' }),
        press('signout', 'Sign out', { mod: 'quiet' }),
      ),
    ),
  )
}

// The site of the tab the panel follows, and whether the agent may see it.
let here = (s: State) => {
  let on = site(s.tab ?? '')
  if (!on) {
    return h(
      'div',
      { className: 'Panel_Site' },
      h(Standing, null, 'This page can’t be shared'),
    )
  }
  let shared = allowed(on)(s.consent)
  return h(
    'div',
    { className: 'Panel_Site' },
    h('strong', { className: 'Panel_Host' }, host(on)),
    h(
      Standing,
      { mod: shared ? 'positive' : undefined },
      shared ? 'Shared' : 'Not shared',
    ),
    shared
      ? press('revoke', 'Stop sharing', { site: on, mod: 'quiet' })
      : press('allow', 'Share this site', { site: on }),
  )
}

let ask = (title: string, body: ReactNode[], actions: ReactNode[]) =>
  h(
    Card,
    { className: 'Panel_Ask', role: 'alert' },
    heading(title),
    ...body,
    actions.length ? h(Card.Actions, null, ...actions) : null,
  )

let asking = (at: string) =>
  ask(`Share ${host(at)}?`, [
    h(
      Card.Sub,
      null,
      'Your agent asked to use this site. It reads or does something on a page only when it asks.',
    ),
  ], [
    press('allow', 'Share', { site: at, mod: 'go' }),
    press('dismiss', 'Not now', { mod: 'quiet' }),
  ])

let lending = (at: string) =>
  ask(`Your agent wants a screenshot of ${host(at)}`, [
    h(
      Card.Sub,
      null,
      "Chrome lets it take one only after you click this extension's button on that tab. Go to the tab and click the button there.",
    ),
  ], [])

let confirming = (c: Asked) =>
  ask(`Do this on ${host(c.site)}?`, [
    h('p', { className: 'Panel_Doing' }, c.doing),
    h(
      Card.Sub,
      null,
      'Your agent waits for you, and does nothing unless you press Do it.',
    ),
  ], [
    press('yes', 'Do it', { mod: 'go' }),
    press('no', "Don't", { mod: 'quiet' }),
  ])

/** The panel's own part for a state, as HTML. */
export let screen = (config: Config, s: State): string =>
  renderToStaticMarkup(h(
    'div',
    { className: 'Panel_Top' },
    s.error ? h(Notice, { mod: 'negative', role: 'alert' }, s.error) : null,
    !s.signed ? welcome(config) : !s.space ? choose(config) : h(
      Fragment,
      null,
      space(config, s, s.space),
      here(s),
      s.confirm ? confirming(s.confirm) : null,
      s.consent.asking ? asking(s.consent.asking) : null,
      s.lend ? lending(s.lend) : null,
    ),
  ))

/// asked({ consent: { sites: [], asking: 'https://a.com' } }) -> true
/// asked({ consent: { sites: [] } }) -> false
/** Whether anything waits on the person, which the badge shows. */
export let asked = (
  s: Pick<State, 'consent' | 'lend' | 'confirm'>,
): boolean => !!(s.consent.asking || s.lend || s.confirm)

/** Whether the panel frames the host's chat: once the person signed in and
 * chose a space, on a host that has one. */
export let chatting = (config: Config, s: Pick<State, 'signed' | 'space'>) =>
  !!(config.panel && s.signed && s.space)
