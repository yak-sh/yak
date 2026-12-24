import { part, progress } from '@yaks/effects/progress'
import type { Comp } from '@yaks/graph'
import { flag, refuse, text } from '@yaks/tools/arguments'
import { CallError, commandRef, refusalWords } from '@yaks/tools/errors'
import { caught } from '@yaks/workerd/defects'
import { slug } from '@yaks/connector/address-arguments'
import { type Answer } from '@yaks/release/app-tools'
import type { Publishing } from './tools.ts'
import { vouched } from '@yaks/platform/caller'
import { ask, skipping } from './gallery-ask.ts'
import { saying, standing } from './gallery-review.ts'
import { amount, priceTag } from '@yaks/text/money'
import { pricing, refusedPrice } from '@yaks/selling/pricing'
import { pageAt } from '@yaks/platform/routes'
import { owner, type Reach } from '@yaks/platform/tool-reach'
import { sampling } from '@yaks/platform/directory-types'
import { sampleOrder, sampleProgress } from '@yaks/visits/visits'

/** Offer the serving release, or a skill, for any space to install. */
export let publish = async (
  reach: Reach,
  work: Publishing,
  args: Comp,
): Promise<Answer> => {
  if (
    work.site.commerceRestricted &&
    ['price', 'interval', 'free'].some((key) => key in args)
  ) {
    throw refuse(
      'arguments',
      'This connector cannot change the cost of an app copy.',
    )
  }
  if (args.skill != null) return await work.gallery.skills.published(args)
  let skip = await skipping(reach, work, args)
  let { space, app, who } = owner(await reach.app(args, true, !!skip))
  // A name is claimed once. Publishing again with none said keeps the
  // name the offer already has: a republish that quietly renamed
  // `chore-chart` to the app's slug left everyone who had been told to
  // install `chore-chart` finding nothing (C-32905 item 4). Only a first
  // publish falls back to the app's own slug, and only an explicit name
  // moves one.
  let was = app.published?.name ?? null
  let name = args.name == null ? was ?? app.slug : slug(args.name, 'name')
  // A published name means one app on the whole platform, so a second
  // claim on it is refused rather than moved: the person who installed
  // `recipes` last week and the one installing it today get one app.
  let taken = await work.directory.offered(name)
  if (taken && taken.app.eid != app.eid) {
    throw refuse(
      'conflict',
      refusalWords(
        `${name} is published by ${taken.space.slug}/${taken.app.slug} — `,
        'a published name is one app on the whole platform, so offer ',
        'this one under another with ',
        commandRef('app_publish'),
        '.',
      ),
    )
  }
  // What is on offer is what is serving, and an app that never deployed
  // serves nothing an installer could copy.
  let version = app.version ?? 0
  if (!version) {
    throw refuse(
      'conflict',
      refusalWords(
        `${space.slug}/${app.slug} has never been deployed — use `,
        commandRef('app_deploy'),
        ', then publish what is serving',
      ),
    )
  }
  let about = args.about == null
    ? (app.published?.about ?? '')
    : text(args.about, 'about')
  let show = args.gallery == null ? null : flag(args.gallery, 'gallery')
  let sample = args.demo == null || flag(args.demo, 'demo')
  // A price stays until one call changes it, and stands only where the
  // space can take the money: a priced offer nobody can pay for is a page
  // that can only refuse its buyers.
  let had = app.published?.price ?? null
  let price = pricing(args, had)
  if (price && work.site.commerceRestricted) {
    throw refuse(
      'conflict',
      'This connector cannot publish paid copies. Nothing was changed.',
    )
  }
  if (price) {
    let { name, shops } = await work.payments()
    let no = refusedPrice(space, name, work.site)
    if (no) throw no
    let least = shops.minimum('usd')
    if (price.cents < least) {
      throw refuse(
        'arguments',
        `price: ${name} takes no payment under ${amount(least)}`,
      )
    }
  }
  let published = {
    name,
    version,
    at: new Date().toISOString(),
    about,
    price_cents: price?.cents ?? null,
    interval: price?.interval ?? null,
  }
  let prepare = sample && sampling({ access: app.access, published })
  let withdraw = show == false && standing(app) != 'no'
  await work.directory.stamp({
    entities: [{
      entity: { eid: app.eid },
      published,
      ...sampleOrder(prepare ? who : null),
      ...withdraw ? { gallery: null, code_review: null } : {},
    }],
  }, vouched(who))
  // What the answer has to carry is whether the name moved, because that
  // is the half nobody can see: a rename strands every link and every
  // instruction holding the old one.
  let said = was == null
    ? `\nanyone can app_install(name: '${name}') and get their own copy ` +
      'at their own address, with their own data'
    : was == name
    ? `\nstill offered as ${name} — the name it was published under, ` +
      'so everyone already told to install it still finds it'
    : `\nit was offered as ${was}, and that name no longer resolves: ` +
      `anyone holding it finds nothing, so tell them ${name}`
  let moved = had?.cents != price?.cents || had?.interval != price?.interval
  let costs = price
    ? `\na copy costs ${priceTag(price)}` +
      (had && moved ? ', for new buyers' : '') +
      '\neach space pays it before its copy is installed'
    : had
    ? '\nit is free again'
    : ''
  // The gallery: true puts the offer forward, false takes it back, and
  // an existing listing refreshes its demo on republish. Read back first — the
  // letter names the offer as it now stands, and on a first publish the
  // app in hand has no offer on it at all.
  let shown = withdraw ? saying('no', work.site) : ''
  if (show || (show == null && standing(app) != 'no')) {
    let gallery = await part(async () => {
      let current = work.reacquire
        ? await work.reacquire(space, app, !!skip)
        : { space, app: await work.directory.app(space, app.slug) }
      return await ask(
        work,
        current.space,
        current.app!,
        skip,
        app.published?.version,
      )
    }, (e) => {
      if (e instanceof CallError) {
        shown = e.summary
        return
      }
      caught(e, {
        tool: 'app_publish',
        request: 'gallery',
        space: space.slug,
        app: app.slug,
      })
    })
    shown = gallery.ok ? gallery.value : progress({ state: 'failed' }, {
      pending: '',
      failed: (shown || 'We couldn’t confirm the gallery listing.') +
        ` Retry just the gallery with app_set(app: '${space.slug}/${app.slug}', gallery: true).`,
    }).message
  }
  return {
    text: `published ${name} v${version} from ${space.slug}/${app.slug}` +
      (about ? ` — ${about}` : '') + said + costs +
      `\nits page, to open it or make a copy: ${pageAt(name, work.site)}` +
      (prepare
        ? `\n${sampleProgress({}).message} Check app_list for progress.`
        : '') +
      (shown ? `\n${shown}` : ''),
    space,
  }
}
