// A space's Operator settings as a page's content, over what its host reads
// (`SettingsHost`).
import type { Who } from '@yaks/platform/caller'
import type { Space } from '@yaks/platform/directory-types'
import type { Directory } from '@yaks/platform/directory-client'
import { walkTo } from '@yaks/directory/directory'
import { type Host, mailFrom } from '@yaks/platform/host'
import { ALERTING, TEXTING } from '@yaks/platform/names'
import { managePath } from '@yaks/platform/routes'
import type { Offer } from '@yaks/chat/places'
import { ACCOUNT, accountOf } from '@yaks/dashboard/account-rows'
import { drawnRows } from '@yaks/dashboard/page-graph'
import { Stack } from '@yaks/ui/parts'
import { caught } from '@yaks/workerd/defects'
import { createElement as h } from 'react'
import type { AlertsEnv } from './operator-alerting.ts'
import { pushKey } from './chat-page.ts'
import { reachOf } from './operator-beyond.ts'
import type { Reads } from '@yaks/persona'
import { BASE } from '@yaks/model/app-models'
import { speechFrom } from '@yaks/speech'
import {
  alertingOf,
  type ReadSettings,
  settingsOf,
  settingsRow,
  textingOf,
} from './operator-settings.ts'
import type { OperatorView } from './operator-settings-view.ts'
import { html } from './talk-page.ts'
import type { PersonRows } from './updates-pages.ts'

/** What the host reads for an Operator's settings. */
export type SettingsHost<E> = {
  directory: (env: E) => Directory
  /** the space as its Operator's persona says */
  settings: (env: E, space: Space, who: Who) => Promise<Space>
  /** those settings, and the choices they can be changed to */
  choices: (env: E, space: Space) => Promise<ReadSettings>
  /** the directory's personas, as a turn reads the platform's base */
  bases: (env: E) => Promise<Reads>
  rows: PersonRows<E>
  /** the number texts come from, the platform's where none is chosen */
  phone: (
    env: E,
    chosen?: Space['sender'],
  ) => Promise<{ number?: string; calling?: boolean } | undefined>
  /** the chat platforms the space may be added to, or is on */
  chats: (env: E, dir: Directory, space: Space) => Promise<Offer[]>
}

// The voices the page offers, read without the space's own persona: which the
// platform's model speaks in is its base persona's to say, in the directory.
// Where that cannot be read, they come with the settings.
let offerOf = async <E>(host: SettingsHost<E>, env: E, space: Space) => {
  try {
    let [base] = await (await host.bases(env)).get([BASE])
    let voice_model = speechFrom(base).model ?? null
    return (await host.choices(env, { ...space, voice_model })).offer
  } catch (e) {
    caught(e, { request: 'operator settings voices' })
  }
}

/** An Operator's settings, as markup. */
export type SettingsBody<E> = (
  env: E,
  seen: Space,
  who: Who,
  dir?: Directory,
  full?: boolean,
  languages?: string[],
) => Promise<string>

// The Operator's settings, which the dashboard draws beside its side like
// every other page (pages.ts `desk`), drawn from the rows the browser draws
// it again from (@yaks/operator/operator-settings-view), which the page
// carries for its first paint (`data-view`). The normal dashboard leaves
// the space's persona to the browser's page graph so a paused Builder
// cannot hold the directory-backed preferences. The full page serves
// the same controls to a browser without scripts.
export let settingsBody = <E extends Host & AlertsEnv>(
  host: SettingsHost<E>,
): SettingsBody<E> =>
async (
  env: E,
  seen: Space,
  who: Who,
  dir = host.directory(env),
  full = true,
  languages: string[] = [],
) => {
  let at = managePath('operator', seen.slug)
  let person = who.person ?? ''
  let [
    { operatorSettingsView },
    settings,
    offer,
    { beyond },
    phone,
    platform,
    alerting,
    texting,
    account,
    chats,
  ] = await Promise.all([
    import('./operator-settings-view.ts'),
    full ? host.settings(env, seen, who) : undefined,
    full ? undefined : offerOf(host, env, seen),
    reachOf(dir, walkTo(seen.slug, seen.eid), person),
    host.phone(env, seen.sender),
    host.phone(env),
    host.rows(env, dir, person, ALERTING),
    host.rows(env, dir, person, TEXTING),
    host.rows(env, dir, person, ACCOUNT),
    // A chat platform that cannot be offered leaves the rest of the page.
    who.role == 'owner'
      ? host.chats(env, dir, seen).catch(
        (e) => {
          caught(e, { request: 'operator settings chat' })
          return []
        },
      )
      : Promise.resolve([]),
  ])
  let space = settings ?? seen
  let rows = [
    ...settings
      ? [settingsRow(space.eid, await host.choices(env, settings))]
      : [],
    ...alerting,
    ...texting,
    ...account,
  ]
  let view: OperatorView = {
    person,
    space: { eid: space.eid, slug: space.slug },
    at,
    languages,
    connections: managePath('connections', seen.slug),
    operator: space.operator,
    offer,
    beyond: beyond.map((r) => ({
      slug: r.space.slug,
      title: r.space.title,
      role: r.role,
    })),
    address: mailFrom(space.slug, null, env),
    from: phone?.number,
    call: platform?.calling ? platform.number : undefined,
    key: pushKey(env),
    chats: chats.map(({ platform, bot, user, kept, servers }) => ({
      platform: {
        name: platform.name,
        title: platform.title,
        place: platform.place,
        followsReplies: platform.followsReplies,
      },
      bot: { name: bot.name, testing: bot.testing },
      ...user ? { user: { name: user.name, testing: user.testing } } : {},
      kept,
      servers: servers.map((s) => ({
        ...s,
        rooms: s.rooms?.map(({ id, eid, name }) => ({ id, eid, name })) ??
          s.rooms,
      })),
    })),
  }
  return html(
    h(
      Stack,
      {
        'data-view': 'operator-settings',
        'data-operator-view': JSON.stringify(view),
      },
      operatorSettingsView(view, {
        settings: settingsOf(rows),
        alerting: alertingOf(rows)!,
        texting: textingOf(rows),
        email: accountOf(rows)?.email || null,
      }),
      h('script', {
        type: 'application/json',
        'data-page-graph': '',
        dangerouslySetInnerHTML: { __html: drawnRows(person, rows) },
      }),
    ),
  )
}
