// A space's own numbers: finding one on offer, buying it on the platform's
// account, putting it on the space or one of its apps, giving it back, and
// the toll-free verification carriers ask before it texts. Every call goes
// through the numbers of a phone the host lends (./numbers.ts
// `Numbers`): the one whose `sells` names the kind of number, local or
// toll-free, so nothing here names a provider. A space pays the provider's
// price and our markup (./resale.ts `numberPrice`), and each
// minute a number's calls take as its provider charged them, with our share
// (number-upkeep.ts).
//
// A number bought is a `phone_line{number, via, space, upfront, monthly, at,
// verification, sms, voice, campaign}` row (@yaks/directory/directory-vocab), which
// says what the number is approved for (./resale.ts `uses`): calls, texts to people who
// know it, and texts to many once its toll-free verification or 10DLC
// campaign stands. Where it texts from is the space or app row wearing it as
// `phone{number}`, the field every text path already reads, with the
// space's `sender{via}` beside it. A provider that sends each number's texts
// to a URL of its own, as voip.ms does, is given `/<via>/<ticket>` here, the
// ticket the kernel's seal on the number (number-door.ts).
//
// Each later month a number is held is charged by a wake on its row, on the
// day of the month it was bought (@yaks/billing/meter-graph `lines`), and a
// space that is erased releases every number it holds.
import type { Bundle, Comp } from '@yaks/graph'
import { token } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { Unsent } from '@yaks/host/senders'
import { ModelError } from '@yaks/model'
import { dollars, perUnit } from '@yaks/text/money'
import { refuse, text } from '@yaks/tools/arguments'
import { CallError, commandRef, refusalWords } from '@yaks/tools/errors'
import { saying } from '@yaks/tools/value'
import { next } from '@yaks/wake'
import { caught } from '@yaks/workerd/defects'

import { shown } from './mod.ts'
import {
  answerer,
  type Calls,
  type Near,
  type Numbers,
  type Offer,
  type PhoneLine,
  type TollFree,
} from './numbers.ts'
import type { Phone } from './plugin.ts'
import type { Own } from './provider.ts'
import { numberPrice, uses } from './resale.ts'

/** What these tools read of a space; a host's own carries more. */
export type Spaced = {
  eid: string
  slug: string
  sender?: { number?: string }
}

/** What these tools read of an app; a host's own carries more. */
export type Apped = { eid: string; slug: string; phone?: string | null }

/** A host's own rows and its caller, as these tools hand them back to it. */
export type Rows = {
  space: Spaced
  app: Apped
  line: PhoneLine
  who: unknown
}

/** What buying a number and giving it back take from a host. */
export type Carrying<R extends Rows = Rows> = {
  directory: {
    lines: (space: Pick<Spaced, 'eid'>) => Promise<R['line'][]>
    apps: (space: Pick<Spaced, 'eid'>) => Promise<R['app'][]>
    /** the space that texts from this number */
    textSpace: (number: string) => Promise<{ eid: string } | null>
    /** the app that texts from this number */
    lined: (number: string) => Promise<{ app: { eid: string } } | null>
  }
  clock?: { now: () => number }
  stamp: (body: { entities: Bundle[] }) => Promise<unknown>
  /** the phone lent under this name, where one is */
  phone: (via: string) => Promise<Phone | undefined>
  /** charge what an order held of the budget */
  settled: (order: string, dollars: number) => Promise<unknown>
  /** what a host keeps of a number erased at `now` */
  erased: (line: PhoneLine, now: number) => Bundle
  /** Commit a carrier-confirmed return, optionally recording its backup exclusion. */
  returnLine?: (line: PhoneLine, entities: Bundle[]) => Promise<unknown>
}

/** What a host lends the number tools, as one person. */
export type Numbering<R extends Rows = Rows> = Carrying<R> & {
  person: string
  phones: () => Promise<Record<string, Phone>>
  /** hold an order's cost on the space's budget, refused past it */
  reserved: (
    space: R['space'],
    dollars: number,
    order: string,
  ) => Promise<{ release: () => Promise<boolean> }>
  /** the owner's seat a new number's softphone sign-in goes to, or empty */
  seat: (space: R['space']) => Promise<string>
  /** give a line's softphone sign-in to an owner's seat */
  claimVoice: (line: string, seat: string) => Promise<unknown>
  /** the page that shows an owner a line's softphone sign-in */
  settings: (space: R['space']) => string
  /** whether this space may put a number in the shared pool */
  pools: (space: R['space']) => boolean
  /** where a provider sends a number's texts */
  callback: (via: string, own: Own, number: string) => Promise<string>
  /** where the person is, as far as is known */
  near: () => Promise<Near | undefined>
  /** the refusal of an app the space does not have */
  missing: (
    space: R['space'],
    slug: string,
    apps: R['app'][],
  ) => Promise<CallError>
  trash: (line: R['line'], who: R['who']) => Promise<string>
  /** write to the person to confirm giving back a number in the trash */
  confirming: (space: R['space'], line: R['line']) => Promise<string>
  /** how giving a number back stands */
  releasing: (line: string) => Promise<{ calls: string; returning: boolean }>
}

/** What a host lends these tools, as their `reach` option. */
export type Numbered<R extends Rows = Rows> = { numbers: Numbering<R> }

/** The space a call names, and who is asking; `write` asks for its owner's
 * or writer's seat. */
export type Spaces<R extends Rows = Rows> = {
  space: (
    args: Comp,
    write?: boolean,
  ) => Promise<{ space: R['space']; who: R['who'] }>
}

type Said = { text: string }

/** What a person's call is answered when the phone company is slow: an
 * `Unsent`, which the tool answers as `unavailable` in these words. */
export let slowPhone = (cause?: unknown): Unsent =>
  new Unsent(
    'The phone company is slow to answer. Try again in a minute.',
    undefined,
    undefined,
    { cause },
  )

// A provider's search, which says plainly when the provider is slow rather
// than report a fault: @yaks/outside counts each failure.
let searched = async (find: () => Promise<Offer[]>) => {
  try {
    return await find()
  } catch (error) {
    throw error instanceof Unsent ? slowPhone(error) : error
  }
}

/** Who files a space's toll-free verification for it: the platform, as the
 * reseller carriers ask about. */
export let RESELLER = 'yaks.app'

let free = (number: string) => /^\+18(00|33|44|55|66|77|88)\d{7}$/.test(number)

// An offer at our price.
let priceOf = (o: Offer): Offer => ({ ...o, ...numberPrice(o) })

type Kind = 'local' | 'toll_free'

/** A number's month, as the wake its row wears recurs: at the minute it was
 * bought, on that day of each month, or the 28th where a month has no such
 * day. */
export let monthly = (at: Date): string =>
  `${at.getUTCMinutes()} ${at.getUTCHours()} ${
    Math.min(at.getUTCDate(), 28)
  } * *`

// The phone that sells this kind of number: its numbers and its name.
let sellerOf = async (host: Pick<Numbering, 'phones'>, kind: Kind) => {
  for (let [via, phone] of Object.entries(await host.phones())) {
    if (!phone.transport().sells?.includes(kind) || phone.waiting?.()) continue
    let numbers = phone.numbers?.()
    if (numbers) return { numbers, via }
  }
  throw refuse(
    'unavailable',
    `No phone provider here sells ${
      kind == 'local' ? 'local' : 'toll-free'
    } numbers, so none can be bought yet.`,
  )
}

// The numbers of the phone a number was bought through.
let numbersOf = async (host: Carrying, via: string): Promise<Numbers> => {
  let numbers = (await host.phone(via))?.numbers?.()
  if (!numbers) throw new Error(`No phone provider ${via} sells numbers`)
  return numbers
}

/** Settle one order once the carrier confirms it, even after a restart. */
export let purchaseConfirmed = async (
  host: Carrying,
  { eid, upfront, monthly }: Pick<PhoneLine, 'eid' | 'upfront' | 'monthly'>,
  tracked: boolean,
): Promise<void> => {
  await host.settled(eid, upfront + monthly)
  if (!tracked) return
  await host.stamp({
    entities: [{
      entity: { eid },
      phone_line: { ordering: null, order_reported: null },
    }],
  })
}

let returned = async (host: Carrying, line: PhoneLine, carrier: Numbers) => {
  if (line.ordering) {
    if (!await carrier.ordered?.(line.number)) {
      throw refuse(
        'unavailable',
        'The phone company is still confirming this order.',
      )
    }
    await host.settled(line.eid, line.upfront + line.monthly)
  }
  await carrier.release(line.number)
  let on = await wearer(host.directory, line.number)
  let entities: Bundle[] = [{
    entity: { eid: line.eid },
    $was: {
      phone_line: { number: token(line.number), returned: null },
      ...host.returnLine ? { tombstone: { '': null } } : {},
    },
    phone_line: {
      returned: new Date(host.clock?.now() ?? Date.now()).toISOString(),
    },
    wake: null,
  }, ...on ? [unwear(on)] : []]
  if (host.returnLine) await host.returnLine(line, entities)
  else await host.stamp({ entities })
}

/** Stop charging once the carrier takes the number back, then finish cleanup. */
export let released = async (
  host: Carrying,
  line: PhoneLine,
): Promise<void> => {
  let carrier = await numbersOf(host, line.via)
  if (!line.returned) await returned(host, line, carrier)
  await carrier.cleanup?.(line.number)
  await host.stamp({
    entities: [
      { entity: { eid: line.eid }, tombstone: {} },
      host.erased(line, host.clock?.now() ?? Date.now()),
    ],
  })
}

// A number the space holds, by the number the call names.
let heldBy = async <R extends Rows>(
  host: Numbering<R>,
  space: R['space'],
  args: Comp,
  trash = false,
) => {
  let number = text(args.number, 'number')
  let lines = await host.directory.lines(space)
  let line = lines.find((l) => l.number == number)
  if (!line) {
    let choices = lines.filter((l) => trash || !l.trashed && !l.ordering)
      .map((l) => l.number).sort()
    let status = commandRef('number_status', { space: space.slug })
    throw new CallError(
      'missing',
      `${space.slug} holds no number ${number}.`,
      choices.length
        ? refusalWords(
          `Set number to one of ${choices.join(', ')}. `,
          status,
          ' lists their status.',
        )
        : lines.length
        ? refusalWords(
          'No held number is ready for this call. Call ',
          status,
          ' to check their status.',
        )
        : refusalWords(
          'This space holds no numbers. Use ',
          commandRef('number_find', { space: space.slug }),
          ' to see what is on offer.',
        ),
    )
  }
  if (line.trashed && !trash) {
    throw refuse(
      'conflict',
      `${number} is in the trash; restore it on the manage page first`,
    )
  }
  if (line.ordering && !trash) {
    throw refuse(
      'unavailable',
      'The phone company is still confirming this order.',
    )
  }
  return line
}

// Where a number texts from: the space, one of its apps, or nowhere yet.
let wearer = async (dir: Carrying['directory'], number: string) =>
  await dir.textSpace(number) ?? (await dir.lined(number))?.app ?? null

let unwear = (on: { eid: string }) => ({ entity: { eid: on.eid }, phone: null })

let unworn = async (host: Carrying, number: string) => {
  let on = await wearer(host.directory, number)
  if (on) await host.stamp({ entities: [unwear(on)] })
}

// Whether calls to a number come to the host, to be answered; else they ring
// a softphone, as voip.ms's do.
let heard = async (host: Pick<Numbering, 'phone'>, line: PhoneLine) =>
  !!(await host.phone(line.via))?.caller

// Where calls to a number go, `worn` while the space itself texts from it.
let callsTo = (
  space: Spaced,
  line: PhoneLine,
  worn: boolean,
  here: boolean,
) =>
  !line.voice
    ? 'it takes no calls'
    : !here
    ? 'calls ring its softphone'
    : answerer(line, worn) == 'operator'
    ? `calls go to ${space.slug}'s Operator`
    : 'calls hear one greeting'

// Where a number's texts and its calls go.
let where = (
  space: Spaced,
  apps: Apped[],
  line: PhoneLine,
  here: boolean,
) => {
  let app = apps.find((a) => a.phone == line.number)
  let worn = !app && space.sender?.number == line.number
  let texts = line.pool
    ? "in yaks.app's shared pool"
    : app
    ? `texts for ${space.slug}/${app.slug}`
    : worn
    ? `texts for ${space.slug}`
    : 'not assigned yet'
  return `${texts}, and ${callsTo(space, line, worn, here)}`
}

let priced = (l: Pick<PhoneLine, 'upfront' | 'monthly'>) =>
  `${dollars(l.upfront)} up front and ${perUnit(dollars(l.monthly), 'month')}`

// The toll-free form, from a call's arguments.
let formOf = (number: string, a: Comp): TollFree => {
  let b = (a.business ?? {}) as Comp
  let c = (a.contact ?? {}) as Comp
  let maybe = (v: unknown, what: string) =>
    v == null ? undefined : text(v, what)
  let images = Array.isArray(a.opt_in_images) ? a.opt_in_images : []
  if (!images.length) {
    throw refuse(
      'arguments',
      'opt_in_images needs at least one picture of where people agree to texts',
    )
  }
  let ein = maybe(b.ein, 'business.ein')
  return {
    number,
    business: {
      name: text(b.name, 'business.name'),
      ...b.dba == null ? {} : { dba: text(b.dba, 'business.dba') },
      website: text(b.website, 'business.website'),
      address: {
        street: text(b.street, 'business.street'),
        ...b.street2 == null
          ? {}
          : { street2: text(b.street2, 'business.street2') },
        city: text(b.city, 'business.city'),
        state: text(b.state, 'business.state'),
        zip: text(b.zip, 'business.zip'),
      },
      entity: text(
        b.entity,
        'business.entity',
      ) as TollFree['business']['entity'],
      ...ein
        ? { registration: { number: ein, type: 'EIN', country: 'US' } }
        : {},
    },
    contact: {
      first: text(c.first, 'contact.first'),
      last: text(c.last, 'contact.last'),
      email: text(c.email, 'contact.email'),
      phone: text(c.phone, 'contact.phone'),
    },
    useCase: text(a.use_case, 'use_case'),
    summary: text(a.summary, 'summary'),
    sample: text(a.sample, 'sample'),
    volume: text(a.volume, 'volume'),
    optIn: text(a.opt_in, 'opt_in'),
    optInImages: images.map((u, i) => text(u, `opt_in_images[${i}]`)),
    ...Object.fromEntries(
      ([
        'confirmation',
        'help',
        'keywords',
        'privacy',
        'terms',
        'more',
      ] as const)
        .flatMap((k) => a[k] == null ? [] : [[k, text(a[k], k)]]),
    ),
    reseller: RESELLER,
  }
}

// A softphone's sign-in to a number the space holds, for its owner.
let signIn = async <R extends Rows>(
  reach: Spaces<R>,
  host: Numbering<R>,
  args: Comp,
): Promise<Said> => {
  let { space } = await reach.space(args, true)
  let line = await heldBy(host, space, args)
  let login = (await numbersOf(host, line.via)).login
  if (!line.voice || !login) {
    throw refuse(
      'unavailable',
      `${shown(line.number)} takes no calls on a softphone of its own`,
    )
  }
  let url = new URL(host.settings(space))
  url.searchParams.set('softphone', line.eid)
  return {
    text: `[Open your softphone sign-in for ${shown(line.number)}](${url}).`,
  }
}

// Where a local number near the person calling would be looked for, none
// when nothing places them (the host's `near`). Reading it never fails the search.
let nearPerson = async (host: Pick<Numbering, 'near'>) => {
  let close = await host.near()
    .catch((e) => void caught(e, { request: 'number_find near' }))
  if (!close) return
  let { area, state, city, why, wider } = close
  return { where: { area, region: state, city }, why, wider }
}

let finding = async <R extends Rows>(
  reach: Spaces<R>,
  host: Numbering<R>,
  args: Comp,
): Promise<Said> => {
  let { space } = await reach.space(args)
  let tollFree = args.toll_free === true
  let maybe = (key: string) =>
    args[key] == null ? undefined : text(args[key], key)
  if (args.city != null && args.state == null) {
    throw refuse('arguments', 'Name the state the city is in (state).')
  }
  let { numbers } = await sellerOf(host, tollFree ? 'toll_free' : 'local')
  let asked = {
    area: maybe('area'),
    region: maybe('state')?.toUpperCase(),
    city: maybe('city'),
  }
  // A local number named nowhere is looked for near the person, and
  // says why there (the host's `near`).
  let close = tollFree || asked.area || asked.region
    ? undefined
    : await nearPerson(host)
  let find = (where: Partial<typeof asked>) =>
    searched(() =>
      numbers.find({
        tollFree,
        ...where,
        contains: maybe('contains'),
        limit: Math.min(Number(args.limit ?? 5) || 5, 20),
      })
    )
  // A city with nothing on offer, or that the provider is slow to
  // search, widens to its state.
  let why = close?.why
  let widen = async (o: Offer[]) => {
    if (o.length || !close?.wider) return o
    why = close.wider
    return await find({ region: close.where.region })
  }
  let offers = (close
    ? await find(close.where).then(widen, (e) => {
      if (!(e instanceof Unsent) || !close.wider) throw e
      return widen([])
    })
    : await find(asked)).map(priceOf)
  if (!offers.length) {
    return {
      text: why
        ? `No number on offer ${why}; name an area, state or city.`
        : 'No number on offer matches that.',
    }
  }
  return {
    text:
      (why
        ? `On offer ${why}; name an area, state or city for others.\n\n`
        : '') +
      offers.map((o) =>
        `${o.number} ${shown(o.number)}${o.place ? ` (${o.place})` : ''} — ${
          priced(o)
        }` +
        (o.sms ? '' : ', no texts') + (o.voice ? '' : ', no calls')
      ).join('\n') +
      `\n\nnumber_buy buys one for ${space.slug}, from its budget.`,
  }
}

let buying = async <R extends Rows>(
  reach: Spaces<R>,
  host: Numbering<R>,
  args: Comp,
): Promise<Said> => {
  let { space } = await reach.space(args, true)
  let number = text(args.number, 'number')
  if (!/^\+[1-9]\d{1,14}$/.test(number)) {
    throw refuse(
      'arguments',
      'Set number to an E.164 number from number_find, such as +18335550100.',
    )
  }
  let { numbers, via } = await sellerOf(
    host,
    free(number) ? 'toll_free' : 'local',
  )
  let pending = (await host.directory.lines(space)).find((l) =>
    l.number == number && l.ordering
  )
  if (pending) {
    let confirmed = await numbers.ordered?.(number).catch((e) => {
      if (e instanceof Unsent) return false
      throw e
    })
    if (confirmed) await purchaseConfirmed(host, pending, true)
    return {
      text: confirmed
        ? `${shown(number)} is now held for ${space.slug}.`
        : `The phone company is still confirming ${shown(number)}.`,
    }
  }
  let [found] = await searched(
    () => numbers.find({ number, tollFree: free(number) }),
  )
  let offer = found && priceOf(found)
  if (!offer) {
    // Its neighbours on offer, by its area code, to choose from instead.
    let area = /^\+1(\d{3})/.exec(number)?.[1]
    let near = area && !free(number)
      ? await numbers.find({ area, limit: 3 }).catch(() => [])
      : []
    throw refuse(
      'missing',
      refusalWords(
        `${number} is not on offer any longer`,
        ...(near.length
          ? [
            `. On offer in ${area}: ` +
            near.map(priceOf).map((o) => `${o.number} (${priced(o)})`).join(
              ', ',
            ),
          ]
          : ['; ', commandRef('number_find'), ' lists what is']),
      ),
    )
  }
  if (offer.currency != 'USD') {
    throw refuse('arguments', `${number} is priced in ${offer.currency}`)
  }
  // The row first: its unique number decides who gets it before anything
  // is spent, and a purchase the provider refuses takes it back out.
  let eid = crypto.randomUUID()
  let now = new Date()
  let every = monthly(now)
  let legacy = await host.seat(space)
  await host.stamp({
    entities: [{
      entity: { eid },
      phone_line: {
        number,
        via,
        space: space.eid,
        upfront: offer.upfront,
        monthly: offer.monthly,
        at: now.toISOString(),
        sms: offer.sms,
        voice: offer.voice,
        legacy_seat: legacy,
      },
      wake: {
        every,
        at: next(every, now.getTime()),
        note: `Charge ${space.slug} a month of ${number}`,
      },
    }],
  })
  let cost = offer.upfront + offer.monthly
  let release: (() => Promise<boolean>) | undefined
  let bought: Awaited<ReturnType<Numbers['buy']>>
  try {
    let hold = await host.reserved(space, cost, eid)
    release = hold.release
    if (numbers.ordered) {
      await host.stamp({
        entities: [{
          entity: { eid },
          phone_line: { ordering: now.toISOString() },
        }],
      })
    }
    if (numbers.login && legacy) await host.claimVoice(eid, legacy)
    bought = await numbers.buy(number)
  } catch (e) {
    await release?.()
    await host.stamp({ entities: [{ entity: { eid }, tombstone: {} }] })
    throw e instanceof ModelError && e.code == 'limit'
      ? refuse('limit', e.message)
      : e instanceof Unsent
      ? slowPhone(e)
      : e
  }
  if (bought.status == 'pending' && numbers.ordered) {
    return {
      text: `The phone company is still confirming ${shown(number)}. ` +
        `${dollars(cost)} is reserved from this month's budget.`,
    }
  }
  await purchaseConfirmed(host, { ...offer, eid }, !!numbers.ordered)
  return {
    text: `Bought ${shown(number)} for ${space.slug}: ${priced(offer)}, ` +
      `${dollars(cost)} of it from this month's budget.` +
      (bought.status == 'pending'
        ? ' The provider is still putting it on the account.'
        : '') +
      (free(number)
        ? ' Carriers carry its texts once its toll-free verification ' +
          'is approved: number_verify files it.'
        : ` It is approved for ${
          uses({ ...offer, campaign: null }).join(' and ')
        }; texts to many people wait for a registered 10DLC campaign.`) +
      ` number_assign puts it on ${space.slug} or one of its apps.`,
  }
}

let pointedTo = (value: unknown): Calls => {
  let to = text(value, 'calls')
  if (to != 'operator' && to != 'greeting') {
    throw refuse('arguments', "Set calls to 'operator' or 'greeting'.")
  }
  return to
}

let assigning = async <R extends Rows>(
  reach: Spaces<R>,
  host: Numbering<R>,
  args: Comp,
): Promise<Said> => {
  let { space } = await reach.space(args, true)
  let line = await heldBy(host, space, args)
  let pool = args.pool === true
  if (pool && (!host.pools(space) || args.app != null)) {
    throw refuse(
      'arguments',
      "Only yaks.app's own space puts a number in the shared pool, and a pool number is on no app.",
    )
  }
  let calls = args.calls == null ? undefined : pointedTo(args.calls)
  // `calls` alone points them and leaves the texts where they are.
  let only = !!calls && args.app == null && !pool && args.campaign == null
  let here = await heard(host, line)
  if (calls) {
    if (pool || only && line.pool) {
      throw refuse(
        'arguments',
        "A number in yaks.app's shared pool hears one greeting; leave calls out.",
      )
    }
    if (!line.voice || !here) {
      throw refuse(
        'unavailable',
        `yaks.app does not answer calls to ${shown(line.number)}: ` +
          (line.voice ? 'calls ring its softphone.' : 'it takes none.'),
      )
    }
  }
  if (only) {
    await host.stamp({
      entities: [{ entity: { eid: line.eid }, phone_line: { calls } }],
    })
    let apps = await host.directory.apps(space)
    return {
      text: `${shown(line.number)} — ${
        where(space, apps, { ...line, calls }, here)
      }.`,
    }
  }
  if (args.campaign != null || pool != line.pool || calls) {
    await host.stamp({
      entities: [{
        entity: { eid: line.eid },
        phone_line: {
          ...args.campaign != null
            ? { campaign: text(args.campaign, 'campaign') }
            : {},
          pool,
          ...pool ? { calls: null } : calls ? { calls } : {},
        },
      }],
    })
  }
  if (pool) {
    await unworn(host, line.number)
    return {
      text: `${shown(line.number)} is in yaks.app's shared pool: ` +
        'the apps of every paid space that have no number of their own text ' +
        'from it, and calls to it hear one greeting.',
    }
  }
  let app = null
  if (args.app != null) {
    let slug = text(args.app, 'app')
    let apps = await host.directory.apps(space)
    app = apps.find((a) => a.slug == slug)
    if (!app) throw await host.missing(space, slug, apps)
  }
  // Its texts come here, for a provider that sends them to a URL.
  let phone = await host.phone(line.via)
  let point = phone?.numbers?.().point
  let pending = false
  if (phone?.own && point) {
    await point(
      line.number,
      await host.callback(line.via, phone.own, line.number),
    ).catch((error) => {
      // The hourly upkeep points it again (number-upkeep.ts `pointed`).
      if (!(error instanceof Unsent)) throw error
      pending = true
    })
  }
  // Moving texts off the space leaves the calls with its Operator: this
  // number's, moved to an app, or those of the one it takes the space from.
  let worn = space.sender?.number
  let leaving = app
    ? worn == line.number ? line : undefined
    : (await host.directory.lines(space)).find((l) =>
      l.number == worn && l.number != line.number
    )
  let kept = leaving && !(calls && leaving == line) && !leaving.calls &&
      leaving.voice && await heard(host, leaving)
    ? leaving
    : undefined
  if (kept) {
    await host.stamp({
      entities: [{
        entity: { eid: kept.eid },
        phone_line: { calls: 'operator' },
      }],
    })
  }
  await unworn(host, line.number)
  await host.stamp({
    entities: [
      app ? { entity: { eid: app.eid }, phone: { number: line.number } } : {
        entity: { eid: space.eid },
        sender: { via: line.via },
        phone: { number: line.number },
      },
    ],
  })
  let on = app ? `${space.slug}/${app.slug}` : space.slug
  let now = {
    ...line,
    calls: calls ?? (kept?.eid == line.eid ? 'operator' : line.calls),
  }
  return {
    text: `${on} texts from ${shown(line.number)}. Texts to it reach ` +
      `${app ? 'the app' : "the space's Operator"}, and ` +
      `${callsTo(space, now, !app, here)}. It texts only people ` +
      'who agreed to its texts.' +
      (kept && kept.eid != line.eid
        ? ` Calls to ${shown(kept.number)} still go to ${space.slug}'s ` +
          'Operator.'
        : '') +
      (pending
        ? ' The phone company is still setting it to bring texts here; ' +
          'texts sent to it arrive once it has, within the hour.'
        : ''),
  }
}

let releasing = async <R extends Rows>(
  reach: Spaces<R>,
  host: Numbering<R>,
  args: Comp,
): Promise<Said> => {
  let { space, who } = await reach.space(args, true)
  let line = await heldBy(host, space, args, true)
  return {
    text: line.trashed
      ? await host.confirming(space, line)
      : await host.trash(line, who),
  }
}

let verifying = async <R extends Rows>(
  reach: Spaces<R>,
  host: Numbering<R>,
  args: Comp,
): Promise<Said> => {
  let { space } = await reach.space(args, true)
  let line = await heldBy(host, space, args)
  if (!free(line.number)) {
    throw refuse('arguments', `${line.number} is not toll-free`)
  }
  let filed = await (await numbersOf(host, line.via)).verify(
    formOf(line.number, args),
  )
  await host.stamp({
    entities: [{
      entity: { eid: line.eid },
      phone_line: { verification: filed.id },
    }],
  })
  return {
    text: `Filed the toll-free verification for ${shown(line.number)} ` +
      `(${filed.id}): ${filed.said}. Carriers review it over days; ` +
      'number_status reads where it stands.',
  }
}

let stating = async <R extends Rows>(
  reach: Spaces<R>,
  host: Numbering<R>,
  args: Comp,
): Promise<Said> => {
  if (args.login === true) return await signIn(reach, host, args)
  let { space } = await reach.space(args)
  let lines = args.number == null
    ? await host.directory.lines(space)
    : [await heldBy(host, space, args, true)]
  if (!lines.length) {
    return {
      text: `${space.slug} holds no number of its own; number_find lists ` +
        'what is on offer.',
    }
  }
  let apps = await host.directory.apps(space)
  let said = []
  for (let line of lines) {
    if (line.trashed) {
      let { calls, returning } = await host.releasing(line.eid)
      said.push(
        `${shown(line.number)} — in the trash; ${
          perUnit(dollars(line.monthly), 'month')
        }. ${calls} ` + (returning
          ? 'The phone company is still returning it.'
          : 'Restore it on the manage page.'),
      )
      continue
    }
    let state = 'no toll-free verification filed'
    let verified = false
    if (line.verification) {
      let v = await (await numbersOf(host, line.via)).verification(
        line.verification,
      )
      verified = v.status == 'verified'
      state = `verification ${v.status} (${v.said})` +
        (v.reason ? `: ${v.reason}` : '')
    }
    said.push(
      `${shown(line.number)} — ${
        where(space, apps, line, await heard(host, line))
      }; ` +
        `${priced(line)}; ` +
        (free(line.number) ? state : 'a local number') +
        `; approved for ${uses(line, verified).join(', ')}`,
    )
  }
  return { text: said.join('\n') }
}

/** The number tools. */
export let runs = <R extends Rows>(
  _host: unknown,
  { reach }: { reach: Spaces<R> & Numbered<R> },
): Runs =>
  Object.fromEntries(
    Object.entries({
      number_find: finding,
      number_buy: buying,
      number_assign: assigning,
      number_release: releasing,
      number_verify: verifying,
      number_status: stating,
    }).map(([name, run]) => [
      name,
      async (call: Bundle) =>
        saying((await run(reach, reach.numbers, argsOf(call))).text),
    ]),
  )
