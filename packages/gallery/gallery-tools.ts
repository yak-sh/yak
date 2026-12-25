import type { SkillOffer } from '@yaks/directory/directory'
import { integrationEid } from '@yaks/connections/identity'
import type { Actor, Bundle, Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { flag, integerIn, refuse, text } from '@yaks/tools/arguments'
import { CallError, commandRef, refusalWords } from '@yaks/tools/errors'
import { slug } from '@yaks/connector/address-arguments'
import type { Answer } from '@yaks/release/app-tools'
import { vouched } from '@yaks/platform/caller'
import { listingIn } from '@yaks/connections/integrations'
import { type Directory, NO_UPTAKE } from '@yaks/directory/directory'
import type { App, Space } from '@yaks/platform/directory-types'
import { reputation, reputed } from './gallery-reputation.ts'
import {
  expecting,
  feature,
  judge,
  type Letter,
  ours,
  review,
  saying,
  type Stamp,
  standing,
  type Verdict,
} from './gallery-review.ts'
import type { Host } from '@yaks/platform/host'
import { offerRefusal } from '@yaks/selling/offer'
import { priceTag } from '@yaks/text/money'
import { listable } from './shelf.ts'
import { owner, type Reach } from '@yaks/platform/tool-reach'
import { sampleOrder } from '@yaks/visits/visits'

/** The same acts on a shared skill, which the host keeps with a space's
 * Operator. */
export type Skills = {
  installed: (args: Comp, offer: SkillOffer) => Promise<Answer>
  updated: (args: Comp) => Promise<Answer>
  published: (args: Comp) => Promise<Answer>
  unpublished: (args: Comp) => Promise<Answer>
  decided: (args: Comp, actor: Actor) => Promise<Answer>
  codeReviewed: (args: Comp, actor: Actor) => Promise<Answer>
  /** one offer in full, or null where the caller may not read it */
  reading: (name: string) => Promise<string | null>
  /** the names nearest one nothing is published under */
  closest: (name: string) => Promise<string[]>
  /** a line for each offer saying every one of `words` */
  listing: (words: string[]) => Promise<string[]>
}

/** What a host lends the tools that offer, rate and review what is shared. */
export type Gallery = {
  stamp: Stamp
  /** the platform owner's review letter, with the code review it follows */
  letter: (
    space: Space,
    app: App,
    owner: string,
    code?: Verdict,
  ) => Promise<Letter>
  /** the letter asking an agent to review a stranger's code first */
  codeLetter: (space: Space, app: App, owner: string) => Letter
  /** the picture its card would show, or '' */
  picture: (space: Space, app: App) => Promise<string>
  /** put a listed app's sample in the demo space, where it needs one */
  demonstrate: (space: Space, app: App) => Promise<void>
  skills: Skills
}

/** What the gallery's tools work over. */
export type GalleryWork = {
  person: string
  /** the caller's verified session or credential */
  instrument?: string
  site: Host
  directory: Pick<
    Directory,
    | 'deployAt'
    | 'integrationInstallers'
    | 'integrationUptakes'
    | 'installers'
    | 'offered'
    | 'offers'
    | 'owners'
    | 'personAt'
    | 'platform'
    | 'rate'
    | 'read'
    | 'skillOffered'
    | 'space'
    | 'apps'
    | 'stamp'
    | 'uptake'
    | 'uptakes'
  >
  gallery: Gallery
}

let STARS = { minimum: 1, maximum: 5 }

// Who a gallery decision is recorded as (gallery-review.ts `decision`). The admin's
// credential acts for whoever asked an agent to use it: `by` names that actor,
// the platform's owner by his address when he asked for this exact act, else
// the agent's project, and `via` the session. Unsaid, the caller and its
// credential.
export let decider = async (
  { directory, person, instrument }: {
    directory: Pick<Directory, 'personAt'>
    person: string
    instrument?: string
  },
  args: Comp,
): Promise<Actor> => {
  let by = args.by == null ? person : text(args.by, 'by')
  if (by.includes('@')) {
    let found = await directory.personAt(by.toLowerCase())
    if (!found) throw refuse('missing', `nobody on yaks.app is ${by}`)
    by = found
  }
  let via = args.via == null ? instrument : text(args.via, 'via')
  return { by, ...(via ? { via } : {}) }
}

// What `app_rate` names (T-160643): a published app or skill by its
// published name, or an integration in the directory, with the spaces that
// installed it and its reputation as it reads now.
let ratable = async (directory: GalleryWork['directory'], args: Comp) => {
  if (args.integration != null) {
    let name = text(args.integration, 'integration')
    let i = (await listingIn(directory)).find((i) => i.name == name)
    if (!i) {
      throw refuse('missing', `${name} is not in the integration directory`)
    }
    return {
      name,
      eid: integrationEid(name),
      installers: () => directory.integrationInstallers([i]),
      reputation: async () => ({
        reviewed: null,
        ...(await directory.integrationUptakes([i])).get(name) ?? NO_UPTAKE,
        featured: !!i.featured,
      }),
    }
  }
  let name = slug(args.name, 'name')
  let app = await directory.offered(name)
  let skill = app ? null : await directory.skillOffered({ name })
  let at = app?.app.published
    ? { shared: app.app, eid: app.app.eid, maker: app.space }
    : skill
    ? { shared: skill.skill, eid: skill.skill.eid, maker: skill.space }
    : null
  if (!at) {
    throw refuse(
      'missing',
      refusalWords(
        `nothing is published as ${name} — `,
        commandRef('app_published'),
        ` lists what is on offer`,
      ),
    )
  }
  let { shared: what, eid, maker } = at
  return {
    name,
    eid,
    installers: () => directory.installers([{ of: eid, maker: maker.eid }]),
    reputation: async () =>
      reputation(what, await directory.uptake(eid, maker.eid), maker),
  }
}

let unpublish = async (
  reach: Reach,
  work: GalleryWork,
  args: Comp,
): Promise<Answer> => {
  let { directory, gallery } = work
  if (args.skill != null) return await gallery.skills.unpublished(args)
  let { space, app, who } = owner(await reach.app(args, true))
  if (!app.published) {
    throw refuse('conflict', `${space.slug}/${app.slug} is not published`)
  }
  // Withdraw the listing and its sample with the offer itself. The
  // sample store can be emptied independently after the commit.
  let was = standing(app)
  await directory.stamp({
    entities: [{
      entity: { eid: app.eid },
      published: null,
      ...sampleOrder(null),
      gallery: null,
      code_review: null,
    }],
  }, vouched(who))
  return {
    text: `${app.published.name} is no longer offered — whoever ` +
      'installed it keeps their copy, data and all' +
      (was == 'listed'
        ? ', and it is off the gallery. Putting it back is app_publish ' +
          'again with gallery: true, which asks yaks.app once more'
        : was == 'asked'
        ? ', and the gallery ask is withdrawn'
        : ''),
    space,
  }
}

let offered = async (
  work: GalleryWork,
  args: Comp,
): Promise<Answer> => {
  let { directory, gallery, site } = work
  if (args.name != null) {
    let name = text(args.name, 'name')
    let one = await gallery.skills.reading(name)
    if (!one) {
      let names = await gallery.skills.closest(name)
      let detail = names.length
        ? refusalWords(
          'Closest skills: ',
          ...names.flatMap((
            name,
            i,
          ) => [i ? ', ' : '', commandRef('app_published', { name })]),
          '.',
        )
        : refusalWords(
          'List published offers with ',
          commandRef('app_published'),
          '.',
        )
      throw new CallError(
        'missing',
        'No skill has that published name.',
        refusalWords(`${JSON.stringify(name)}. `, detail),
      )
    }
    // A published skill's instructions are its maker's words (T-1883).
    return { text: one, heard: true }
  }
  // One offer per app: an owner's own re-offered copy stands for the
  // offer it came from (shelf.ts).
  let offers = await listable(
    await directory.offers(),
    (s) => directory.owners(s),
  )
  // What yaks.app says of each, as its page and the gallery say it.
  let uptakes = await directory.uptakes(
    offers.map(({ space, app }) => ({ of: app.eid, maker: space.eid })),
  )
  let line = ({ space, app }: (typeof offers)[number]) =>
    `- ${app.published!.name} v${app.published!.version} — ` +
    `${app.title}${
      app.published!.about ? `: ${app.published!.about}` : ''
    } (from ${space.slug}/${app.slug}, installs as ${app.slug}, ` +
    `published ${app.published!.at.slice(0, 10)}; ${
      app.published!.price && !site.commerceRestricted
        ? `${priceTag(app.published!.price)}; `
        : ''
    }${
      reputed(
        reputation(app, uptakes.get(app.eid) ?? NO_UPTAKE, space),
      ).join('; ')
    })`
  // Every word said, anywhere in the line the reader is about to see:
  // the gallery is a list of a few dozen sentences, so the search is the
  // sentences themselves rather than an index to keep in step with them.
  let words = typeof args.words == 'string'
    ? args.words.toLowerCase().split(/\s+/).filter(Boolean)
    : []
  let found = offers.map((o) => ({ o, said: line(o).toLowerCase() }))
    .filter(({ said }) => words.every((w) => said.includes(w)))
    .map(({ o }) => line(o))
    .concat(await gallery.skills.listing(words))
  return {
    text: found.length
      ? found.join('\n')
      : words.length
      ? `nothing published says ${words.join(' ')} — ` +
        'app_published with no words lists every offer'
      : 'nothing is published yet',
    // Each listing's name, title and about are its maker's words, from
    // any space (T-1883).
    ...found.length ? { heard: true } : {},
  }
}

let decided = async (
  reach: Reach,
  work: GalleryWork,
  args: Comp,
): Promise<Answer> => {
  let { directory, gallery, site } = work
  if (args.skill != null) {
    return await gallery.skills.decided(args, await decider(work, args))
  }
  if (!await reach.admin()) {
    throw refuse('access', 'gallery review is the platform admin’s act')
  }
  let name = text(args.app, 'app')
  let at = (await directory.offers()).find(({ space, app }) =>
    `${space.slug}/${app.slug}` == name
  )
  if (!at) throw refuse('missing', await offerRefusal(directory, name))
  if (!at.app.gallery?.askedAt && !at.app.gallery?.reviewedAt) {
    throw refuse('conflict', `${name} has no gallery submission`)
  }
  let approve = args.decision == 'approve'
  if (!approve && args.decision != 'decline') {
    throw refuse('arguments', 'decision is approve or decline')
  }
  expecting(at.app, args.submission)
  if (approve) await gallery.demonstrate(at.space, at.app)
  await judge(
    gallery.stamp,
    at.app,
    approve,
    await decider(work, args),
    typeof args.reason == 'string' ? args.reason : '',
  )
  return {
    text: `${name}: ${
      approve ? saying('listed', site) : 'declined; the app stays published'
    }`,
  }
}

let featured = async (
  reach: Reach,
  work: GalleryWork,
  args: Comp,
): Promise<Answer> => {
  let { directory, gallery } = work
  if (!await reach.admin()) {
    throw refuse('access', 'featuring is the platform admin’s act')
  }
  let on = flag(args.featured, 'featured')
  let named = (['app', 'skill', 'integration', 'space'] as const)
    .filter((k) => args[k] != null)
  if (named.length != 1) {
    throw refuse(
      'arguments',
      'name one of app, skill, integration or space to feature',
    )
  }
  let what = named[0]
  let name = text(args[what], what)
  let eid = what == 'app'
    ? (await directory.offers()).find(({ space, app }) =>
      `${space.slug}/${app.slug}` == name
    )?.app.eid
    : what == 'skill'
    ? (await directory.skillOffered({ name }))?.skill.eid
    : what == 'integration'
    ? (await listingIn(directory)).some((i) => i.name == name)
      ? integrationEid(name)
      : undefined
    : (await directory.space(name))?.eid
  if (!eid) {
    throw refuse(
      'missing',
      what == 'space'
        ? `no space is called ${name}`
        : what == 'integration'
        ? `${name} is not in the integration directory`
        : what == 'app'
        ? await offerRefusal(directory, name)
        : `${name} is not on offer`,
    )
  }
  await feature(gallery.stamp, eid, on, await decider(work, args))
  return {
    text: `the ${what} ${name} ${
      on ? 'is featured' : 'is no longer featured'
    } on yaks.app`,
  }
}

let rated = async (
  reach: Reach,
  work: GalleryWork,
  args: Comp,
): Promise<Answer> => {
  let { directory } = work
  let { space, who } = await reach.space(args, true)
  let stars = Number(args.stars)
  if (!integerIn(stars, STARS)) {
    throw refuse(
      'arguments',
      `stars is a whole number from ${STARS.minimum} to ${STARS.maximum}`,
    )
  }
  let why = args.why == null ? undefined : text(args.why, 'why')
  if ((args.name == null) == (args.integration == null)) {
    throw refuse('arguments', 'name one of name or integration to rate')
  }
  let rated = await ratable(directory, args)
  await directory.rate(rated.eid, space.eid, stars, why, vouched(who))
  let installed = (await rated.installers()).get(rated.eid)?.has(space.eid)
  return {
    text: `rated ${rated.name} ${stars} of 5 for ${space.slug}` +
      (installed ? '' : `; kept, and counted once ${space.slug} installs it`) +
      `. What yaks.app says of it: ${
        reputed(await rated.reputation()).join('; ')
      }`,
    space,
  }
}

let codeReviewed = async (
  reach: Reach,
  work: GalleryWork,
  args: Comp,
): Promise<Answer> => {
  let { directory, gallery } = work
  if (args.skill != null) {
    return await gallery.skills.codeReviewed(args, await decider(work, args))
  }
  if (!await reach.admin()) {
    throw refuse('access', 'a gallery code review is the platform admin’s')
  }
  let name = text(args.app, 'app')
  let at = (await directory.offers()).find(({ space, app }) =>
    `${space.slug}/${app.slug}` == name
  )
  if (!at) throw refuse('missing', await offerRefusal(directory, name))
  if (standing(at.app) != 'asked') {
    throw refuse('conflict', `${name} is not waiting for gallery review`)
  }
  if (await ours(directory, at.space)) {
    throw refuse(
      'conflict',
      `${name} is one of ours, so its review went to yaks.app's owner ` +
        'with no code review',
    )
  }
  expecting(at.app, args.submission)
  if (
    at.app.gallery?.version === at.app.published?.version &&
    at.app.gallery?.version != null
  ) {
    return {
      text: `${name}: code review already recorded for this release`,
    }
  }
  let verdict = args.verdict
  if (verdict !== 'approve' && verdict !== 'reject') {
    throw refuse('arguments', 'verdict is approve or reject')
  }
  let code: Verdict = {
    verdict,
    findings: text(args.findings, 'findings'),
  }
  let owner = at.space.title || at.space.slug
  let release = await directory.deployAt(at.app, at.app.published!.version)
  await review(
    gallery.stamp,
    at.app,
    code,
    await decider(work, args),
    release?.eid ?? null,
    await gallery.letter(at.space, at.app, owner, code),
  )
  return {
    text: `${name}: code review recorded (${code.verdict}); its review ` +
      "request went to yaks.app's owner",
  }
}

/** The declared operations on what spaces share. */
export let runs = (
  reach: Reach,
  work: GalleryWork,
  answer: (out: Answer) => Bundle[],
): Runs => ({
  app_unpublish: async (call) =>
    answer(await unpublish(reach, work, argsOf(call))),
  app_published: async (call) => answer(await offered(work, argsOf(call))),
  gallery_review: async (call) =>
    answer(await decided(reach, work, argsOf(call))),
  gallery_feature: async (call) =>
    answer(await featured(reach, work, argsOf(call))),
  app_rate: async (call) => answer(await rated(reach, work, argsOf(call))),
  gallery_code_review: async (call) =>
    answer(await codeReviewed(reach, work, argsOf(call))),
})
