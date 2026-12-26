// What an Operator's object holds live, for a step run outside it: the pages
// watching a conversation, the phone call waiting on it, and the browsers
// people lend. What a step tells goes in the order it was told and is never
// sent twice, since the object appends a reply's words as they come. A batch
// that is lost costs a page some words until the step's own line lands.
import { answered } from '@yaks/effects/work'
import { CallError } from '@yaks/tools/errors'
import type { BrowsersLent, Said } from './operator-browser.ts'
import type { OperatorFrames } from './operator-host.ts'
import type { VoiceLine } from './operator-talk.ts'

/** Where an object answers for what it holds live. */
export let LIVE = '/live'

/** What a step tells its object. */
type Tells = {
  /** a session's step landed */
  tell: (session: string, caption?: string) => void
  /** words of a reply as they are written */
  typing: (session: string, text: string, turns?: string[]) => void
  /** a caller's words as they are recognized */
  hearing: (session: string, line: VoiceLine, text: string) => void
  /** a model's step ended */
  stepped: (session: string, willCall: boolean) => void | Promise<void>
}

/** The object's half. */
export type Live = Tells & {
  browsers: BrowsersLent & {
    /** who lends a browser through the extension now */
    lenders: () => string[]
  }
}

/** What an object lends what its steps tell. */
export type LiveHost = {
  /** what the pages watching a conversation are sent */
  frames: Pick<OperatorFrames, 'tell' | 'hearing' | 'typing'>
  browsers: Live['browsers']
  /** the phone calls waiting on a session's words */
  calls: () => Promise<{
    typed: (session: string, text: string) => unknown
    stepped: (session: string, willCall: boolean) => unknown
  }>
  /** draws a session's frame, measured apart from the step that told it */
  draw: (session: string, work: () => Promise<void>) => Promise<unknown>
  /** hears that the first words of a reply to `turn` reached a page */
  replied: (
    turn: string,
    session: string,
    frame: { at: number; ms: number; stages: string },
  ) => void
  report: (error: unknown, to: 'socket' | 'call') => void
}

/** The object's half over what it holds. A step waits on no page: only a
 * call's own `stepped` is awaited, and what fails is reported. */
export let living = (
  { frames, browsers, calls, draw, replied, report }: LiveHost,
): Live => {
  let socket = (work: Promise<unknown>) =>
    void work.catch((e) => report(e, 'socket'))
  return {
    browsers,
    tell: (session, caption) =>
      socket(draw(session, () => frames.tell(session, caption))),
    hearing: (session, line, text) =>
      socket(frames.hearing(session, line, text)),
    typing: (session, text, turns) => {
      socket(frames.typing(session, text, turns, (frame) => {
        for (let turn of turns ?? []) replied(turn, session, frame)
      }))
      void calls().then((c) => c.typed(session, text))
        .catch((e) => report(e, 'call'))
    },
    stepped: async (session, willCall) => {
      try {
        await (await calls()).stepped(session, willCall)
      } catch (e) {
        report(e, 'call')
      }
    },
  }
}

type Verb = keyof Tells
type Notice = { [V in Verb]: [V, ...Parameters<Tells[V]>] }[Verb]
type Asked = {
  notices?: Notice[]
  browser?: Parameters<BrowsersLent['ask']>
}

let VERBS = new Set<string>(
  ['tell', 'typing', 'hearing', 'stepped'] satisfies Verb[],
)

/** That path, for a host to serve to requests it trusts and to nobody else:
 * notices, a call asked of a lent browser, or else who lends one. */
export let liveDoor = async (
  live: Live,
  request: Request,
): Promise<Response> => {
  let { notices, browser } = await request.json() as Asked
  if (notices) {
    for (let [verb, ...args] of notices) {
      if (!VERBS.has(verb)) throw new Error(`no notice is called ${verb}`)
      // JSON writes an argument left out as null.
      let given = args.map((arg) => arg ?? undefined)
      void (live[verb] as (...args: unknown[]) => unknown)(...given)
    }
    return Response.json(null)
  }
  if (!browser) return Response.json(live.browsers.lenders())
  let [person, tool, args, screen] = browser
  try {
    let said = await live.browsers.ask(person, tool, args, screen ?? undefined)
    return Response.json({ said })
  } catch (error) {
    if (!(error instanceof CallError)) throw error
    return Response.json({ refused: error.message })
  }
}

/** What an object holds live, for one step outside it. Who lends a browser is
 * read once, before the step begins. `keep` holds what was told until it has
 * been delivered, and `report` hears what was not. */
export let liveOver = async (
  go: (path: string, init?: RequestInit) => Promise<Response>,
  { keep, report }: {
    keep: (work: Promise<unknown>) => void
    report: (error: unknown) => void
  },
): Promise<Tells & { browsers: BrowsersLent }> => {
  let post = async (asked: Asked) =>
    await answered(
      await go(LIVE, { method: 'POST', body: JSON.stringify(asked) }),
    )
  let lenders = new Set(await post({}) as string[])
  let waiting: Notice[] = []
  let sending = false
  // One batch at a time, each of all that was told while the last was sent.
  let send = async () => {
    while (waiting.length) {
      let notices = waiting
      waiting = []
      await post({ notices }).catch(report)
    }
    sending = false
  }
  let told = (notice: Notice) => {
    waiting.push(notice)
    if (sending) return
    sending = true
    keep(send())
  }
  return {
    tell: (...args) => told(['tell', ...args]),
    typing: (...args) => told(['typing', ...args]),
    hearing: (...args) => told(['hearing', ...args]),
    stepped: (...args) => told(['stepped', ...args]),
    browsers: {
      lends: (person) => lenders.has(person),
      ask: async (...browser) => {
        let { said, refused } = await post({ browser }) as {
          said: Said
          refused?: string
        }
        if (refused != null) throw new CallError('browser', refused)
        return said
      },
    },
  }
}
