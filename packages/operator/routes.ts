// The routes facet: what a space's kernel asks its Operator, by `/operator/*`,
// and who a request to the space's store is from. The kernel is the only
// caller of the store's routes, and says in its headers whom it asks for,
// having checked them itself.
//
// A route needs more than the store's rows: the Operator at work, the alarm a
// write arms, the directory, and the channels only its host can reach. The
// host lends those once its store is made (`Graphed.lend`), since the Operator
// is made from the store.
import type { Arrived, Filter } from '@yaks/api'
import { refuse as refusing } from '@yaks/api/refuse'
import { answering, type Passing } from '@yaks/api/routed'
import type { Host } from '@yaks/host'
import { REACH } from '@yaks/platform/names'
import { chatPath, managePath, manifestPath } from '@yaks/platform/routes'
import { BOX, type PageOptions } from './page-options.ts'
import type { Level } from '@yaks/member'
import { writer } from '@yaks/member/app-authority'
import type { Withholds } from '@yaks/model'
import type { Reads } from '@yaks/persona'
import type { Happened, Space } from '@yaks/platform/directory-types'
import type { Bundle } from '@yaks/graph'
import { refuse, rejected } from '@yaks/tools/arguments'
import type { Handoff } from './operator-handoff.ts'
import type { Across } from './operator-handoff-door.ts'
import type { ReplyChannels } from './operator-reply-door.ts'
import type { Operator } from './operator-runtime.ts'
import {
  type Access,
  admitted,
  askedBy,
  NOBODY,
  SPACE,
} from './operator-seat.ts'
import type { OperatorStore } from './operator-store.ts'
import type { Carried } from './operator-support.ts'

type Lending = { lent?: () => Lent | undefined }

/** Where a kernel asks, a request without its word reaches no route. A host
 * that lends no Operator is asked by people, whom it names itself. */
export let filter =
  (_host?: unknown, { lent }: Lending = {}): Filter => (request) => {
    if (lent && request.headers.get('x-yak-kernel') != '1') {
      throw rejected(403, NOBODY)
    }
  }

/** Whom the kernel says it asks for: where none asks, the host says who. */
export let arrived =
  (_host?: unknown, { lent }: Lending = {}): Arrived => (request) =>
    lent ? writer(request) : undefined

/** A person let in by their seat, as the Operator is asked by them. */
export type Asker = {
  person: string
  space: string
  role: Level | null
  administrative?: boolean
  called?: string
  contentApp?: string
  actor?: string
  withholds?: Withholds
}

type Args = Record<string, unknown>

/** What the host of a space's store lends its routes. */
export type Lent = {
  store: OperatorStore
  /** the Operator at work, made when it is first asked for */
  work: () => Promise<Pick<Operator, 'store' | 'approve'>>
  /** the alarm a write armed, kept before the write is answered */
  armed: () => Promise<void> | undefined
  /** the space, or null where it is gone */
  at: (space: string) => Promise<Space | null>
  seat: (
    space: string,
    person: string,
    administrative: boolean,
  ) => Access | Promise<Access>
  /** how another space's Operator is reached */
  across: () => Promise<Across>
  /** the persona every Operator's is worn on */
  bases: () => Promise<Reads>
  /** the directory's copy of an Operator's name */
  copy: (entities: Bundle[]) => Promise<unknown>
  channels: (space: string) => ReplyChannels
  /** whether a channel's door takes its words in itself (`heard`) */
  takes: (channel: string) => Promise<boolean>
  /** whether the space's chats are threads of one conversation */
  threaded: (space: string) => boolean
  heard: (held: Asker, space: Space, args: Args) => Promise<Response>
  tell: (space: string, event: Happened) => Promise<void>
  support: (
    space: string,
    answer: Carried,
  ) => Promise<{ session: string | null }>
  chat: (space: Space, person: string, args: Args) => Promise<Response>
  /** a call's audio, by the ticket the kernel opened */
  call: (space: Space, ticket: Args) => Promise<Response>
  /** a call on a speech provider's own line */
  carried: (space: Space, ticket: Args) => Promise<Response>
  /** a call from a browser */
  voice: (space: Space, person: string, request: Request) => Promise<Response>
  /** hears that `request` was taken in as `turn` */
  took?: (request: Request, turn: string, space: string) => void
}

type Asked = { request: Request; lent: Lent; space: string }
type Answer = (asked: Asked) => unknown

let bodyOf = <T = Args>(request: Request) => request.json() as Promise<T>

let ticketOf = (request: Request): Args =>
  JSON.parse(request.headers.get('x-yak-call') ?? '{}')

let standing = async (lent: Lent, eid: string) => {
  let space = await lent.at(eid)
  if (!space) throw refuse('missing', 'that space is gone')
  return space
}

// The answer to a write, once the alarm it armed is kept.
let armed = async <T>(lent: Lent, answer: T) => {
  await lent.armed()
  return answer
}

// Work another space's Operator hands this one, its report, or an overview.
let handoff: Answer = async ({ request, lent, space }) => {
  let { kind, ...message } = await bodyOf<Handoff & { kind: string }>(request)
  let { store } = lent
  let across = await lent.across()
  if (kind == 'overview') {
    let { acceptOverview } = await import('./operator-staff.ts')
    return acceptOverview(across, store, space, message)
  }
  let { acceptHandoff, acceptHandoffReport } = await import(
    './operator-handoff-door.ts'
  )
  if (kind == 'request') {
    let id = await acceptHandoff(across, store, space, message)
    return armed(lent, Response.json({ request: id }, { status: 202 }))
  }
  if (kind == 'report') {
    await acceptHandoffReport(across, store, space, message)
    return armed(lent, { ok: true })
  }
  throw refuse('arguments', 'Choose a handoff request, report or overview.')
}

// Words from someone who holds no writer's seat, a reply to the Operator's
// letter or text, and a number's own signals.
let reply: Answer = async ({ request, lent, space }) => {
  let { operatorReply } = await import('./operator-reply-door.ts')
  return operatorReply(
    lent.store,
    lent.channels(space),
    space,
    new URL(request.url).pathname,
    await bodyOf(request),
    lent.armed,
    request.headers.get('x-yak-person'),
  )
}

// What the kernel asks at its own word, of no person's seat.
let kernels: Record<string, Answer> = {
  handoff,
  inbound: reply,
  control: reply,
  signup: reply,
  guest: reply,
  letter: reply,
  replied: reply,
  'proposal-review': async ({ request, lent, space }) => {
    let { proposalIntake } = await import('./operator-proposal.ts')
    let { store, armed } = lent
    return proposalIntake({ store }, space, await bodyOf(request), armed)
  },
  // What happened in the space, for its Operator to weigh.
  tell: async ({ request, lent, space }) => {
    await lent.tell(space, await bodyOf<Happened>(request))
    return armed(lent, { ok: true })
  },
  // An answer to feedback someone here filed.
  support: async ({ request, lent, space }) =>
    armed(lent, await lent.support(space, await bodyOf<Carried>(request))),
  call: async ({ request, lent, space }) =>
    lent.call(await standing(lent, space), ticketOf(request)),
  // A message heard on a chat platform, from a person here or a guest the
  // kernel already told apart.
  chat: async ({ request, lent, space }) => {
    let person = request.headers.get('x-yak-person')
    if (!person) throw rejected(403, NOBODY)
    let at = await standing(lent, space)
    return armed(lent, await lent.chat(at, person, await bodyOf(request)))
  },
  // A button pressed on one of the Operator's messages in a chat room,
  // answered for the presser alone.
  press: async ({ request, lent }) => {
    let { pressAnswer } = await import('./operator-private.ts')
    let { store, approve } = await lent.work()
    return armed(
      lent,
      await pressAnswer(store, approve, await bodyOf(request) as never),
    )
  },
  // A link approving one act, opened or pressed, and who is signed in.
  approval: async ({ request, lent }) => {
    let { approval, digest, press, decline, who } = await bodyOf<{
      approval: string
      digest: string
      press?: boolean
      decline?: boolean
      who?: string | null
    }>(request)
    let { approve } = await lent.work()
    return armed(lent, await approve(approval, digest, { press, decline, who }))
  },
  // A conversation a fixed yaks.app bug stopped, taken up again.
  rerun: async ({ request, lent, space }) => {
    let { rerun } = await import('./operator-rerun.ts')
    let requests = await rerun(
      lent.store,
      space,
      await bodyOf(request) as never,
    )
    return armed(lent, { requests })
  },
}

type Seated = Asked & { held: Asker; at: Space }

// What is asked for a person, who is let in by their seat in the space.
let seated: Record<string, (asked: Seated) => unknown> = {
  receive: async ({ request, lent, space, held, at }) => {
    let { operatorRequest } = await import('./operator-host.ts')
    let args = await bodyOf(request)
    let taken = await operatorRequest(
      lent,
      held,
      '/operator/receive',
      args,
      lent.armed,
      lent.threaded(space),
      lent.takes,
    )
    if (!taken) return lent.heard(held, at, args)
    let id = (args.options as { id?: string } | undefined)?.id
    if (id && taken.status == 202) lent.took?.(request, id, space)
    return taken
  },
  settings: async ({ request, lent, held, at }) => {
    let { setting } = await import('./operator-persona.ts')
    let { set } = await bodyOf<{ set?: Parameters<typeof setting>[4] }>(request)
    let { store: { g }, copy } = lent
    return setting(g, await lent.bases(), at, held.person, set, copy)
  },
  voice: ({ request, lent, held, at }) => {
    if (request.headers.get('upgrade')?.toLowerCase() != 'websocket') {
      return Response.json({
        error: 'Refused',
        message: 'Voice calls use a WebSocket.',
      }, { status: 426 })
    }
    return lent.voice(at, held.person, request)
  },
  carried: ({ request, lent, at }) => lent.carried(at, ticketOf(request)),
}

let letIn =
  (name: string, answer: (asked: Seated) => unknown): Answer =>
  async (
    asked,
  ) => {
    let { request, lent } = asked
    let who = await admitted(request, {
      open: () => Promise.resolve(lent.store),
      seat: lent.seat,
      viewing: () => false,
      panel: name == 'receive',
    })
    if (who.refused) return who.refused
    let { person, role, administrative, contentApp, space: at } = who
    let held = {
      person,
      role,
      space: asked.space,
      administrative,
      called: at.operator,
      contentApp,
      ...askedBy(request.headers, person),
    }
    return answer({ ...asked, held, at })
  }

// The conversation's page on a host of the person's own (./page-door.ts),
// loaded once somebody opens it: a store a kernel asks never draws one.
let paged = (host: Host, options: PageOptions = {}): Passing[] => {
  if (!host.config?.person) return []
  let door: Promise<Passing[]> | undefined
  let slug = options.slug ?? BOX
  let at = managePath('operator', slug)
  return [
    chatPath(slug),
    chatPath(slug) + '/*',
    manifestPath(slug),
    at,
    at + '/*',
    REACH + '/*',
  ].map((path) => ({
    method: '*',
    path,
    handle: async (request) =>
      answering(
        await (door ??= import('./page-door.ts').then((m) =>
          m.pageDoor(host, options)
        )),
        request,
      ),
  }))
}

/** `/operator/<name>`, each answering the kernel for the space it names. */
export let routes = (
  host: Host,
  options: Lending & { page?: PageOptions } = {},
): Passing[] =>
  !options.lent ? paged(host, options.page) : [
    ...Object.entries(kernels),
    ...Object.entries(seated).map(([name, answer]) =>
      [name, letIn(name, answer)] as const
    ),
  ].map(([name, answer]) => ({
    // A call's audio is a socket, which opens as a GET.
    method: name == 'call' || name == 'voice' ? '*' : 'POST',
    path: `/operator/${name}`,
    handle: async (request) => {
      try {
        let space = request.headers.get(SPACE)
        if (!space) throw rejected(403, NOBODY)
        let lent = options.lent?.()
        if (!lent) throw new Error('This store was lent no Operator')
        let answered = await answer({ request, lent, space })
        return answered instanceof Response ? answered : Response.json(answered)
      } catch (error) {
        return refusing(error, request)
      }
    },
  }))
