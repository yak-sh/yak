import { type Dns, dnsPasted } from '@yaks/domains/dns'
/**
 * What a space's Settings, Domains and Trash pages draw and write
 * (@yaks/dashboard/space-pages), behind the page graph's door: each line read
 * for the space's owner, as the directory answers it live and the server draws
 * the page's first paint from, and each write done as them, answered with what
 * it came to. A domain search's offers are the registrar's, read by the door.
 *
 * @module
 */
import { RECOGNITION_TERMS } from '@yaks/face/host'
import type { Bundle } from '@yaks/graph'
import { platformSpace } from '@yaks/platform/names'
import { afresh, type Recall } from '@yaks/api/recall'
import { Refused, Stale } from '@yaks/graph/errors'
import { shown } from '@yaks/phone'
import { paid } from '@yaks/platform/plans'
import { logoPath } from '@yaks/platform/routes'
import {
  accountRows,
  type AppFrontPage,
  type Binned,
  binnedRows,
  domainRows,
  offerRows,
  settingsRow,
  type SettingsWrite,
  spaceDomains,
  spaceLine,
  spaceSettings,
  spaceTrash,
  suggestionRows,
} from '@yaks/dashboard/space-pages'
import type { Held, SpacePage } from '@yaks/dashboard/space-pages-view'
import { sideApps } from '@yaks/dashboard/side-rows'
import { CallError } from '@yaks/tools/errors'
import { shelf } from '@yaks/serving/app-serving'
import { offerDomain } from './app-transfer-tool.ts'
import { caught } from '@yaks/workerd/defects'
import type {
  Directory,
  Host,
  PhoneLine,
} from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { walkTo } from '@yaks/platform/platform-helpers'
import { domainsIncluded } from '@yaks/billing/standing'
import { chooseDomain } from '@yaks/domains/renewing'
import {
  domainOffers,
  domainSuggestions,
  keptSuggestions,
  ownedDomains,
  pointDomain,
} from './domains.ts'
import { accountDomains, zonedOf } from './domain-zone.ts'
import type { DomainsHost } from './domains-host.ts'
import { restoredAddress } from './erase.ts'
import { goesOn } from '@yaks/store/trash-expiry'
import { sentence } from '@yaks/dashboard/page-parts'
import { dollars } from '@yaks/text/money'
import type { Who } from '@yaks/platform/caller'
import { vouched } from '@yaks/platform/caller'
import { admin } from '@yaks/identity/admission'
import { apex, hostname } from '@yaks/domains/attach'
import { pendingRecords, unswitched } from '@yaks/domains/settings'

/** What a host lends a space's pages beside its domains. Its tools run as
 * `person`, the ones their assistant calls. */
export type SpacePagesHost = DomainsHost & {
  /** the rows a line of the person's holds */
  personRows: (
    dir: Directory,
    person: string,
    line: string,
  ) => Promise<Bundle[]>
  tool: (
    dir: Directory,
    person: string,
    name: string,
    args: Record<string, unknown>,
  ) => Promise<unknown>
  untrash: (
    dir: Directory,
    space: Space,
    app: App,
    who: Who,
  ) => Promise<App>
  restoredNumber: (
    dir: Directory,
    line: PhoneLine,
    who: Who,
  ) => Promise<unknown>
  /** takes the space's logo off */
  unlogoed: (
    dir: Directory,
    space: Space,
    headers: Record<string, string>,
  ) => Promise<unknown>
  /** moves the space to another address, or says why not */
  choose: (
    person: string,
    slug: string,
    space: Space,
  ) => Promise<{ error?: string }>
}

// The space `eid` and its owner `person`, when they own it or are the
// platform's admin; none, and its lines are answered with nothing.
let owned = async (dir: Directory, person: string, eid: string) => {
  let seats = await dir.seated(person)
  let seat = seats.find((s) => s.space.eid == eid && s.role == 'owner')
  if (seat) return { space: seat.space, who: { person, role: 'owner' } as Who }
  if (!await admin({ dir, person })) return undefined
  let space = await dir.at(eid)
  return space
    ? {
      space,
      who: { person, role: 'owner', administrative: true } as Who,
    }
    : undefined
}

// Whether face recognition is on for the space: accepted by one of its
// current owners, as the store's gate reads it (directory.ts `recognition`).
let accepted = async (dir: Directory, space: Space) =>
  !!space.faceRecognition &&
  (await dir.owners(space)).includes(space.faceRecognition.by)

/** The rows `line`, a line of a space's pages, asks of `person`. */
export let spaceRows = async (
  env: SpacePagesHost,
  dir: Directory,
  person: string,
  line: string,
  recall: Recall = afresh,
): Promise<Bundle[]> => {
  let asked = spaceLine(line)
  if (!asked) return []
  let mine = await owned(dir, person, asked.space)
  return mine ? pageRows(env, dir, mine, asked.page, recall) : []
}

type Page = SpacePage | 'trash'

// The rows of the space's `page`, for its owner.
let pageRows = async (
  env: SpacePagesHost,
  dir: Directory,
  { space, who }: { space: Space; who: Who },
  page: Page,
  recall: Recall = afresh,
): Promise<Bundle[]> => {
  // As the page's own reads ask them (@yaks/operator/manage-desk), so a page drawn
  // from these rows reads the directory once.
  let apps = await dir.apps(space)
  if (page == 'settings') {
    return [settingsRow(space.eid, {
      slug: space.slug,
      title: space.title,
      home: apps.find((a) => a.home && !a.trashed)?.slug ?? '',
      publicName: !!space.publicName,
      byline: !!space.byline,
      badge: !space.badgeHidden,
      faceRecognition: await accepted(dir, space),
      paying: paid(space.tier),
      included: domainsIncluded(space),
      logo: logoPath(space),
    })]
  }
  let { here, all } = shelf(apps, who)
  if (page == 'domains') {
    return domainRows(
      space.eid,
      await ownedDomains(
        env,
        dir,
        space,
        all,
        await zonedOf(env, dir, space, recall),
        recall,
      ),
    )
  }
  let [lines, hosts] = await Promise.all([
    dir.lines(walkTo(space.slug, space.eid)),
    dir.hosts(walkTo(space.slug, space.eid)),
  ])
  let binned: Binned[] = [
    ...here.filter((a) => a.trashed).map((a) => ({
      item: a.eid,
      kind: 'app' as const,
      name: a.title || a.slug,
      goes: goesOn(a.trashed) ?? undefined,
    })),
    ...hosts.filter((h) => h.trashed)
      .sort((a, b) => a.name.localeCompare(b.name)).map((h) => ({
        item: h.eid,
        kind: 'domain' as const,
        name: h.name,
      })),
    ...lines.filter((l) => l.trashed).map((l) => ({
      item: l.eid,
      kind: 'number' as const,
      name: shown(l.number),
      monthly: dollars(l.monthly),
      goes: goesOn(l.trashed) ?? undefined,
    })),
  ]
  return binnedRows(space.eid, binned)
}

/** What a space's `page` is drawn from for `person`, by line, and the
 * domains searched for, `query`, on Domains. */
export let spaceHeld = async (
  env: SpacePagesHost,
  dir: Directory,
  person: string,
  eid: string,
  page: Page,
  query: string,
): Promise<Held> => {
  let searching = page == 'domains' && query ? query : undefined
  let [settings, apps, rows, offers, kept] = await Promise.all([
    spaceRows(env, dir, person, spaceSettings(eid)),
    env.personRows(dir, person, sideApps(eid)),
    page == 'domains'
      ? spaceRows(env, dir, person, spaceDomains(eid))
      : page == 'trash'
      ? spaceRows(env, dir, person, spaceTrash(eid))
      : undefined,
    searching ? offersFor(env, searching) : undefined,
    page == 'domains'
      ? keptSuggestions()?.get(eid).catch(() => undefined)
      : undefined,
  ])
  return {
    settings,
    apps,
    page: rows,
    offers,
    query: searching,
    ...kept ? { suggested: suggestionRows(eid, kept) } : {},
  }
}

/** The domains suggested for the space `eid`, for its owner `person`, as
 * rows: read fresh from the registrar and kept for the page's next opening;
 * none, and why, when they could not be read. Nothing for anyone else. */
export let suggestedRows = async (
  env: SpacePagesHost,
  dir: Directory,
  person: string,
  eid: string,
): Promise<Bundle[]> => {
  let mine = await owned(dir, person, eid)
  if (!mine) return []
  try {
    let offers = await domainSuggestions(env, dir, mine.space)
    keptSuggestions()?.put(eid, offers)
    return suggestionRows(eid, offers)
  } catch (e) {
    if (!(e instanceof CallError)) {
      caught(e, { request: 'suggest domains', space: mine.space.slug })
    }
    return suggestionRows(
      eid,
      [],
      'Domain suggestions are unavailable right now.',
    )
  }
}

/** The registrar accounts the space `eid` connected and their domains, for its
 * owner `person`, as rows. Nothing for anyone else. */
export let accountDomainRows = async (
  env: SpacePagesHost,
  dir: Directory,
  person: string,
  eid: string,
): Promise<Bundle[]> => {
  let mine = await owned(dir, person, eid)
  return mine ? accountRows(eid, await accountDomains(env, mine.space)) : []
}

/** The domains the registrar offers for `query`, as rows: none, and why,
 * when it could not be asked. */
export let offersFor = async (
  env: SpacePagesHost,
  query: string,
): Promise<Bundle[]> => {
  try {
    return offerRows(query, await domainOffers(env, query))
  } catch (e) {
    if (!(e instanceof CallError)) caught(e, { request: 'search for domains' })
    return offerRows(
      query,
      [],
      'Domain search is unavailable right now. Try again shortly.',
    )
  }
}

// A page form names exactly the same records as the tool.
let dnsArgs = (f: Record<string, string> = {}): Record<string, unknown> => {
  let pasted = f.pasted && !f.add_content ? dnsPasted(f.pasted) ?? {} : {}
  let record = (k: string) => {
    let of = (part: string) => f[`${k}_${part}`]
    let [type, content, priority, ttl] = k == 'add'
      ? [
        f.add_content ? of('type') : pasted.type ?? of('type'),
        of('content') || pasted.content,
        of('priority') || pasted.priority,
        of('ttl') || pasted.ttl,
      ]
      : [of('type'), of('content'), of('priority'), of('ttl')]
    return {
      type,
      name: of('name') || (k == 'add' && pasted.name) || '@',
      content,
      ...priority ? { priority: Number(priority) } : {},
      ...ttl ? { ttl: Number(ttl) } : {},
    }
  }
  let held = () => {
    try {
      return [JSON.parse(f.record)]
    } catch {
      throw new CallError(
        'arguments',
        'List the current records and choose one again.',
      )
    }
  }
  if (f.op == 'undo') return { undo: f.undo }
  if (f.op == 'remove') return { remove: held() }
  if (f.op == 'replace') return { add: [record('add')], remove: held() }
  return f.op == 'add'
    ? {
      add: [record('add')],
      ...f.old_type || f.old_name || f.old_content
        ? { remove: [record('old')] }
        : {},
    }
    : {}
}

// A refusal of what was asked, said as a sentence.
let refused = (e: unknown): never => {
  if (e instanceof Stale) {
    throw new CallError(
      'arguments',
      'The domain settings changed. Reload Settings and try again.',
    )
  }
  if (e instanceof CallError || e instanceof Refused) {
    throw new CallError('arguments', sentence(e.message))
  }
  throw e
}

// A control on a page is the tool the person's assistant would call, called
// as the person, so the page and the assistant change a space one way.
export let pageTool = (env: SpacePagesHost, dir: Directory, person: string) =>
(
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> => env.tool(dir, person, name, args).catch(refused)

// The space's name and branding, what its address
// opens, its logo taken off, and last its address, since moving renames the
// space the homepage is written against.
let settle = async (
  env: SpacePagesHost,
  dir: Directory,
  space: Space,
  who: Who,
  set: SettingsWrite,
) => {
  let call = pageTool(env, dir, who.person!)
  // Its name and branding, in one call.
  let title = set.title?.trim()
  let named = title && title != space.title ? { title } : {}
  let lined = set.byline !== undefined && set.byline != !!space.byline
    ? { byline: set.byline }
    : {}
  let badged = set.badge !== undefined && set.badge != !space.badgeHidden
    ? { badge: set.badge }
    : {}
  let visibility =
    set.publicName !== undefined && set.publicName != !!space.publicName
      ? { public_name: set.publicName }
      : {}
  if (Object.keys({ ...named, ...lined, ...badged, ...visibility }).length) {
    await call('space_set', {
      space: space.slug,
      ...named,
      ...lined,
      ...badged,
      ...visibility,
    })
  }
  if (
    set.faceRecognition != null &&
    (set.faceRecognition ? !await accepted(dir, space) : space.faceRecognition)
  ) {
    if (!who.person) {
      throw new CallError('access', 'Sign in to change face recognition')
    }
    if (set.faceRecognition && who.administrative) {
      throw new CallError(
        'access',
        'Only a space owner can turn on face recognition.',
      )
    }
    await dir.apply({
      entities: [{
        entity: { eid: space.eid },
        face_recognition: set.faceRecognition
          ? {
            by: who.person,
            at: new Date().toISOString(),
            terms: RECOGNITION_TERMS,
          }
          : null,
      }],
    }, vouched(who))
  }
  // Choosing the dashboard takes the word off the current front page.
  let now = set.home === undefined ? undefined : await dir.home(space)
  let app = set.home || now?.slug
  if (set.home !== undefined && set.home != (now?.slug ?? '') && app) {
    await call('app_set', { space: space.slug, app, home: !!set.home })
  }
  if (set.logo === null) await env.unlogoed(dir, space, vouched(who))
  let slug = set.slug?.trim().toLowerCase()
  if (slug && slug != space.slug) {
    let moved = await env.choose(who.person!, slug, space)
    if (moved.error) throw new CallError('arguments', moved.error)
  }
}

// A domain out of the trash, serving or redirecting where it did: attached
// again as the person's assistant would (domain_attach). One whose app is gone
// for good comes back unattached.
let restoredDomain = async (
  env: SpacePagesHost,
  dir: Directory,
  space: Space,
  host: Host,
  who: Who,
  person: string,
) => {
  let [apps, hosts] = await Promise.all([dir.apps(space), dir.hosts(space)])
  let app = apps.find((a) => a.eid == host.serves)
  let first = app?.trashed
    ? app.title || app.slug
    : hosts.find((h) => h.name == host.to && h.trashed)?.name
  if (first) {
    throw new CallError(
      'arguments',
      `Restore ${first} first. ${host.name} is set to open it.`,
    )
  }
  if (!app && host.serves != space.eid) {
    await dir.apply({
      entities: [{
        entity: { eid: host.eid },
        hostname: { serves: null, to: null },
        trashed: null,
      }],
    }, vouched(who))
    return `${host.name} is restored. Choose what it opens in Domains.`
  }
  let out = await pageTool(env, dir, person)('domain_attach', {
    space: space.slug,
    hostname: host.name,
    ...app ? { app: app.slug } : {},
    ...host.to ? { to: host.to } : {},
  }) as { text: string }
  // A space whose plan has no domains is answered in words, restoring nothing.
  if ((await dir.hosts(space)).find((h) => h.eid == host.eid)?.trashed) {
    throw new CallError('not_included', sentence(out.text))
  }
  return `${host.name} is restored. Domains lists it.`
}

/** Do `bundles`, writes of the space `eid`'s pages, as `person` signed in as
 * `who`, answering the rows they moved and each act with what it came to. */
export let spaceApply = async (
  bundles: Bundle[],
  env: SpacePagesHost,
  dir: Directory,
  who: Who,
  person: string,
  eid: string,
): Promise<Bundle[]> => {
  let mine = await owned(dir, person, eid)
  if (!mine) {
    throw new CallError(
      'access',
      'Only a space owner can change the space settings.',
    )
  }
  let as = { ...who, ...mine.who, via: who.via } as Who
  let space = mine.space
  let moved = new Set<Page>()
  let answered: Bundle[] = []
  let done = (b: Bundle, word: string, said: string) =>
    answered.push({
      ...b,
      [word]: { ...b[word] as Record<string, unknown>, said },
    })
  for (let b of bundles) {
    if (b.spaceSettings) {
      await settle(env, dir, space, as, b.spaceSettings as SettingsWrite)
      moved.add('settings')
    } else if (b.appFrontPage) {
      let { app, home } = b.appFrontPage as AppFrontPage
      if (typeof app != 'string' || typeof home != 'boolean') {
        throw new CallError(
          'arguments',
          'Choose an app and a front-page action.',
        )
      }
      await pageTool(env, dir, person)('app_set', {
        space: space.slug,
        app,
        home,
      })
      moved.add('settings')
    } else if (b.restoreBinned) {
      let { item } = b.restoreBinned as { item: string }
      let app = (await dir.apps(space)).find((a) => a.eid == item && a.trashed)
      let host = app
        ? undefined
        : (await dir.hosts(space)).find((h) => h.eid == item && h.trashed)
      let line = app || host
        ? undefined
        : (await dir.lines(space)).find((l) => l.eid == item && l.trashed)
      if (!app && !host && !line) {
        throw new CallError(
          'missing',
          'The requested item is no longer in the trash.',
        )
      }
      let said = 'Restored.'
      if (app) {
        let restored = await env.untrash(dir, space, app, as).catch(refused)
        said = `Restored at /${restored.slug}/.` +
          restoredAddress(app.slug, restored.slug)
      } else if (host) {
        said = await restoredDomain(env, dir, space, host, as, person)
      } else await env.restoredNumber(dir, line!, as)
      moved.add('trash')
      done(b, 'restoreBinned', said)
    } else if (b.pointDomain) {
      let { name, destination = '' } = b.pointDomain as {
        name: string
        destination?: string
      }
      await pointDomain(env, dir, space, as, name, destination).catch(refused)
      moved.add('domains')
      done(b, 'pointDomain', 'Saved.')
    } else if (b.editDomainDns) {
      let { name, input } = b.editDomainDns as {
        name: string
        input: Record<string, string>
      }
      let result = await pageTool(env, dir, person)('domain_dns', {
        space: space.slug,
        hostname: name,
        ...dnsArgs(input),
      }) as { value?: Dns }
      if (!result.value) {
        throw new CallError('unavailable', 'DNS records could not be read.')
      }
      let ids = result.value.changes.flatMap((c) => c.by ? [c.by] : [])
      let writers = ids.length ? Object.fromEntries(await dir.writers(ids)) : {}
      let said = result.value.preview
        ? 'Nothing has changed yet. Review the change below.'
        : input.op && input.op != 'list' && !result.value.manual
        ? 'DNS already holds that. Nothing to change.'
        : ''
      answered.push({
        ...b,
        editDomainDns: {
          space: eid,
          name,
          said,
          dns: { ...result.value, writers },
        },
      })
    } else if (b.emailDomain) {
      let { name, use, on } = b.emailDomain as {
        name: string
        use: string
        on: boolean
      }
      if (!['send', 'receive'].includes(use) || typeof on != 'boolean') {
        throw new CallError('arguments', 'Choose sending or receiving.')
      }
      await pageTool(env, dir, person)('domain_mail', {
        space: space.slug,
        hostname: name,
        [use]: on,
      }).catch(refused)
      let [zoned, orders] = await Promise.all([
        dir.zoned(space),
        dir.domainOrders(space),
      ])
      let ours = [
        ...zoned,
        ...orders.filter((o) => o.registered).map((o) => o.order.name),
      ].some((d) => name == d || name.endsWith(`.${d}`))
      moved.add('domains')
      done(
        b,
        'emailDomain',
        `${use == 'send' ? 'Sending' : 'Receiving'} is ${on ? 'on' : 'off'}. ` +
          (ours
            ? on
              ? 'Its DNS records are added for you.'
              : 'Its DNS records are removed for you.'
            : on
            ? `Add its records where your DNS is managed. They are under Email, on the row for ${name} in Domains.`
            : use == 'send'
            ? 'You can remove its bounce and DMARC records where your DNS is managed.'
            : 'You can remove its MX record where your DNS is managed.'),
      )
    } else if (b.attachDomain) {
      let { name, destination = '' } = b.attachDomain as {
        name: string
        destination?: string
      }
      let host = ''
      try {
        host = hostname(name)
      } catch (e) {
        refused(e)
      }
      let app = destination && destination != 'space'
        ? (await dir.apps(space)).find((a) =>
          a.eid == destination && !a.trashed
        )
        : undefined
      if (destination && destination != 'space' && !app) {
        throw new CallError(
          'missing',
          'The requested app does not belong to the selected space.',
        )
      }
      // The tool the person's assistant attaches with, so the page attaches
      // one way; it answers a space whose plan has no domains in words,
      // attaching nothing.
      let out = await pageTool(env, dir, person)('domain_attach', {
        space: space.slug,
        hostname: host,
        ...app ? { app: app.slug } : {},
      }) as { text: string }
      // One refused can be held already, forwarding or serving nothing.
      let row = (await dir.hosts(space)).find((h) =>
        h.name == host && h.serves && !h.to && !h.trashed
      )
      if (!row) throw new CallError('not_included', sentence(out.text))
      moved.add('domains')
      done(
        b,
        'attachDomain',
        !apex(host)
          ? `${host} is attached. Its DNS records are under Set it up myself, on its row in Your domains.`
          : row.stage == 'active'
          ? `${host} is attached.`
          : `${host} is attached. ${
            (platformSpace(space) ? unswitched : pendingRecords)()
          }`,
      )
    } else if (b.checkDomain) {
      // A tab drawn before the sweep did the checking sends this on a timer
      // (@yaks/dashboard/space-pages): answered with nothing, and no lookup.
      continue
    } else if (b.chooseDomain) {
      let { name } = b.chooseDomain as { name: string }
      await chooseDomain(dir, space, as.role, name, vouched(as)).catch(refused)
      moved.add('domains')
      done(b, 'chooseDomain', 'Included domain saved.')
    } else if (b.offerDomain) {
      let { name, to } = b.offerDomain as { name: string; to: string }
      let said = await offerDomain(
        dir,
        space,
        as,
        name,
        to.trim().toLowerCase(),
      ).catch(refused)
      moved.add('domains')
      done(b, 'offerDomain', said)
    } else continue
    // As the write left it, for the next and for the rows answered.
    space = await dir.at(space.eid) ?? space
  }
  for (let page of moved) {
    answered.push(...await pageRows(env, dir, { space, who: mine.who }, page))
  }
  return answered
}
