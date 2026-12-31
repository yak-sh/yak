// The models a space's Operator answers with, over one store: which one is
// named, what it costs, whose budget its steps spend, where a step its
// provider refuses goes on to, and when design work or its person's machine
// takes it. The rules as data are ./operator-model.ts's, the machine's legs
// ./operator-machine.ts's and the charge @yaks/billing/model-accounting's; the host
// lends the providers it serves, its account and its clocks on a step.
import type { Comp, Graph } from '@yaks/graph'
import { derivedEid, identityEid } from '@yaks/graph/identity'
import { seed } from '@yaks/harness'
import {
  type Listed,
  listPrice,
  type Model,
  modelReads,
  modelResults,
  onward,
  type Price,
} from '@yaks/model'
import {
  type Lends,
  MACHINE,
  MACHINE_ONLY,
  onMachine,
} from '@yaks/model/machine'
import type { Reads } from '@yaks/persona'
import { line } from '@yaks/query'
import { type Deps, personWaits, type Titles, usingOf } from '@yaks/session'
import { caught } from '@yaks/workerd/defects'
import { reached, recall as recallHop } from '@yaks/workerd/hops'
import type { Role, Space } from '@yaks/platform/directory-types'
import {
  accounted,
  type OpenAccount,
  resultOf,
  type Whose,
} from '@yaks/billing/model-accounting'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { type Acting, workingOf } from './operator-acting.ts'
import { EVENT } from './operator-event.ts'
import {
  hostedLine,
  machineLegs,
  type machinesOf,
  unasked,
} from './operator-machine.ts'
import {
  chainOf,
  chooser,
  DESIGN_MODEL,
  DESIGN_PROVIDER,
  designModelOf,
  designWork,
  personaFor,
  usingForDesign,
  workWords,
} from './operator-model.ts'
import {
  BASE,
  type Choice,
  frontier,
  listingOf,
  namedBy,
} from '@yaks/model/app-models'
import { investigatorOf } from './operator-odd.ts'
import { payerOf, spaceOf, type Store } from './operator-root.ts'
import { workingFrom, WORKS } from './operator-working.ts'
import { resumeWaiting, waitForFunds } from './operator-wait.ts'
import { BudgetError } from '@yaks/billing/meter'

/** What a step works with, as the host has read it. */
export type Work = {
  eid: string
  space: Promise<Space>
  held: Acting
  here: { person?: string | null }
  standing: Promise<{ role?: Role | null }>
  channel: string
}

/** What the host lends its Operator's models. */
export type Lent<Directory> = {
  store: Store & { g: Graph }
  /** every provider it serves, a person's machine among them, uncharged */
  providers: Record<string, Model>
  available: (provider: string) => boolean
  /** whether it holds every credential of a hosted provider */
  ready: (provider: string) => boolean
  /** the model that answers where the directory names none */
  own: Choice
  /** `own` answers whatever a persona names (a test's model) */
  fixed?: boolean
  /** the hosted models it goes on to, in order */
  choices: Choice[]
  machines: ReturnType<typeof machinesOf>
  lends: Lends
  /** the model asked of a machine where a persona names none */
  mine: string
  /** the directory's personas and models, read now and as held */
  bases: () => Reads
  held: () => Reads
  open: OpenAccount<Directory>
  work: (session: string) => Promise<Work>
  /** `own`'s provider's price, in place of its catalogue's */
  price?: Price
  /** `own` is a stand-in no catalogue prices */
  unpriced?: boolean
  /** the model that tells design work from the rest */
  classifier?: Model
  /** the cheap model that titles a session; none are titled without it */
  titler?: Choice
  /** ask for OpenAI's fast tier on a person's own chat */
  fast?: boolean
  /** a model timed at its provider */
  measure: (model: Model, provider: string) => Model
  /** the only sites a space's Operator may read, where held to some */
  sitesOf: (space: Space) => string[] | undefined
  /** a session's model was asked, whatever came of it */
  asked?: (session?: string) => void
  /** a session's step answered: whether it called tools, and whether its
   * words were shown as they were written */
  stepped?: (
    session: string,
    step: { called: boolean; shown: boolean },
  ) => void | Promise<void>
}

type Chooser = ReturnType<typeof chooser>

/** An Operator's models, over one store. */
export type Models = {
  /** every provider by name, each step charged to the space it works for */
  models: Record<string, Model>
  /** what the model answering these words is shown of a file as it is */
  reads: (
    model?: string,
    provider?: string,
    held?: { person: string },
    space?: Space,
  ) => Promise<{ reads: Record<string, number>; converts: boolean }>
  /** the hosted model a space is answered with now */
  current: (space?: string) => Promise<Choice>
  chosen: Chooser['chosen']
  unknown: Chooser['unknown']
  listed: (model: string, provider?: string) => Promise<Listed | undefined>
  catalogued: (model: string) => ReturnType<typeof listingOf>
  priced: (model: string, provider?: string) => Promise<Price | undefined>
  /** whose share of the space's budget a session's turns spend */
  whoseOf: (work: Work, session: string) => Promise<Whose>
  /** the design model for a request its space's choice covers */
  design: (
    session: string,
    source: string,
    text: string,
  ) => Promise<Comp | undefined>
  selectUsing: NonNullable<Deps['selectUsing']>
  /** what a session's title is asked of, charged to its space */
  titles: Titles
  /** the model a child asks, given the one it would take */
  childUsing: (using: Comp, parent: Comp) => Promise<Comp>
  /** the model a summary is asked of */
  defaultUsing: () => Promise<{ provider: string; model: string }>
  /** how full a window is before it is compacted, where not the default */
  compactShare: (using: Comp | undefined, model: string) => number | undefined
  compactWithCurrent: (using?: Comp) => boolean
}

// The channels whose turn waits for funds where the space has none left, as
// routine news does (`unasked`): nobody is there to read a refusal, and the
// break or the event is still to be seen to.
let FUNDED = new Set<string>(['error', EVENT])
let machined = identityEid('provider', [MACHINE])
let local = identityEid('provider', [MACHINE_ONLY])

let comp = (row: unknown, name: string) =>
  (row as Record<string, Comp | undefined> | undefined)?.[name]

/** The models of the Operator whose store is lent. */
export let modelsOf = <Directory>({
  store,
  providers,
  available,
  ready,
  own: ours,
  fixed,
  choices,
  machines,
  lends,
  mine,
  bases,
  held,
  open,
  work,
  price,
  unpriced,
  classifier,
  titler,
  fast,
  measure,
  sitesOf,
  asked,
  stepped,
}: Lent<Directory>): Models => {
  let { g } = store
  let { provider, model: name } = ours
  let reads: Models['reads'] = async (model, from, held, space) => {
    let selected = await chosen(
      await current(space?.eid),
      model,
      from,
      held && space ? machines.serves(space, held.person) : undefined,
      held && space ? machines.first(space, held.person) : undefined,
    )
    let served = providers[selected.provider]
    return {
      reads: await modelReads(served, selected.model),
      converts: !!served.converts,
    }
  }
  // A model's price, from what its provider lists, asked once per name.
  let infos = new Map<string, Promise<Listed | undefined>>()
  let listed = (model: string, from = provider) => {
    let key = from + ':' + model
    let held = infos.get(key) ??
      Promise.resolve(providers[from]?.info?.(model))
    infos.set(key, held)
    held.catch(() => infos.delete(key))
    return held
  }
  // What a model's own row in the directory says of it (its price, window
  // and longest reply), the platform's one catalogue
  // (./operator-model.ts `listingOf`); what its provider lists where the row
  // is silent. Held across turns as the base is (`held`): read from the
  // directory on every turn, it held each turn's context back by 134 to 992 ms
  // before the model was asked (T-6473).
  let catalogued = (model: string) =>
    recallHop(PLATFORM_STORE, `operator model listing ${model}`, async () => {
      reached('catalogue_started', null)
      let row = reached(
        'catalogue_read',
        await listingOf(held(), model),
      )
      let long = listPrice(model)?.cache_write_12h
      return row?.price && long != null && row.price.cache_write_12h == null
        ? { ...row, price: { ...row.price, cache_write_12h: long } }
        : row
    })
  let priced = async (model: string, from = provider) =>
    price && from == provider
      ? price
      : (await catalogued(model))?.price ?? (await listed(model, from))?.price
  // A model as the meter and the session weigh it: its row's word over its
  // provider's, and its provider not asked where the row says all they need.
  let rowed = (base: Model): Model =>
    Object.assign((req: Parameters<Model>[0]) => base(req), base, {
      info: async (model: string) => {
        let row = await catalogued(model)
        if (row?.price && row.context) return row
        let own = await base.info?.(model)
        return own || row ? { name: model, ...own, ...row } : undefined
      },
    })
  // The hosted model it answers its space with, read at every turn so a
  // write applies to the next one: what the space's persona names, else what
  // the directory's base persona names, where a provider here serves it;
  // else the host's `own`. A persona naming its person's machine asks the
  // machine first, and leaves the hosted model to the base. A test naming
  // its model keeps it.
  let current = async (space?: string): Promise<Choice> =>
    (await namings(space))[0]
  // Every hosted model its space may be answered with, in that order: what
  // the space's persona names, what the directory's base persona names, each
  // where a provider here serves it, then the host's `own`.
  // The Operator can write its own persona, so a frontier model named there is
  // passed over: a chat spends the space's budget on one only for design work
  // (`usingForDesign`).
  let namings = async (
    space?: string,
    directory: Reads = bases(),
  ): Promise<Choice[]> => {
    let fallback = { provider, model: name }
    if (fixed) return [fallback]
    space ??= await spaceOf(store)
    let [own, common] = await Promise.all([
      space ? namedBy(g, personaFor(space)) : undefined,
      namedBy(directory, BASE),
    ])
    let all = [
      !own || onMachine(own.provider) || frontier(own.model) ? undefined : own,
      common,
    ]
    return [
      ...all.filter((c): c is Choice =>
        !!c && !!providers[c.provider] && available(c.provider)
      ),
      fallback,
    ]
  }
  // The model an input is answered with (./operator-model.ts
  // `chooser`).
  let { chosen, unknown } = chooser({
    models: providers,
    available,
    catalogued,
    listed,
    mine,
  })
  // Who a session's turns are for (@yaks/billing/model-accounting `Whose`). The person is whoever
  // it acts for: the person in the conversation, or the member whose words
  // in a room it answers. The visitor, whose share of the space's budget the
  // turns spend (@yaks/billing/meter `visiting`) as an app visitor's do, is
  // that person when they hold no seat in the space (a stranger's guest
  // helper); a member's spend none. An investigation is no person's work, and
  // spends the share of the visitor who reported what it looks into.
  let whoseOf = async (
    job: Work,
    session: string,
  ): Promise<Whose> => {
    if (job.held.person == investigatorOf(job.eid)) {
      return { visitor: job.held.visitor }
    }
    let { role } = await job.standing
    let { person } = job.here
    return {
      ...person ? { person } : {},
      ...role || job.held.content_app ? {} : { visitor: person || session },
    }
  }
  // Each ask is charged to the space of the session asking, at the price of
  // the model it asks, and a visitor's to their share of it too. One a
  // machine answers (`free`) is its owner's own, on their subscription: the
  // space is charged nothing, and no price is asked of a machine, which lists
  // none.
  let accounting = (base: Model, from: string, free = false): Model =>
    Object.assign(
      async (req: Parameters<Model>[0]) => {
        reached('request', req)
        let [cost, { asking: session, paying }] = await Promise.all([
          free
            ? undefined
            : Promise.resolve(req.listing?.price ?? priced(req.model, from))
              .then((value) => reached('catalogue_price', value)),
          payerOf(store, req.call).then((value) =>
            reached('payer_resolved', value)
          ),
        ])
        let space = paying?.space
        if (!free && !unpriced && !cost) {
          throw new Error(`No catalogue price for operator model ${req.model}`)
        }
        reached('payer', space)
        // The space may ask its provider to keep the cached prefix longer than
        // the default (@yaks/model `cache{retention}` on its persona).
        let [[own], job] = paying
          ? await Promise.all([
            g.get([personaFor(paying.space)], ['cache']),
            work(paying.session),
          ])
          : [[], null]
        let payer = job ? await job.space : null
        let kept = reached(
          'cache_policy',
          comp(own, 'cache')?.retention as number | undefined,
        )
        // A newcomer's Operator reads only the site they gave (`sitesOf`).
        let sites = payer ? sitesOf(payer) : undefined
        let measured = measure(base, from)
        let charged = free ? measured : accounted(
          open,
          () => Promise.resolve(payer),
          rowed(measured),
          () => Promise.resolve(cost),
          () =>
            job && paying ? whoseOf(job, paying.session) : Promise.resolve({}),
          from,
          modelResults(g),
        )
        let reply = await charged({
          ...req,
          ...fast && from == 'openai' &&
              req.model == 'gpt-6.2-sol' && req.onText &&
              job?.held.conversation && job.channel == 'chat' &&
              !job.held.signup
            ? { serviceTier: 'fast' as const }
            : {},
          ...!unpriced && from != 'openai' && from != 'anthropic' &&
              req.turnContext?.length
            ? {
              items: [...req.items, ...req.turnContext],
              turnContext: undefined,
              cachePrefix: undefined,
            }
            : {},
          ...kept ? { cacheRetention: kept } : {},
          ...sites ? { sites } : {},
          onSubmit: async () => {
            reached('submitting', null)
            await req.onSubmit?.()
            reached('submit', null)
          },
          onFirst: () => {
            reached('first_token', null)
            req.onFirst?.()
          },
        }).catch(async (error) => {
          if (
            error instanceof BudgetError && session &&
            (await unasked(g, String(session)) ||
              FUNDED.has(
                String((await workingOf(store, String(session)))?.channel),
              ))
          ) {
            throw waitForFunds(error)
          }
          throw error
        }).finally(() => asked?.(session ? String(session) : undefined))
        if (free && session) {
          await returned(String(session))
          let theirs = await workingOf(store, String(session))
          if (theirs) {
            await resumeWaiting(g, 'machine', {
              person: theirs.person,
              except: String(session),
            }).catch((error) =>
              caught(error, {
                request: 'operator model readiness',
                session: String(session),
              })
            )
          }
        }
        if (session) {
          await stepped?.(String(session), {
            called: reply.items.some((item) => item.kind == 'call'),
            shown: !!req.onText,
          })
        }
        // What the step cost the space, where the machine did not say: none,
        // rather than the model's price weighed at its list (@yaks/session
        // `weighing`).
        return free && reply.cost == null ? { ...reply, cost: 0 } : reply
      },
      // What it says of a model is its row's word, so the store's own row
      // takes the window and price the directory's says (@yaks/session
      // `providerResolver`).
      free ? base : rowed(base),
      {
        result: resultOf(open, modelResults(g), providers),
      },
    )
  let evidence = modelResults(g)
  let classified = resultOf(open, evidence)
  let classifierName = 'gpt-5.4-nano'
  let classifies = async (
    session: string,
    source: string,
    words: Parameters<typeof designWork>[3],
  ): Promise<boolean> => {
    if (!classifier || !words.request.trim()) return false
    let call = derivedEid('operator design work|' + source)
    return await designWork(
      async (req) => {
        let saved = await classified(call, req.signal)
        if (saved) return saved.reply
        let job = await work(session)
        let price = listPrice(classifierName)
        let ask = accounted(
          open,
          () => job.space,
          classifier,
          () => Promise.resolve(price),
          () => whoseOf(job, session),
          DESIGN_PROVIDER,
          evidence,
        )
        return ask({
          ...req,
          listing: { name: classifierName, price, context: 400_000 },
        })
      },
      classifierName,
      call,
      words,
    ).catch((error) => {
      if (!(error instanceof BudgetError)) {
        caught(error, { request: 'operator work routing', session })
      }
      return false
    })
  }
  // Only a helper is listed by a title of its own, so only one is worth the
  // space's money: a person's conversation, a summary, a visitor's chat and a
  // proposal's review are never shown one, and a task names the chat it keeps.
  let titles: Titles = async (session) => {
    if (!titler) return
    let { provider: from, model: name } = titler
    let [[row], [kept]] = await Promise.all([
      g.get([session], ['session', 'spawned', ...WORKS]),
      g.read(line`.contains&.edge.to=${session}&.limit=1&.fields=entity.eid`),
    ])
    if (
      kept || !row?.spawned || comp(row, 'session')?.source ||
      !workingFrom(row)
    ) return
    let rows = seed({ provider: from, model: name })
    let held = await g.get(rows.map((b) => b.entity.eid))
    if (held.filter(Boolean).length < rows.length) {
      await g.apply(rows, { trusted: true })
    }
    let job = await work(session)
    let model = accounted(
      open,
      () => job.space,
      providers[from],
      () => Promise.resolve(listPrice(name)),
      () => whoseOf(job, session),
      from,
    )
    return { model, name, by: rows[1].entity.eid }
  }
  let designPreferred = async (session: string) => {
    let { eid } = await work(session)
    return await designModelOf(g, personaFor(eid)) == DESIGN_MODEL
  }
  let design: Models['design'] = async (session, source, request) => {
    let preferred = await designPreferred(session) ||
      (await usingOf(g, session))?.model == DESIGN_MODEL
    return preferred && await classifies(session, source, {
        request,
        previous: [],
      })
      ? await usingForDesign(g)
      : undefined
  }
  let inheritsDesign = async (session: string) => {
    let [scope] = await g.get([session], ['spawned'])
    let call = comp(scope, 'spawned')?.call
    let [delegation] = call ? await g.get([String(call)], ['call']) : []
    let ask = comp(delegation, 'call')?.source
    let [source] = ask ? await g.get([String(ask)], ['using']) : []
    return comp(source, 'using')?.model == DESIGN_MODEL
  }
  let designed: NonNullable<Deps['selectUsing']> = async (
    using,
    { session, entries, input, prior },
  ) => {
    if (prior) {
      // Why the prior ask was routed was for that ask.
      let { why: _, ...routed } = comp(prior, 'using') ?? {}
      return routed.model == DESIGN_MODEL ? routed : using
    }
    if (!input || !classifier || using?.model == DESIGN_MODEL) return using
    if (!await designPreferred(session) && !await inheritsDesign(session)) {
      return using
    }
    return await classifies(
        session,
        input.entity.eid,
        await workWords(g, input, entries),
      )
      ? usingForDesign(g, hosted(using))
      : using
  }
  // What only a machine's routing of a step says, left off a hosted one.
  let hosted = (using?: Comp): Comp => {
    let { grade: _, work: __, account: ___, only: ____, ...rest } = using ?? {}
    return rest
  }
  // Work nobody waits on that names a model of a machine's waits in the queue
  // while its plan has no room, as work that names a tier does.
  let selectUsing: NonNullable<Deps['selectUsing']> = async (using, work) => {
    let chosen = await designed(using, work)
    if (chosen?.provider != local || chosen.grade) return chosen
    let { only: _, ...rest } = chosen
    return rest.realtime === true || await personWaits(g, work.session)
      ? rest
      : { ...rest, only: true }
  }
  let { fell, returned } = hostedLine(g)
  let charged = Object.fromEntries(
    Object.entries(providers).filter(([p]) => !onMachine(p))
      .map(([p, m]) => [p, accounting(m, p)]),
  )
  // A hosted step its provider refuses (@yaks/model `refused`: the model
  // retired or unknown, the provider's account dry, or its credential
  // unavailable) goes on to the next model the Operator's choices name
  // (`chainOf`), each charged as its own provider's step; the turn ends only
  // when none is left. The model that failed is reported, so its row, its
  // caller or its provider's account is fixed.
  let serves = (p: string) => !!charged[p] && ready(p)
  let models: Record<string, Model> = Object.fromEntries(
    Object.entries(charged).map(([p, m]) => [
      p,
      Object.assign(
        onward(
          async function* (req) {
            yield { model: m, name: req.model }
            if (req.listing) return
            let chain = chainOf(
              { provider: p, model: req.model },
              await namings(),
              choices,
              serves,
            )
            for (let c of chain.slice(1)) {
              yield { model: charged[c.provider], name: c.model }
            }
          },
          (name, error) =>
            caught(error, { request: 'operator model', model: name }),
        ),
        m,
      ),
    ]),
  )
  // A file goes to the machine as it is where the hosted model a step falls
  // to reads it so: the box's own providers read the same pictures and PDFs,
  // and the agent carrying the person's conversation is shown them beside
  // their words (@yaks/harness/turns).
  // The hosted model is read as the base is worn (`held`): asked of the directory on every step, its read held each
  // turn's files back behind a directory trip (bug 52444713).
  let machineReads = async () => {
    let [hosted] = await namings(undefined, held())
    let model = models[hosted.provider]
    return model ? await modelReads(model, hosted.model) : {}
  }
  // The machine's legs, each step of them free to the space, and the hosted
  // model they fall to, charged as any hosted step is.
  Object.assign(
    models,
    machineLegs({
      g,
      at: machines.at,
      steps: providers,
      lends,
      free: (model, from) => accounting(model, from, true),
      hosted: async () => {
        let { provider, model } = await current()
        return { model: models[provider], name: model }
      },
      fell,
      reads: machineReads,
      result: resultOf(open, modelResults(g), providers),
      report: (error) => caught(error, { request: 'operator machine turn' }),
    }),
  )
  let childUsing: Models['childUsing'] = async (u, parent) => {
    if (u.model == DESIGN_MODEL) {
      let hosted = await current()
      let rows = seed(hosted)
      return {
        ...u,
        provider: rows[0].entity.eid,
        model: rows[1].entity.eid,
      }
    }
    if (parent.provider == local) return { ...u, provider: local }
    if (u.provider != machined) return u
    let hosted = await current()
    return { ...u, provider: hosted.provider, model: hosted.model }
  }
  // Its rows are written where the store has not met the model.
  let defaultUsing: Models['defaultUsing'] = async () => {
    let own = await current()
    let rows = seed({ provider: own.provider, model: own.model })
    let held = await g.get(rows.map((b) => b.entity.eid))
    if (held.filter(Boolean).length < rows.length) {
      await g.apply(rows, { trusted: true })
    }
    return {
      provider: rows[0].entity.eid,
      model: rows[1].entity.eid,
    }
  }
  return {
    models,
    reads,
    current,
    chosen,
    unknown,
    listed,
    catalogued,
    priced,
    whoseOf,
    design,
    selectUsing,
    titles,
    childUsing,
    defaultUsing,
    compactShare: (using, model) =>
      (using?.provider == machined || using?.provider == local) &&
        model == mine
        ? 0.4
        : undefined,
    compactWithCurrent: (using) => using?.provider == local,
  }
}
