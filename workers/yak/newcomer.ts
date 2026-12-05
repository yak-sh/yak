// A newcomer (D-146737): somebody who typed an app idea, or the web address
// of the site they have now, into a home page's box before signing up.
// Pressing Build it signs their browser in as a person with no address and no
// number yet, gives them a space of their own like any sign-up (identity.ts
// `settle`), and hands their words to its Operator, which builds the app
// while they watch. Giving an address keeps it.
//
// The spending is a pilot with caps said in dollars, all of them here:
//
//   per build     a newcomer's space may spend PER_BUILD dollars on models
// (its `budget`, with no starter), which @yaks/platform/meter `limitOf` and
// model-spend.ts `reserved` hold it to like any space per day       DAILY
// newcomers' spaces open a UTC day, across everybody, and PER_SOURCE from one
// address, counted as each opens per space     once: a budget is a month's, so
// a space nobody kept goes to the trash KEEPING after it opened (`unkept`),
// before a new month could give it PER_BUILD again
//
// So a day spends at most DAILY × PER_BUILD dollars, on the Operator's own
// models (operator.ts `operatorChoice`). Until they give an address a
// newcomer may only build: every tool outside BUILDING asks for one first
// (agent.ts `platform`), since mail, texts, numbers, members, domains and
// publishing reach people who never asked to hear from a stranger.
import { line } from '@yaks/query'
import { token } from '@yaks/graph'
import type { Bundle, Comp, Tool } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { type Directory, idOf, newcomerIs, stamp } from './directory.ts'
import type { Preview, Row, Space } from './directory.ts'
import type { Namespace } from '@yaks/durable-object/door'
import type { Env as Platform } from './env.ts'
import { handover, naming } from './handover.ts'
import { meta } from './meta.ts'
import { type Ctx, refuse } from './tool.ts'

type Env = { STORE: Namespace }

/** The dollars one newcomer's build may spend. Every Operator turn holds
 * its most before it starts (model-spend.ts `reserved`), about $1.30 for
 * its first and growing slowly with the conversation (@yaks/model
 * `requestBound`), and a turn that does not fit what is left is refused, so
 * a build spends up to this, less one such hold. */
export let PER_BUILD = 5
/** Newcomers' spaces opened a day (UTC), across everybody. */
export let DAILY = 10
/** The same, from one address. */
export let PER_SOURCE = 2

/** How long a newcomer's space waits to be kept. Past it the daily sweep
 * (erase.ts `collected`) puts the space in the trash, where it can be
 * restored for thirty days more and its Operator answers nothing. */
export let KEEPING = 7 * 86_400_000

/** Where the home page's box posts. */
export let START = '/start'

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
 * other turn (operator-channels.ts `BY`, a request's `rebuild`). It reads
 * with the API's page fetch, four uses a request (@yaks/anthropic web.ts),
 * held to that site's domain for a newcomer (`fetchable`), and builds within
 * PER_BUILD. What it builds is a private preview (`previewing`). */
export let REBUILDING =
  `A page of yaks.app asks a visitor for the web address of the site their organization has now, and builds from it before they sign up. Their first message is then that address and nothing else, such as “My church's website is https://example.org/”. They are asking to see that site rebuilt as their own on yaks.app, and they are watching the chat and the app as it is made. What they see in the next few minutes is how they decide whether yaks.app is for them.

1. Reply at once in one line that you are reading their site, and fork to read it and build.
2. Read the address with web_fetch before you write a line of the app. When that page lacks when they meet or what is coming up, read one or two more pages of the same site that it links to (its events or calendar page, its visit or contact page). Read nothing but their own site, and don't search the web.
3. Make one app: a website for them, holding what their site says. Its name; where it is and how to reach it; when it meets (a church's service times, an office's hours); and what is on this week or coming up. Every fact on it is one you read on their site just now, in their words: nothing from what you remember of them or of places like theirs, and never an invented name, time, date or event. What the site did not say, leave out. You read their words, not their pictures, so link none of its images.
4. What you build is a private preview: only they can open it, signed in, and every page of it says it was made on yaks.app and is not that site's own. It is never public until they show the site is theirs: once they have given their email, they attach their site's domain to this space (domain_attach, then domain_status until it is verified), and then it can be published at that domain. A space nobody keeps goes after seven days.
5. Deploy as soon as the home page holds those things, so it is live fast, and check and tidy it after. Then tell them in two or three lines where to open it, what you carried over and what their site did not say, and ask what they would like changed.

Build nothing when the page can't be read (it does not load, it refuses to be fetched, or it is empty without its scripts), or when it is not the site of the kind of organization they said (a church, when they said their church's). Say which in one plain sentence, in their words and not a tool's (“I couldn't open that address”, not that a fetch was refused), without blaming them, and ask them to say in their own words what they need, in the box under the chat. Their present site is only read: nothing you do changes it, and say so if they ask.`

/**
 * A site rebuilt from the web address a box was given is somebody's, and
 * maybe not the person's who typed it, so what is built from it is a preview
 * until they show the address is theirs:
 *
 *   born        an app born in the space within KEEPING of the address
 *               (`previewing`) is born private and wears `preview{site}`
 *               (tools.ts app_new, app_install), so only the space's own
 *               people open it; app_set keeps it private (HELD)
 *   served      each of its pages says on it that it is a preview made on
 *               yaks.app and not the site's own (apps.ts `previewLine`), and
 *               asks not to be indexed
 *   claimed     a domain of that site (`claims`) verified on the space by
 *               domain_attach and domain_status takes the mark off the space
 *               and its apps (`unveiled`, called by domains.ts `refresh`),
 *               and app_set may then publish it
 *   gone        a newcomer's space nobody kept goes to the trash KEEPING
 *               after it opened (`unkept`), previews and all
 *
 * The site a space's new apps preview at `now`, or null.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let at = '2026-11-10T00:00:00.000Z'
 * let preview = { site: 'https://grace.example/', at }
 * assertEquals(previewing({ preview }, new Date(at)), preview)
 * assertEquals(previewing({ preview }, new Date('2026-11-18T00:00:00Z')), null)
 * assertEquals(previewing({ preview: null }), null)
 * ```
 */
export let previewing = (
  space: Pick<Space, 'preview'>,
  now = new Date(),
): Preview | null =>
  space.preview &&
    now.getTime() - Date.parse(space.preview.at) < KEEPING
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
  now = new Date(),
): string[] | undefined => {
  let site = space.newcomer ? previewing(space, now)?.site : null
  let host = site && URL.parse(site)?.hostname.replace(/^www\./, '')
  return host ? [host] : undefined
}

/** A space opened by a box given the address of a site (`siteOf`). */
export let previewed = (
  env: Env,
  space: Space,
  site: string,
  now = new Date(),
) =>
  stamp(env, {
    entities: [{
      entity: { eid: space.eid },
      preview: { site, at: now.toISOString() },
    }],
  })

/**
 * Whether verifying `host` on a space shows the person holds `site`: it is
 * the site's own host, or a name under it, `www.` aside. Verifying needs a
 * DNS record at that name (domains.ts `ownership`), which only whoever holds
 * the site's domain can add.
 *
 * ```ts
 * import { assert } from '@std/assert'
 * let site = 'https://www.grace.example/visit'
 * assert(claims(site, 'grace.example'))
 * assert(claims(site, 'www.grace.example'))
 * assert(claims(site, 'new.grace.example'))
 * assert(!claims(site, 'grace.example.com'))
 * assert(!claims(site, 'notgrace.example'))
 * assert(!claims('https://grace.example/', 'example'))
 * ```
 */
export let claims = (site: string, host: string) => {
  let own = (URL.parse(site)?.hostname ?? '').replace(/^www\./, '')
  return !!own && (host == own || host.endsWith('.' + own))
}

/** What app_set answers asked to open a preview to more than its space. */
export let HELD = (site: string) =>
  `This app is a preview of ${site}, rebuilt from its address, and stays ` +
  'private until they show that site is theirs: attach its domain to this ' +
  'space (domain_attach, then domain_status until it is verified), which ' +
  'lifts the preview. Until then only the people of this space open it.'

/**
 * What verifying `row`'s hostname lifts: the space it serves (or whose app
 * it serves) and that space's apps, where they are previews of a site the
 * hostname `claims`. The marks go in the write that stamps it verified.
 */
export let unveiled = async (
  env: Env,
  row: { name: string; serves: string | null },
): Promise<Bundle[]> => {
  if (!row.serves) return []
  let store = meta(env)
  let [served] = await store.query(line`.entity.eid=${row.serves}&?space&?app`)
  let space = served?.app
    ? idOf((served.app as Comp).space as string)
    : served?.space
    ? row.serves
    : null
  if (!space) return []
  let rows = await store.query(
    line`(.entity.eid=${space}&.preview)|(.app.space=${space}&.preview)`,
  )
  return rows
    .filter((r) => claims(String((r.preview as Comp).site ?? ''), row.name))
    .map((r) => ({ entity: { eid: r.entity.eid }, preview: null }))
}

/** What the box answers once a day's builds are taken. */
export let FULL =
  "Today's free builds are all taken. Sign up free to build in your own space."

/** How a newcomer's space gets past building: the person gives their email. */
export let KEEP =
  'This space is a free build until they keep it, and until then it can ' +
  'only build. Ask them to type their email into the card above this ' +
  'chat; once they have, call it again.'

/** A tool that reaches past building, refused until the newcomer gives their
 * email: the Operator reads its message, and a page asks the person for the
 * address with a field and Send (@yaks/platform/page-parts `keepCard`). */
export let unkeptTool = (name: string) =>
  Object.assign(refuse('access', `${name} needs their email first. ${KEEP}`), {
    ask: 'email',
  })

/** The tools a newcomer's Operator may call: making, changing and looking at
 * apps in its own space. */
export let BUILDING = new Set([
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
export let permit = async (ctx: Ctx, name: string) => {
  if (!BUILDING.has(name) && ctx.person && await ctx.dir.newcomer(ctx.person)) {
    throw unkeptTool(name)
  }
}

/** Graph tools use the same execution policy as platform tools. */
export let confined = (ctx: Ctx, t: Tool): Tool => ({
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

let dayOf = (now: Date) => now.toISOString().slice(0, 10)
let tallyEid = (day: string, source = '') =>
  derivedEid('newcomer-builds|' + day + (source ? '|' + source : ''))
// The builds a tally's row counts on `day`: none once its day has passed.
let buildsOn = (row: Bundle | undefined, day: string) => {
  let had = row?.newcomer_builds as Comp | undefined
  return had?.day == day ? Number(had.builds ?? 0) : 0
}

/** The newcomers' spaces opened today (UTC) across everybody, against
 * DAILY: what the platform admin's Visitor builds page says (admin.ts). */
export let opened = async (dir: Pick<Directory, 'read'>, now = new Date()) => {
  let day = dayOf(now)
  return buildsOn((await dir.read(line`.entity.eid=${tallyEid(day)}`))[0], day)
}

/**
 * Count one more newcomer's space today, from `source` (signin.ts `visitor`,
 * the address as a keyed hash): false when the day's or the address's builds
 * are taken. Both counts are one write, guarded on what was read, so two at
 * once never count as one.
 */
export let counted = async (env: Env, source: string, now = new Date()) => {
  let day = dayOf(now)
  let store = meta(env)
  while (true) {
    let rows = await Promise.all(
      [tallyEid(day), ...source ? [tallyEid(day, source)] : []].map(
        async (eid) => ({
          eid,
          row: (await store.query(line`.entity.eid=${eid}`))[0],
        }),
      ),
    )
    let builds = rows.map(({ row }) => buildsOn(row, day))
    if (builds[0] >= DAILY || (builds[1] ?? 0) >= PER_SOURCE) return false
    try {
      await stamp(env, {
        entities: rows.map(({ eid, row }, i) => ({
          entity: { eid },
          $was: {
            newcomer_builds: {
              day: token((row?.newcomer_builds as Comp)?.day ?? null),
              builds: token((row?.newcomer_builds as Comp)?.builds ?? null),
            },
          },
          newcomer_builds: { day, builds: builds[i] + 1 },
        })),
      })
      return true
    } catch (e) {
      if (!(e instanceof Stale)) throw e
    }
  }
}

/** A newcomer's space, held to one build's dollars: its budget is PER_BUILD,
 * said to be a newcomer's so its refusals ask for their email (meter.ts
 * `unkept`), and it holds no starter. It is a visitor's build from now on,
 * kept or not (admin.ts). */
export let oneBuild = (env: Env, space: Space, now = new Date()) =>
  stamp(env, {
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
 * (operator-channels.ts `handOver`). Each space is lifted to its plan's
 * budget, and to the starter too when this is the first space `person` has
 * started. A space is their own only when they own none yet. The newcomer
 * then holds nothing and goes, with every credential minted for them
 * (erase.ts `vacated`), and the browser is signed in as `person`.
 *
 * A newcomer who proved a number of their own on the way (phone-contact.ts)
 * is no newcomer to hand over: signing in with it, they are `person`, and
 * they only stop being a newcomer. Nothing happens for anyone who was not a
 * newcomer.
 */
export let keep = async (
  env: Platform,
  dir: Directory,
  was: string | null,
  person: string,
) => {
  if (!was) return
  let [came] = await meta(env).query(
    line`.entity.eid=${was}&.newcomer&?email&?phone&?started&?arrived`,
  ) as Row[]
  if (!came) return
  let [[recipient], invitations] = await Promise.all([
    was == person ? Promise.resolve([came]) : meta(env).query(
      line`.entity.eid=${person}&?email&?phone&?started&?arrived`,
    ),
    meta(env).query(line`.invite.by=${was}`),
  ])
  if (!recipient?.email && !recipient?.phone) return
  let withdrawn = invitations.map((r) => ({ entity: r.entity, tombstone: {} }))
  if (was == person) {
    let started = came.started?.space ? idOf(came.started.space) : ''
    let theirs = await dir.seats(person, 'owner')
    return await stamp(env, {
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
    meta(env).query(line`.entity.eid=${person}&?started`),
    meta(env).query(naming(was)),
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
    // Where they came from is the box's, unless they had come in before.
    ...came.arrived && !recipient.arrived
      ? [{ entity: { eid: person }, arrived: handed(came.arrived) }]
      : [],
  ])
  if (moved.length) await stamp(env, { entities: moved })
  let { operatorDoor } = await import('./build-door.ts')
  for (let s of theirs) {
    await operatorDoor(env, s.space, { person, role: 'owner' }, 'handover', {
      from: was,
    })
  }
  let { vacated } = await import('./erase.ts')
  await vacated(env, dir, was, { person, role: 'owner' })
}

/**
 * The newcomers who came in more than KEEPING ago and still own a space out
 * of the trash, each with those spaces. Keeping moves a newcomer's owner
 * seats to whoever signed in (`keep`) and the newcomer goes, as they go when
 * their space is erased (erase.ts `vacated`), so a newcomer still here is
 * one nobody kept. One whose spaces are all in the trash is owed nothing.
 */
export let unkept = async (env: Env, dir: Directory, now = new Date()) => {
  let since = now.getTime() - KEEPING
  let people = (await meta(env).query('.newcomer ?email ?phone') as Row[])
    .filter((r) => newcomerIs(r) && Date.parse(r.newcomer!.at ?? '') <= since)
    .map((r) => r.entity.eid)
  let held = await dir.standing(people)
  return people.flatMap((person) => {
    let spaces = held.get(person)
    return spaces ? [{ person, spaces }] : []
  })
}
