/**
 * The Profile page (Your account), drawn from the person's rows
 * (./account-rows.ts, ./side-rows.ts): their name, their email, their skin, "Show when
 * I'm online" and the space `/manage` opens first, saved through the page's
 * Save bar; the passkeys they sign in with, each removed on its own, and a
 * button that adds one (./passkeys.ts); the chat platforms they linked their
 * own account on; and the browsers signed in as them, each signed out on its
 * own or all at once. A
 * person with no space (`spaceless`, D-523) is shown their name, the address
 * or number they sign in with, their passkeys and their browsers, and none of
 * what only yaks.app's customers choose. The
 * server draws it for the first paint, and the browser draws it again as the
 * rows move (./profile-browser.ts).
 *
 * @module
 */
import { createElement as h, type ReactNode as Kids } from 'react'
import { Card } from '@yaks/ui/Card'
import { Field } from '@yaks/ui/Field'
import { Form } from '@yaks/ui/Form'
import { Rows } from '@yaks/ui/Rows'
import { Select } from '@yaks/ui/Select'
import { Time } from '@yaks/ui/Time'
import type { Account, ChatLink, OwnPasskey, SignedIn } from './account-rows.ts'
import { showing } from './person-presence-view.ts'
import {
  fieldsOf,
  heading,
  labeled,
  option,
  said,
  saving,
  section,
  send,
} from './page-parts.ts'
import {
  MANAGE,
  managePath,
  PASSKEY_ADD,
  PASSKEY_ADD_OPTIONS,
  PASSKEY_REMOVE,
} from './routes.ts'
import type { Picked } from './side-rows.ts'
import { browserName } from './signed-in.ts'
import { skin, SKINS } from './skins.ts'

export let profileSections = {
  name: section('your-name', 'Your name', 'display name email'),
  skin: section('your-skin', 'Skin', 'appearance theme dark mode'),
  passkeys: section('passkeys', 'Passkeys', 'security sign in fingerprint'),
  browsers: section(
    'signed-in-browsers',
    'Signed-in browsers',
    'sessions devices sign out',
  ),
}
export let openFirst = section(
  'your-first',
  'Open first',
  'default starting space',
)

/** What the Profile page says about itself beside the rows: whose it is, the
 * zone its spaces answer under, and the browser it is open in. */
export type ProfileView = {
  person: string
  apex: string
  session?: string
  /** The person has no space: they came for somebody's app. */
  spaceless?: boolean
  /** The number they sign in with, said where they gave no address. */
  phone?: string
}

/** A browser signed in as the person, by its session's eid. */
export type Browser = SignedIn & { eid: string }

let named = (s: Pick<Picked, 'slug' | 'title'>) => s.title || s.slug

/** A passkey the person signs in with, by the eid it is kept under. */
export type Key = OwnPasskey & { eid: string }

/** The Profile page: `account`, the person's `spaces`, their `browsers`,
 * the chat platforms they `link` their own account on, and their
 * `passkeys`. */
export let profileView = (
  view: ProfileView,
  account: Account,
  spaces: Picked[],
  browsers: Browser[],
  links: ChatLink[],
  passkeys: Key[] = [],
): Kids[] => {
  let mine = spaces.filter((s) => s.owner)
  let chosen = skin(account.skin)
  let first = mine.find((s) => s.own)?.slug ?? ''
  return [
    saving(
      managePath('profile'),
      h(
        Card,
        { title: 'Profile' },
        fieldsOf(
          labeled(
            profileSections.name.id,
            profileSections.name.title,
            h(Field, {
              id: profileSections.name.id,
              name: 'name',
              maxlength: 60,
              autocomplete: 'name',
              required: true,
              placeholder: '',
              value: account.name,
            }),
            'Shown to people in every space you’re in.',
          ),
          account.email ? stated('Email', account.email) : null,
          view.phone ? stated('Phone', view.phone) : null,
          view.spaceless ? null : labeled(
            profileSections.skin.id,
            profileSections.skin.title,
            h(
              Select,
              { id: profileSections.skin.id, name: 'skin' },
              SKINS.map(({ name, label }) =>
                option(name, label, name == chosen)
              ),
            ),
            'How yaks.app looks on the web and in the iOS app.',
          ),
          view.spaceless ? null : showing(account.hidden, 'profile'),
          mine.length > 1
            ? labeled(
              openFirst.id,
              openFirst.title,
              h(
                Select,
                { id: openFirst.id, name: 'first' },
                mine.map((s) => option(s.slug, named(s), s.slug == first)),
              ),
              `The space ${view.apex}${MANAGE} opens.`,
            )
            : null,
        ),
      ),
    ),
    passkeyCard(passkeys),
    ...view.spaceless ? [] : links.map(linkCard),
    h(
      Card,
      heading(profileSections.browsers),
      h(
        Rows,
        null,
        signedIn(browsers, view.session).map((b) =>
          browserRow(b, b.eid == view.session)
        ),
      ),
      signOut('all', 'Sign out everywhere'),
      said(),
    ),
  ]
}

// What a person signs in with, said rather than changed here.
let stated = (label: string, value: string) =>
  h(
    Form.Field,
    null,
    h(Form.Label, { as: 'p' }, label),
    h('p', null, value),
  )

// Signing out `session`, or every browser: written through the page graph
// (./profile-browser.ts), and without a script, posted.
let signOut = (
  session: string,
  label: string,
) =>
  h(
    Form,
    {
      method: 'post',
      action: managePath('profile'),
      'data-sign-out': session,
    },
    h(Form.Hidden, { name: 'session', value: session }),
    send(label),
  )

// A chat platform the person links their own account on, so every space's
// Operator knows it is them there: the accounts they linked, and a button to
// link one, which leaves to sign in there (manage.ts `linkFrom`) and comes
// back.
let linkCard = (l: ChatLink) =>
  h(
    Card,
    { key: l.integration, title: l.platform },
    h(
      'p',
      null,
      l.accounts.length
        ? `Linked as ${
          l.accounts.join(', ')
        }. Your Operator can recognize messages from the linked account.`
        : `Link your ${l.platform} account so your Operator can recognize messages from that account.`,
    ),
    h(
      Form,
      { method: 'get', action: managePath('profile') },
      h(Form.Hidden, { name: 'link', value: l.integration }),
      h(Form.Hidden, { name: 'enable', value: l.integration }),
      send(
        l.accounts.length ? 'Link another account' : `Connect ${l.platform}`,
      ),
    ),
  )

// The passkeys the person signs in with, each removed by a post, and the
// button that adds one, shown where the browser can make one
// (@yaks/passkey/browser `reveal`).
let passkeyCard = (passkeys: Key[]) =>
  h(
    Card,
    heading(profileSections.passkeys),
    h(
      'p',
      null,
      'Sign in with your fingerprint, face or screen lock instead of a code.',
    ),
    h(Rows, null, passkeys.map(passkeyRow)),
    h(
      Form,
      {
        method: 'post',
        action: PASSKEY_ADD,
        hidden: true,
        'data-passkey': 'add',
        'data-passkey-options': PASSKEY_ADD_OPTIONS,
      },
      send('Add a passkey'),
      h(Form.Hint, { role: 'alert', 'data-passkey-said': '' }),
    ),
  )

let passkeyRow = (k: Key) =>
  h(
    Rows.Item,
    { key: k.eid, 'data-key': k.eid },
    h(
      Rows.Main,
      null,
      h(
        Rows.Name,
        { title: k.agent },
        k.agent ? browserName(k.agent) : 'A passkey',
      ),
      h(
        Rows.Meta,
        null,
        k.used ? ['last used ', h(Time, { at: k.used })] : 'not used yet',
      ),
    ),
    h(
      Rows.Actions,
      { as: 'form', mod: 'compact', method: 'post', action: PASSKEY_REMOVE },
      h(Form.Hidden, { name: 'passkey', value: k.eid }),
      send('Remove'),
    ),
  )

// The person's browsers, the one asking first, then the newest sign-in.
let signedIn = (browsers: Browser[], session?: string) =>
  browsers.toSorted((a, b) =>
    Number(b.eid == session) - Number(a.eid == session) ||
    (b.at ?? '').localeCompare(a.at ?? '')
  )

// One browser by what it is and where it runs (./signed-in.ts), then where
// and when it signed in; its raw user-agent is the name's tip.
let browserRow = (b: Browser, here: boolean) =>
  h(
    Rows.Item,
    { key: b.eid, 'data-key': b.eid },
    h(
      Rows.Main,
      null,
      h(Rows.Name, { title: b.agent }, browserName(b.agent)),
      h(
        Rows.Meta,
        null,
        joined([
          b.place,
          b.at ? ['signed in ', h(Time, { at: b.at })] : null,
          here ? 'this browser' : null,
        ]),
      ),
    ),
    h(Rows.Actions, { mod: 'compact' }, signOut(b.eid, 'Sign out')),
  )

let joined = (parts: Kids[]) =>
  parts.filter(Boolean).flatMap((p, i) => i ? [' · ', p] : [p])
