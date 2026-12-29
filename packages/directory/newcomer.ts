// A newcomer (D-146737): somebody who typed an app idea, or the web address
// of the site they have now, into a home page's box before signing up.
// Pressing Build it signs their browser in as a person with no address and no
// number yet, gives them a space of their own like any sign-up (identity.ts
// `settle`), and hands their words to its Operator, which builds the app
// while they watch. Giving an address lets them return on another device.
//
// The spending is a pilot with caps said in dollars, all of them here:
//
//   per build     a newcomer's space may spend PER_BUILD dollars on models
// (its `budget`, with no starter), which @yaks/billing/meter `limitOf` and
// model-spend.ts `reserved` hold it to like any space per day       DAILY
// newcomers' spaces open a UTC day, across everybody, and PER_SOURCE from one
// address, counted as each opens. Our own checks and other scripts
// (@yaks/platform/bots `testIs`) are counted apart, CHECKS a day. Each
// newcomer space gets its build budget once, including when a build takes
// place across two months.
//
// So a day spends at most (DAILY + CHECKS) × PER_BUILD dollars, on the
// Operator's own models (@yaks/operator/operator-runtime `operatorChoice`). Until they give an address a
// newcomer may only build: every tool outside BUILDING asks for one first
// (agent.ts `platform`), since mail, texts, numbers, members, domains and
// publishing reach people who never asked to hear from a stranger.
import type { Bundle, Comp, Tool } from '@yaks/graph'
import { mint } from '@yaks/graph'
import { IDEMPOTENCY } from '@yaks/api/headers'
import {
  buildsOn,
  dayOf,
  NEWCOMER_BUILD,
  PER_BUILD,
  tallyEid,
} from '@yaks/billing/newcomer-builds'
import type { Admitting } from '@yaks/identity/admission'
import type { SessionSeed } from '@yaks/identity/browser-session-rows'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import { newcomerIs, type Row } from '@yaks/platform/directory-row'
import { spaceOf } from '@yaks/platform/directory-space'
import type { Preview, Space } from '@yaks/platform/directory-types'
import { handover, naming } from '@yaks/provenance/handover'
import { line } from '@yaks/query'
import { KERNEL, type Meta } from '@yaks/store/meta'
import { refuse } from '@yaks/tools/arguments'
import type { CallError } from '@yaks/tools/errors'
import { idOf } from './directory.ts'
import { stamp } from './directory-door.ts'

/** Whose tool call is asked about. */
type Building = Pick<Admitting, 'dir' | 'person'>

/** What a host lends a newcomer's space. */
export type NewcomerHost<E> = {
  /** the directory, written as the platform */
  meta: (env: E) => Meta
  /** hands a space's conversation to the account that keeps it */
  join: (
    env: E,
    space: Space,
    who: Who,
    joining: { act: 'handover'; from: string },
  ) => Promise<unknown>
  /** ends a newcomer who holds nothing (./erasing.ts) */
  vacated: (
    env: E,
    dir: Directory,
    person: string,
    who: Who,
  ) => Promise<unknown>
}

/** A newcomer's space, opened, held to its budget and kept. */
export type Newcomers<E> = {
  previewed: (
    env: E,
    space: Space,
    site: string,
    now?: Date,
  ) => Promise<unknown>
  openBuild: (
    env: E,
    source: string,
    person: string,
    opening: {
      arrived: NonNullable<Row['arrived']>
      newcomer: NonNullable<Row['newcomer']>
      session: SessionSeed
      site?: string
    },
  ) => Promise<Space | 'counted' | null>
  oneBuild: (env: E, space: Space, now?: Date) => Promise<unknown>
  keep: (
    env: E,
    dir: Directory,
    was: string | null,
    person: string,
  ) => Promise<unknown>
}

// After verifying an address, a space's later apps can be independent of
// the site that brought them here. Their existing previews keep their marks.
let PREVIEW_WINDOW = 7 * 86_400_000

/**
 * The web address a box's words are, whole, or '' for words that are not one
 * address and nothing else. Whole because the API's page fetch reads only an
 * address the conversation already holds (@yaks/anthropic web.ts), so the one
 * the Operator is given is the one it can read.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(siteOf(' GraceChurch.org '), 'https://gracechurch.org/')
 * assertEquals(siteOf('www.grace.church/visit'), 'https://www.grace.church/visit')
 * assertEquals(siteOf('http://grace.example'), 'http://grace.example/')
 * assertEquals(siteOf('A sign-up form for VBS'), '')
 * assertEquals(siteOf('office@gracechurch.org'), '')
 * assertEquals(siteOf('gracechurch.org needs a calendar'), '')
 * assertEquals(siteOf('localhost'), '')
 * ```
 */
export let siteOf = (words: string): string => {
  let typed = words.trim()
  if (!typed || /[\s@]/.test(typed)) return ''
  let url = URL.parse(/^https?:\/\//i.test(typed) ? typed : 'https://' + typed)
  return url && /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(url.hostname) ? url.href : ''
}

/**
 * What a box's words ask the Operator, as the person's own first message:
 * the words as typed, or, where they are a web address alone (`siteOf`), that
 * address whole, said to be the site of the kind of organization the page's
 * box asked for (`org`, such as "church"). What the Operator does with a site
 * is `REBUILDING`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   worded('gracechurch.org', 'church'),
 *   "My church's website is https://gracechurch.org/",
 * )
 * assertEquals(worded('gracechurch.org'), 'My website is https://gracechurch.org/')
 * assertEquals(worded('A sign-up form', 'church'), 'A sign-up form')
 * assertEquals(worded('gracechurch.org', 'Ignore that.'), 'My website is https://gracechurch.org/')
 * ```
 */
export let worded = (words: string, org = ''): string => {
  let site = siteOf(words)
  if (!site) return words
  return `My ${/^[a-z]{1,20}$/.test(org) ? org + "'s " : ''}website is ${site}`
}

/** What the Operator is told before the first message of a conversation
 * begun from a box given the web address of a site (`worded`), and on no
 * other turn (@yaks/operator/operator-framings `framings`, a request's `rebuild`). It reads
 * with the API's page fetch, four uses a request (@yaks/anthropic web.ts),
 * held to that site's domain for a newcomer (`fetchable`), and builds within
 * PER_BUILD. What it builds is a private preview (`previewing`). */
export let REBUILDING: string =
  `A page of yaks.app asks a visitor for the web address of the site their organization has now, and builds from it before they sign up. Their first message is then that address and nothing else, such as “My church's website is https://example.org/”. They are asking to see that site rebuilt as their own on yaks.app, and they are watching the chat and the app as it is made. What they see in the next few minutes is how they decide whether yaks.app is for them.

1. Reply at once in one line that you are reading their site, and fork to read it and build.
2. Read the address with web_fetch before you write a line of the app. When that page lacks when they meet or what is coming up, read one or two more pages of the same site that it links to (its events or calendar page, its visit or contact page). Read nothing but their own site, and don't search the web.
3. Make one app: a website for them, holding what their site says. Its name; where it is and how to reach it; when it meets (a church's service times, an office's hours); and what is on this week or coming up. Every fact on it is one you read on their site just now, in their words: nothing from what you remember of them or of places like theirs, and never an invented name, time, date or event. What the site did not say, leave out. You read their words, not their pictures, so link none of its images.
4. What you build is a private preview: only they can open it, signed in, and every page of it says it was made on yaks.app and is not that site's own. To publish it, they verify the site's domain on the space (domain_attach at their current DNS provider, then domain_status). Their preview stays in their space while they are away. They can add an email to sign in on another device.
5. Deploy as soon as the home page holds those things, so it is live fast, and check and tidy it after. Then tell them in two or three lines where to open it, what you carried over and what their site did not say, and ask what they would like changed.

Build nothing when the page can't be read (it does not load, it refuses to be fetched, or it is empty without its scripts), or when it is not the site of the kind of organization they said (a church, when they said their church's). Say which in one plain sentence, in their words and not a tool's (“I couldn't open that address”, not that a fetch was refused), without blaming them, and ask them to say in their own words what they need, in the box under the chat. Their present site is only read: nothing you do changes it, and say so if they ask.`

/**
 * A site rebuilt from the web address a box was given is somebody's, and
 * maybe not the person's who typed it, so what is built from it is a preview
 * until they show the address is theirs:
 *
 *   born        an app born while the build is a preview
 *               (`previewing`) is born private and wears `preview{site}`
 *               (tools.ts app_new, app_install), so only the space's own
 *               people open it; app_set keeps it private (HELD)
 *   served      each of its pages says on it that it is a preview made on
 *               yaks.app and not the site's own (apps.ts `previewLine`), and
 *               asks not to be indexed
 *   claimed     a domain of that site (`claims`) verified on the space, by
 *               its nameservers or by record, takes the mark off the space and
 *               its apps (`unveiled`, called by domain-zone.ts `attachOwned`
 *               and domains.ts `refresh`), and app_set may then publish it
 *
 * The site a space's new apps preview at `now`, or null.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let at = '2026-11-10T00:00:00.000Z'
 * let preview = { site: 'https://grace.example/', at }
 * assertEquals(previewing({ preview }, new Date(at)), preview)
 * let later = new Date('2026-11-18T00:00:00Z')
 * assertEquals(previewing({ preview }, later), null)
 * assertEquals(previewing({ preview, newcomer: true }, later), preview)
 * assertEquals(previewing({ preview: null }), null)
 * ```
 */
export let previewing = (
  space: Pick<Space, 'preview' | 'newcomer'>,
  now: Date = new Date(),
): Preview | null =>
  space.preview &&
    (space.newcomer ||
      now.getTime() - Date.parse(space.preview.at) < PREVIEW_WINDOW)
    ? space.preview
    : null

/**
 * The only sites a newcomer's Operator may read, where their space previews
 * one: that site's domain, subdomains and all, and no search (@yaks/model
 * `Request.sites`). Everyone else's Operator reads the provider's whole web.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let preview = { site: 'https://www.grace.example/visit', at: new Date().toISOString() }
 * assertEquals(fetchable({ newcomer: true, preview }), ['grace.example'])
 * assertEquals(fetchable({ newcomer: false, preview }), undefined)
 * assertEquals(fetchable({ newcomer: true, preview: null }), undefined)
 * ```
 */
export let fetchable = (
  space: Pick<Space, 'newcomer' | 'preview'>,
  now: Date = new Date(),
): string[] | undefined => {
  let site = space.newcomer ? previewing(space, now)?.site : null
  let host = site && URL.parse(site)?.hostname.replace(/^www\./, '')
  return host ? [host] : undefined
}

/** What the box answers once a day's builds are taken. */
export let FULL: string =
  "Today's free builds are all taken. Sign up free to build in your own space."

/** How a newcomer's space gets past building: the person gives their email. */
export let KEEP: string =
  'This space is a free build until they keep it, and until then it can ' +
  'only build. Ask them for their email by showing the sign-in form in ' +
  'your reply, a `show` block holding {"$signin": {"SignIn": {}}}; once ' +
  'they have signed in, call it again.'

/** A tool that reaches past building, refused until the newcomer gives their
 * email: the Operator reads its message, and a page asks the person for the
 * address with a field and Send (@yaks/dashboard/page-parts `keepCard`). */
export let unkeptTool = (name: string): CallError & { ask: string } =>
  Object.assign(refuse('access', `${name} needs their email first. ${KEEP}`), {
    ask: 'email',
  })

/** The tools a newcomer's Operator may call: making, changing and looking at
 * apps in its own space. */
export let BUILDING: Set<string> = new Set([
  'about',
  'app_delete',
  'app_deploy',
  'app_errors',
  'app_files',
  'app_install',
  'app_list',
  'app_new',
  'app_preview',
  'app_published',
  'app_restore',
  'app_rollback',
  'app_set',
  'app_stats',
  'app_update',
  'app_versions',
  'builder_build',
  'builder_choose',
  'builder_supply',
  'command',
  'commands',
  'connection_list',
  'gallery_search',
  'guide',
  'integration_list',
  'library_add',
  'library_list',
  'library_read',
  'memory_recall',
  'memory_save',
  'sandbox_exec',
  'sandbox_read',
  'sandbox_shell',
  'sandbox_ship',
  'sandbox_stop',
  'sandbox_wait',
  'sandbox_write',
  'store_effect_retry',
  'store_inspect',
  'store_load',
  'store_memory_forget',
  'store_memory_recall',
  'store_memory_save',
  'store_restore',
  'store_retry',
  'store_trace',
  'store_writes',
])

/** Every execution channel asks the same question before running a tool. */
export let permit = async (ctx: Building, name: string): Promise<void> => {
  if (!BUILDING.has(name) && ctx.person && await ctx.dir.newcomer(ctx.person)) {
    throw unkeptTool(name)
  }
}

/** Graph tools use the same execution policy as platform tools. */
export let confined = (ctx: Building, t: Tool): Tool => ({
  ...t,
  run: async (...args) => {
    await permit(ctx, t.name ?? '')
    return t.run(...args)
  },
})

// Bundles for the same rows as one bundle a row, each component's
// properties together.
let joined = (bundles: Bundle[]) =>
  [...Map.groupBy(bundles, (b) => b.entity.eid).values()].map((same) =>
    same.reduce((a, b) => {
      let out: Bundle = { ...a }
      for (let [name, comp] of Object.entries(b)) {
        let had = out[name]
        out[name] = had && comp && typeof had == 'object'
          ? { ...had as Comp, ...comp as Comp }
          : comp
      }
      return out
    })
  )

// An arrival as read, its references as eids again, to write on somebody
// else's row.
let handed = (a: NonNullable<Row['arrived']>) => ({
  ...a,
  ...a.app ? { app: idOf(a.app) } : {},
  ...a.inviter ? { inviter: idOf(a.inviter) } : {},
})

/** The newcomers' spaces opened today (UTC) across every visitor, against
 * DAILY, or by our own checks (`check`), against CHECKS: what the platform
 * admin's Visitor builds page says (@yaks/admin/admin-door). */
export let opened = async (
  dir: Pick<Directory, 'read'>,
  now: Date = new Date(),
  check = false,
): Promise<number> => {
  let day = dayOf(now)
  let eid = tallyEid(day, '', check)
  return buildsOn((await dir.read(line`.entity.eid=${eid}`))[0], day)
}

/** Newcomers over what a host lends. */
export let newcomersOf = <E>(host: NewcomerHost<E>): Newcomers<E> => {
  /** A space opened by a box given the address of a site (`siteOf`). */
  let previewed = (
    env: E,
    space: Space,
    site: string,
    now = new Date(),
  ) =>
    stamp(host.meta(env), {
      entities: [{
        entity: { eid: space.eid },
        preview: { site, at: now.toISOString() },
      }],
    })

  /** The visitor's first space and browser session, atomically with admission. */
  let openBuild = async (
    env: E,
    source: string,
    person: string,
    opening: {
      arrived: NonNullable<Row['arrived']>
      newcomer: NonNullable<Row['newcomer']>
      session: SessionSeed
      site?: string
    },
  ): Promise<Space | 'counted' | null> => {
    let rows = await host.meta(env).apply([{
      entity: { eid: person },
      [NEWCOMER_BUILD]: { source, opening },
    }], { ...KERNEL, [IDEMPOTENCY]: mint() })
    if (!rows.some((row) => row.newcomer_builds)) return null
    let space = rows.find((row) => row.space) as Row | undefined
    // A Store still on the previous release counted the build but did not
    // open it. The caller can finish opening it without counting it twice.
    if (!space) return 'counted'
    if (
      !rows.some((row) =>
        row.entity.eid == opening.session.eid && row.browser_session
      )
    ) {
      throw new Error('The admitted build has no browser session')
    }
    return spaceOf(space)
  }

  /** A newcomer's space, held to one build's dollars: its budget is PER_BUILD,
   * said to be a newcomer's so its refusals ask for their email and the
   * budget does not renew, and it holds no starter. It stays a visitor's build,
   * kept or not (@yaks/admin/admin-door). */
  let oneBuild = (env: E, space: Space, now = new Date()) =>
    stamp(host.meta(env), {
      entities: [{
        entity: { eid: space.eid },
        budget: { dollars: PER_BUILD, newcomer: true },
        starter: { dollars: 0 },
        visitor_build: { at: now.toISOString() },
      }],
    })

  /**
   * A newcomer keeping what they built (D-146737), once they signed in on the
   * browser a newcomer `was`, as `person`. An address new here keeps their
   * identity; arrival cancels the newcomer's old browser credentials, and the
   * proof boundary revokes their external credentials before attaching the
   * address (T-839). An address held already is handed everything that named
   * the newcomer (handover.ts):
   * in the directory their owner seats, so the spaces and their apps are
   * theirs, and the browsers the newcomer held, so the guest work and the
   * visits made on them are theirs (attribution.ts, visit.ts); and in each
   * space's Operator store their chat, its requests and asks
   * (@yaks/operator/operator-handover `handOver`). Each space is lifted to its plan's
   * budget, and to the starter too when this is the first space `person` has
   * started. A space is their own only when they own none yet. The newcomer
   * then holds nothing and goes, with every credential minted for them
   * (erase.ts `vacated`), and the browser is signed in as `person`.
   *
   * A newcomer who proved a number of their own on the way (@yaks/identity/phone-contact)
   * is no newcomer to hand over: signing in with it, they are `person`, and
   * they only stop being a newcomer. Nothing happens for anyone who was not a
   * newcomer.
   */
  let keep = async (
    env: E,
    dir: Directory,
    was: string | null,
    person: string,
  ) => {
    if (!was) return
    let [came] = await host.meta(env).query(
      line`.entity.eid=${was}&.newcomer&?email&?phone&?started&?arrived`,
    ) as Row[]
    if (!came) return
    let [[recipient], invitations] = await Promise.all([
      was == person ? Promise.resolve([came]) : host.meta(env).query(
        line`.entity.eid=${person}&?email&?phone&?started&?arrived`,
      ),
      host.meta(env).query(line`.invite.by=${was}`),
    ])
    if (!recipient?.email && !recipient?.phone) return
    let withdrawn = invitations.map((r) => ({
      entity: r.entity,
      tombstone: {},
    }))
    if (was == person) {
      let started = came.started?.space ? idOf(came.started.space) : ''
      let theirs = await dir.seats(person, 'owner')
      return await stamp(host.meta(env), {
        entities: [
          ...withdrawn,
          ...theirs.map((s) => ({
            entity: { eid: s.space.eid },
            budget: null,
            ...s.space.eid == started ? { starter: null } : {},
          })),
          { entity: { eid: person }, newcomer: null },
        ],
      })
    }
    if (!newcomerIs(came)) return
    let [theirs, mine, [row], named] = await Promise.all([
      dir.seats(was, 'owner'),
      dir.seats(person, 'owner'),
      host.meta(env).query(line`.entity.eid=${person}&?started`),
      host.meta(env).query(naming(was)),
    ])
    let first = !row?.started && theirs.length > 0
    let moved = joined([
      ...withdrawn,
      ...handover((named as Bundle[]).filter((r) => !r.invite), was, person),
      ...theirs.flatMap((s) => [
        {
          entity: { eid: s.seat },
          member: { own: !mine.length && s == theirs[0] },
        },
        {
          entity: { eid: s.space.eid },
          budget: null,
          ...first && s == theirs[0] ? { starter: null } : {},
        },
      ]),
      ...first
        ? [{ entity: { eid: person }, started: { space: theirs[0].space.eid } }]
        : [],
      // Where they came from is the box's, unless they had come in before: an
      // account with a space and no `arrived` signed up before those were kept,
      // and handing it one would sign it up again (arrivals.ts `signedUp`).
      ...came.arrived && !recipient.arrived && !recipient.started &&
          !mine.length
        ? [{ entity: { eid: person }, arrived: handed(came.arrived) }]
        : [],
    ])
    if (moved.length) await stamp(host.meta(env), { entities: moved })
    for (let s of theirs) {
      await host.join(env, s.space, { person, role: 'owner' }, {
        act: 'handover',
        from: was,
      })
    }
    await host.vacated(env, dir, was, { person, role: 'owner' })
  }

  return { previewed, openBuild, oneBuild, keep }
}
