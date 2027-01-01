// What an Operator's turn is told beside its transcript: its instructions, the
// context of the turn, the budget line, and what a helper takes from the session
// that started it. The host lends its reads of the person's apps, servers and
// accounts.
import { keepResult } from '@yaks/context/kept-result'
import { outputView } from '@yaks/context'
import type { Bundle, Comp } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { skillItems } from '@yaks/harness/skills'
import { short } from '@yaks/id'
import { writes } from '@yaks/member'
import { recallParts } from '@yaks/memory/earlier'
import type { Withholds } from '@yaks/model'
import { MACHINE, MACHINE_ONLY } from '@yaks/model/machine'
import { line } from '@yaks/query'
import {
  type ChildLimits,
  type Deps,
  kindOf,
  meterLine,
  textOf,
  topOf,
} from '@yaks/session'
import { origins } from '@yaks/session/answer'
import { ORACLE } from '@yaks/topic'
import { caught, defect } from '@yaks/workerd/defects'
import { reached } from '@yaks/workerd/hops'
import type { Role, Space } from '@yaks/platform/directory-types'
import { clockItem } from '@yaks/dashboard/local-time'
import type { locatedItem as Located } from '@yaks/friends/located'
import { budget, visiting } from '@yaks/billing/meter'
import { seenBy } from './operator-access.ts'
import { channelAt, requestAt, unseated, workingOf } from './operator-acting.ts'
import { longForFork } from './operator-model.ts'
import type { Models, Work as Working } from './operator-models.ts'
import { investigatorOf } from './operator-odd.ts'
import { readNoteParts, SIGNUP_READ, YAK_SH_READ } from './operator-reads.ts'
import { RECALL_SOURCE } from './operator-recall.ts'
import type { OperatorStore } from './operator-store.ts'
import { naming, proven, type Rooms } from './operator-trust.ts'
import { workingRow } from './operator-working.ts'
import { operatorRefusal } from '@yaks/connector/refusal-loop'
import { planned, share } from '@yaks/billing/standing'

/** Where the person a turn acts for stands. */
export type Standing = {
  person: string
  role: Role | null
  pa: boolean
  beyond: { space: Pick<Space, 'slug'>; role: Role | null }[]
}

/** What a step works with, as these words read it. */
export type Work = Working & {
  ctx: Promise<Standing>
  apps: Promise<{ app: { title?: string | null; slug: string } }[]>
}

/** What the runner is given to tell a turn, and what keeps its app map. */
export type Tells = {
  requestItems: NonNullable<Deps['requestItems']>
  meter: NonNullable<Deps['meter']>
  turnItems: NonNullable<Deps['turnItems']>
  prepareChild: NonNullable<ChildLimits['prepareChild']>
  resultText: NonNullable<Deps['resultText']>
  readable: NonNullable<Deps['readable']>
  promptText: NonNullable<Deps['promptText']>
  instructionScope: NonNullable<Deps['instructionScope']>
  instructions: (session: string) => Promise<string>
  /** read a session's app map before its next turn asks */
  warmMap: (session: string) => Promise<void> | undefined
  /** drop a session's app map, which may have changed */
  forget: (session: string) => void
}

/** An app someone with no seat reads, in a line, with the roles they hold on
 * it; none where anyone may read it. */
export type Open = { line: string; roles?: string[] }

/** What the host lends for a turn to be told. */
export type Lent<W extends Work> = {
  store: OperatorStore
  dir: () => Parameters<typeof unseated>[3]
  rooms: Rooms
  /** what a conversation signing someone up is told */
  signup: string
  /** what a conversation reviewing a proposal is told */
  review: string
  /** a session's work, read once a step */
  workFor: (session: string) => Promise<W>
  /** a session's work, read now */
  working: (session: string) => Promise<W>
  /** the rows of the model and provider answering a session */
  servingFor: (
    session: string,
  ) => Promise<{ model?: Bundle; provider?: Bundle }>
  catalogued: Models['catalogued']
  whoseOf: (work: W, session: string) => ReturnType<Models['whoseOf']>
  /** the apps the person reaches in the space, as their map */
  appMap: (work: W) => Promise<string>
  oracle: {
    topic: (work: W, said: string) => Promise<string>
    context: (work: W, topic: string) => Promise<string>
  }
  /** the apps of the space someone with no seat there reads */
  visible: (work: W, space: Space) => Promise<Open[]>
  /** what the servers the person connected say of themselves */
  serversSay: (session: string, work: W) => Promise<string>
  integrations: (work: W, space: Space) => Promise<string>
  google: (work: W, space: Space) => Promise<string>
  /** how people reach the space's Operator */
  reachTold: (space: Space) => Promise<string>
  /** the platform's rows about people */
  people: () => Promise<Parameters<typeof Located>[0]>
  whereaboutsOf: (
    person: string,
    space: string,
  ) => Promise<string | undefined>
  threadsOf: (
    session: string,
    entries: readonly Bundle[],
    member: boolean,
  ) => Promise<string | undefined>
}

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

// The topic a session consults, where it was opened on one.
let topicOf = (b?: Bundle) => comp(b, 'session')?.topic as string | undefined

// What the Operator is told of the spaces it reaches beyond its own.
let told = (
  ctx: Standing,
  space: Space,
) =>
  ctx.beyond.length
    ? `${
      ctx.pa
        ? `${space.slug} is this person's own space, so you are their personal assistant and also reach their other spaces`
        : `You also reach the spaces that let ${space.slug}'s Operator in`
    }, with the role you have in each: ${
      ctx.beyond.map((r) => `${r.space.slug} (${r.role})`).join(', ')
    }. Name the space, or the app as space/app, to work in one of them.`
    : ''

// The conversation and model serving this turn are known only after routing.
// They follow the transcript with the other turn context.
let serving = (conversation: string, model?: Bundle, provider?: Bundle) => {
  let name = comp(model, 'model')?.name
  let by = comp(provider, 'provider')?.name
  return `This conversation is your session ${
    short(conversation)
  }; read it with self true to see its entries and its using{provider, model}.${
    name
      ? ` This turn is answered by the model ${name}${
        by ? ` from ${by}` : ''
      }: name it when asked which model you are.`
      : ''
  } You are the person's Operator on yaks.app, never ChatGPT, Claude or another company's assistant.`
}

// What the Operator is told when the person it is talking with has no seat
// in its space to write with: it has only their permissions. Someone with no
// seat at all is answered by the space's helper for visitors, which reads what
// @yaks/connector/app-reach `inReach` gives them: the apps they hold a role on,
// and those anyone may read, each named here so that it looks there first.
let outside = (
  space: Space,
  role: Role | null = null,
  apps: Open[] = [],
) => {
  let held = apps.filter((a) => a.roles)
  let open = apps.filter((a) => !a.roles)
  return role
    ? `Your role in ${space.slug} is ${role}: read only the apps and rows this person can read through your tools. You cannot change them or read the space's private Operator memories, tasks or other people's conversations. You may also help this person sign up through the sign-up tools when they are offered; ask the question returned by next and record only answers they gave.`
    : `The person you are talking with is not a member of ${space.slug}${
      held.length ? ', but holds a role on apps of it' : ''
    }. You are the space's helper for them, not the Operator that works for its people: you act with only their permissions, so its ${
      held.length ? 'other ' : ''
    }private apps, its conversations and its memories are closed to you. Your goal is to answer what they ask, looking it up for them.${
      held.length
        ? ` Their role opens these apps of ${space.slug} to them, and so to you, with your read tools (graph_query, graph_show, search), which show you the rows that role may read:\n${
          held.map((a) => `- ${a.line} (their role: ${a.roles!.join(', ')})`)
            .join('\n')
        }\n`
        : ''
    }${
      open.length
        ? ` What ${space.slug} publishes is its own word, so start there: anyone may read these apps of it, and so may you, with your read tools (graph_query, graph_show, search) and on their pages.\n${
          open.map((a) => `- ${a.line}`).join('\n')
        }\n`
        : ' '
    }When they want to leave, ask for or sign up for something, such as a request or a message, look for a form of the space that takes it before you answer them, and before you ask what it is: list the open forms with signup_forms where you hold it. When one fits, offer it by its title, say what its description says of who reads it, and fill it in with them, asking the question returned by next and recording only answers they gave. Pass it on yourself only when no form fits; without that tool, give them the address of the app that has the form. The web and what they tell you fill in the rest. What none of that answers, or what needs one of the space's people (their answer, their choice, their data or their permissions), raise with escalate: who asked and what they want, in a line or two of your own words, and tell them you passed it on.`
}

let signupNote = (entries: readonly Bundle[], input: number) => {
  let row = entries[input - 1]
  let source = comp(row, 'prompt')?.source
  return source == SIGNUP_READ || source == YAK_SH_READ ? row : undefined
}

/** What a turn is told by the Operator whose store is lent. */
export let tellingOf = <W extends Work>({
  store,
  dir,
  rooms,
  signup,
  review,
  workFor,
  working,
  servingFor,
  catalogued,
  whoseOf,
  appMap,
  oracle,
  visible,
  serversSay,
  integrations,
  google,
  reachTold,
  people,
  whereaboutsOf,
  threadsOf,
}: Lent<W>): Tells => {
  let { g } = store
  // The app map each conversation was last given (`turnItems`), by session.
  let maps = new Map<string, string>()
  let mapped = (session: string, map: string | undefined) => {
    maps.delete(session)
    if (map == null) return
    maps.set(session, map)
    if (maps.size > 64) maps.delete(maps.keys().next().value!)
  }

  // The skills the space keeps, by title and description, for a session
  // offered skill_read: the same rule as the box's (@yaks/harness).
  let requestItems: Tells['requestItems'] = async (
    window,
    entries,
    current,
  ) => {
    reached('request_items_start', null)
    let turn = entries.slice(-100)
    let input = turn.findLastIndex((row) =>
      kindOf(row) == 'input' && !row.notice
    )
    // A signup Read sits immediately before the words it belongs to.
    // Send it on each step answering those words, never on a later turn.
    let opening = signupNote(turn, input)
    let repeated = operatorRefusal(turn.slice(input + 1))
    if (repeated) {
      throw new Refused(
        `I stopped after the same tool call was refused repeatedly. ${repeated}`,
      )
    }
    let [skills, [servingProvider], conversation] = await Promise.all([
      skillItems(g, current),
      current.provider ? g.get([current.provider], ['provider']) : [],
      topOf(store.g, current.session),
    ])
    let served = { model: current.model, provider: servingProvider }
    return reached('request_items', [
      ...opening
        ? [{ kind: 'instruction' as const, text: textOf(opening) }]
        : [],
      ...skills ?? [],
      {
        kind: 'instruction',
        text: serving(conversation, served.model, served.provider),
      },
      {
        kind: 'instruction',
        text:
          'Astra (model family astra) is your strongest model for app design and costs more than your usual hosted model. Honor the space owner’s standing design model choice; otherwise weigh the space’s model budget and decide yourself, keeping that decision out of the conversation. On another model, spawn on a family for that work: astra when you choose it, or the one the person names, such as Luna or Haiku.',
      },
      ...current.tools.some((tool) => tool.name == 'fork' && !tool.withheld) &&
          (comp(served.provider, 'provider')?.name == MACHINE ||
            longForFork(window, entries, served))
        ? [{
          kind: 'instruction' as const,
          text:
            'If you delegate this request, use spawn with a concise brief. This conversation is long or uses a different model from its helpers.',
        }]
        : [],
    ])
  }
  // Where the person of the conversation is now, for them alone, sent
  // after the conversation and never kept in it (whereabouts.ts). The turn
  // needs none of it: one that can't be read is reported, and the turn goes
  // on without it (M-37965). A directory a deploy reached before this object
  // refuses a word it no longer speaks, so even its refusal is ours.
  // The turn also reads the latest plan, the writer's app map and the
  // other threads in its rooms (operator-threads.ts).
  // The meter line, with spend as a share of the budget the turns spend,
  // the space's or a visitor's share of it, since the budget's dollars are
  // never shown (@yaks/billing/standing `share`). Without the space read,
  // the line says the figures alone (M-37965).
  let meter: Tells['meter'] = async (session, figures) => {
    let { spent, ...rest } = figures
    try {
      let work = await workFor(session)
      let [s, whose] = await Promise.all([work.space, whoseOf(work, session)])
      let b = whose.visitor ? visiting(s) : budget(s)
      let whole = whose.visitor
        ? `the share of ${s.slug}'s model budget its visitors may spend`
        : `${s.slug}'s model budget`
      return meterLine(rest, [
        `${share(b.limit - b.spent, b.limit)} of ${whole} is left this month`,
        ...spent == null
          ? []
          : [`this conversation has spent ${share(spent, b.limit)} of it`],
      ])
    } catch (e) {
      defect(e, { request: 'operator meter', session })
      return meterLine(rest)
    }
  }
  // The tasks the inputs a turn answers are news of (@yaks/session `knocks`).
  let toldOf = async (entries: readonly Bundle[]): Promise<Set<string>> => {
    let named = async (ids: unknown[], comps: string[]) => {
      let eids = [...new Set(ids.filter(Boolean).map(String))]
      return eids.length ? await g.get(eids, comps) : []
    }
    let inputs = origins([...entries], entries.length, new Map()) ?? []
    let taken = await named(inputs.map((b) => b.entity.eid), ['intake'])
    let items = await named(taken.map((b) => comp(b, 'intake')?.item), [
      'knock',
      'comment',
    ])
    let on = items.map((b) =>
      comp(b, 'knock')?.about ?? comp(b, 'comment')?.target
    )
    let comments = await named(on, ['comment'])
    return new Set(
      [...on, ...comments.map((b) => comp(b, 'comment')?.target)]
        .filter(Boolean).map(String),
    )
  }
  let turnItems: Tells['turnItems'] = async (
    { session, background, entries },
  ) => {
    reached('turn_items_start', null)
    void servingFor(session).then(({ model, provider }) => {
      let name = comp(model, 'model')?.name
      let from = comp(provider, 'provider')?.name
      if (
        typeof name == 'string' && from != MACHINE && from != MACHINE_ONLY
      ) {
        // Accounting takes the same read once it knows the final request.
        return catalogued(name)
      }
    }).catch((e) => defect(e, { request: 'operator model catalogue', session }))
    if (background) {
      let work = await workFor(session)
      let ctx = await work.ctx
      let { standingBrief } = await import('./operator-brief.ts')
      let text = await standingBrief(
        seenBy(store, {
          person: ctx.person,
          member: writes(ctx.role),
        }),
        { person: ctx.person, session },
        store.g,
        await toldOf(entries),
      )
      let why = work.held.withholds?.why
      return reached('turn_items', [
        { kind: 'instruction', text },
        ...why ? [{ kind: 'instruction' as const, text: why }] : [],
      ])
    }
    let [work, [row], asked] = await Promise.all([
      workFor(session),
      g.read(line`.entity.eid=${session}&.fields=session.topic`),
      requestAt(store, session),
    ])
    let { space, ctx, held: o } = work

    let failed = (request: string) => (e: unknown) => {
      defect(e, { request, session, space: o.space })
      return undefined
    }
    let input = entries.findLastIndex((row) =>
      kindOf(row) == 'input' && !row.notice
    )
    let plan = (current: Space) =>
      `${
        planned(current)
      } Use the latest plan and its figures when describing what ${current.slug} allows.`
    if (comp(signupNote(entries, input), 'prompt')?.source == SIGNUP_READ) {
      return reached('turn_items', [{
        kind: 'instruction',
        text: plan(await space),
      }])
    }
    let [{ locatedItem }, { nameItem }] = await Promise.all([
      import('@yaks/friends/located'),
      import('@yaks/directory/named'),
    ])
    let member = async () => {
      if (o.administrative) return true
      return writes((await ctx).role)
    }
    let whereabouts = whereaboutsOf(o.person, o.space).then((item) =>
      reached('turn_whereabouts', item)
    ).catch(failed('operator whereabouts'))
    // Their local clock and places (located.ts).
    let places = people().then((dir) =>
      locatedItem(dir, o.person, Date.now(), asked?.request?.zone)
    ).then((item) => reached('turn_places', item)).catch((e) => {
      failed('operator located')(e)
      return clockItem(undefined)
    })
    let current = reached('turn_space', await space)
    // The app map waits on the directory's read of the person's reach, the
    // slowest of a turn's context. The map this conversation was given last
    // stands in for it where the rest is ready first, while the person still
    // writes here, and the fresh one is kept for the next ask.
    let fresh = o.signup || o.content_app || topicOf(row)
      ? undefined
      : ctx.then((c) => writes(c.role) ? appMap(work) : undefined).then(
        (map) => {
          mapped(session, map)
          return reached('app_map', map)
        },
      )
    let last = maps.get(session)
    let others = Promise.all([
      whereabouts,
      places,
      member().then((m) => threadsOf(session, entries, m)).catch(
        failed('operator threads'),
      ),
      naming(o.channel, rooms) && !o.signup
        ? ctx.then(async (c) =>
          writes(c.role) ? nameItem(await people(), c.person) : undefined
        ).catch(failed('operator person name'))
        : undefined,
    ])
    let map = fresh && last != null
      ? Promise.race([
        fresh.catch((e) => {
          failed('operator app map')(e)
          return undefined
        }),
        Promise.all([ctx, others]).then(([c]) =>
          writes(c.role) ? reached('app_map_held', last) : fresh
        ),
      ])
      : fresh
    let [held, rest] = await Promise.all([map, others])
    let texts = [
      plan(current),
      // Said here, since a tool the turn does not hold is never listed: asked
      // for what it makes, the Operator says where the person can have it.
      o.withholds?.why,
      held,
      ...rest,
    ]
    return reached(
      'turn_items',
      texts.flatMap((text) =>
        text ? [{ kind: 'instruction' as const, text }] : []
      ),
    )
  }
  // A child works for the same space and person as the session that
  // started it, and is charged to that space.
  let prepareChild: Tells['prepareChild'] = async ({ parent, args }) => {
    let o = await workingOf(store, parent)
    if (!o) return {}
    // A helper looking into an odd request works as nobody with a seat,
    // with a guest's tools, and spends the share of the visitor who
    // reported it, if one did (@yaks/operator/operator-odd).
    if (args.investigate) {
      return {
        ...workingRow({
          person: investigatorOf(o.space),
          channel: 'chat',
        }),
        // Marks the helper, whose own reader is then no owner of it
        // (./operator-owner.ts), with the visitor's share where one reported.
        investigation_share: typeof args.investigate == 'string'
          ? { visitor: args.investigate }
          : {},
      }
    }
    // A helper an outside agent starts keeps what that agent withholds.
    if (args.withholds) o = { ...o, withholds: args.withholds as Withholds }
    // The person's one conversation is its parent, never the helper.
    let works = workingRow({ ...o, conversation: undefined })
    if (!args.topic) return works
    let work = await working(parent)
    let ctx = await work.ctx
    if (!writes(ctx.role)) return works
    let topic = await oracle.topic(work, String(args.topic))
    await oracle.context(work, topic)
    return {
      ...works,
      session: { persona: ORACLE, topic },
    }
  }
  let resultText: Tells['resultText'] = async (entry) => {
    let session = String(comp(entry, 'entry')?.session)
    let work = await workingOf(store, session)
    if (!work) throw new Error('Operator result has no working session')
    return outputView(
      g,
      entry,
      undefined,
      (value, source) => keepResult(g, value, source, work.person),
    )
  }
  // A turn acting for someone with no seat reads none of what a member's
  // turns brought in (`unseated`).
  let readable: Tells['readable'] = async (session) => {
    let work = await workFor(session)
    return (await work.ctx).role
      ? undefined
      : await unseated(store, session, work.held, dir(), rooms)
  }
  let promptText: Tells['promptText'] = (entry, text) => {
    let source = comp(entry, 'prompt')?.source
    if (source == RECALL_SOURCE) return recallParts(text)
    if (source == SIGNUP_READ || source == YAK_SH_READ) return []
    if (source == 'operator:reads') return readNoteParts(text)
    return [text]
  }
  // A room can change whose authority it acts with between turns.
  let instructionScope: Tells['instructionScope'] = async (session) => {
    let ctx = await (await workFor(session)).ctx
    return JSON.stringify([ctx.person, ctx.role])
  }
  // Only a session opened on a topic carries its compiled instructions.
  let instructions: Tells['instructions'] = async (session) => {
    reached('instructing', null)
    let [step, [row]] = await Promise.all([
      workFor(session),
      g.read(line`.entity.eid=${session}&.fields=session.topic`),
    ])
    let { space: at, ctx: context, held: work, apps } = step
    // Reply channels carry no personal server instructions.
    let servers = work?.signup || work?.content_app ||
        !proven(await channelAt(store, session, work))
      ? Promise.resolve('')
      : serversSay(session, step)
    servers.catch(() => {})
    let space = await at
    if (work?.signup) {
      let seen = await visible(step, space)
      return outside(space, null, seen) + '\n\n' + signup
    }
    if (work?.proposal_review) return review
    if (work?.content_app) {
      let [app] = await apps
      return app
        ? `You are assisting with ${
          app.app.title || app.app.slug
        } in ${space.slug}. Work with its content through graph tools as the person asking. Their permissions decide which rows you can see and change. For requests that need source changes, submit their request with app_propose and tell them where it went. A space owner or full editor can release code, and a configured Operator reviewer can release an approved proposal. Report what changed or what you submitted in plain words. Your reply stays in this chat and alerts nobody: when they ask to be notified, or may have left before you finish, also tell them with notification_send.`
        : 'The person’s role no longer reaches this app. Tell them to ask a space owner for access.'
    }
    let topic = topicOf(row)
    let ctx = await context
    // Someone who does not write in the space is told none of its work.
    // Its own ways in, so a number or address someone names as the
    // space's is known for its own.
    let reach = reachTold(space)
    reach.catch(() => {})
    if (!writes(ctx.role)) {
      return reached(
        'instructions',
        [
          outside(
            space,
            ctx.role,
            ctx.role ? [] : await visible(step, space),
          ),
          await reach,
          // A caller's own servers are for those with a seat here.
          ctx.role ? await servers : '',
        ].filter(
          Boolean,
        ).join('\n\n'),
      )
    }
    let [map, connected, accounts, said, ways] = await Promise.all([
      topic ? oracle.context(step, topic) : '',
      integrations(step, space),
      google(step, space),
      servers,
      reach,
    ])
    return reached(
      'instructions',
      [map, told(ctx, space), ways, connected, accounts, said].filter(
        Boolean,
      ).join('\n\n'),
    )
  }
  // Read as a turn reads it (`turnItems`), so a visit's first turn takes it
  // held rather than waiting on the person's reach, which held that turn back
  // 1.5 s (T-6437).
  let warmMap = (session: string) =>
    maps.has(session) ? undefined : workFor(session).then(async (work) => {
      if (!writes((await work.ctx).role) || maps.has(session)) return
      let read = await appMap(work)
      if (!maps.has(session)) mapped(session, read)
    }).catch((error) =>
      caught(error, { request: 'operator warm map', session })
    )
  return {
    requestItems,
    meter,
    turnItems,
    prepareChild,
    resultText,
    readable,
    promptText,
    instructionScope,
    instructions,
    warmMap,
    forget: (session) => {
      maps.delete(session)
    },
  }
}
