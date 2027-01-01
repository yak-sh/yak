/**
 * What a person asks of their space's Operator through its store's `/api`:
 * who they are by their seat, and what they may read, send, press or search
 * there (./operator-api.ts answers it). The object says how its Operator is
 * made and its alarm kept; its Worker, how a conversation is drawn and what
 * the directory knows.
 *
 * @module
 */
import type { Said } from '@yaks/connector/person-said'
import type { Acted, Acting } from '@yaks/dashboard/updates-act'
import { type queryMemory, sharedReads } from '@yaks/durable-object'
import { managePath } from '@yaks/platform/routes'
import type { OperatorApi } from './operator-api.ts'
import type { Calling } from './operator-calling.ts'
import type { Confirming } from './operator-consent.ts'
import type { HistoryAsked } from './operator-history.ts'
import type { conversationRead } from './operator-host.ts'
import type { Inspecting } from './operator-inspect.ts'
import type { Joining } from './operator-join.ts'
import { everyoneAsked, marked, TASKS } from './operator-kernel-marks.ts'
import type { Pressing } from './operator-press.ts'
import type { Reading } from './operator-reading.ts'
import type { paintWith } from './operator-render.ts'
import type { Operator } from './operator-runtime.ts'
import { type Access, admitted, askedBy, tooLarge } from './operator-seat.ts'
import type { Sending } from './operator-send.ts'
import type { OperatorStore } from './operator-store.ts'
import type { Lent as Upkeep } from './operator-upkeep.ts'
import type { Asker } from './routes.ts'

/** When a request came, and whether it found its object asleep. */
export type Came = { arrived: number; cold: boolean }

/** What a read of the Operator needs, made without the Operator. */
export type Stored = Pick<Operator, 'store' | 'named'> & { door: OperatorApi }

/** What an object and its Worker lend the people asking. */
export type PersonLent = {
  open: () => Promise<
    Pick<Stored, 'store' | 'named'> & { door: Pick<OperatorApi, 'answer'> }
  >
  /** what a press on a card needs of the Operator, made when it is first
   * asked for */
  press: () => Promise<Pick<Operator, 'approve' | 'confirmContact'>>
  /** what the kernel's own calls work with: the Operator at work, and the way
   * to give a person words. A host with no kernel before it lends none. */
  kernel?: {
    work: () => Promise<Operator>
    give: Upkeep['give']
    /** Wait for a chat reply when the host drives the effect pool itself. */
    settle?: (operator: Operator, session: string) => Promise<void>
  }
  /** the alarm a write armed */
  armed: () => Promise<void> | undefined
  seat: (
    space: string,
    person: string,
    administrative: boolean,
  ) => Access | Promise<Access>
  /** bounds what the object's large reads hold in memory together */
  reads: ReturnType<typeof queryMemory>
  /** whether the space's chats are threads of one conversation */
  threaded: (space: string) => boolean
  draw: typeof conversationRead
  assets: Parameters<typeof paintWith>[0]
  update: (store: OperatorStore, held: Asker, acting: Acting) => Promise<Acted>
  /** the link a mention in the person's words opens */
  mentions: (person: string, space: string) => Promise<string | undefined>
  /** hears that a person's words were taken in as `turn` */
  took: (turn: string, space: string, came: Came & { awake: number }) => void
}

/** One object's door for the people asking it. */
export type PersonDoor = {
  answer: (request: Request, came: Came) => Promise<Response>
  /** the store committed: those waiting on one look again */
  stirred: () => void
}

export let personDoor = (lent: PersonLent): PersonDoor => {
  // Those waiting here on the store's commits (./operator-conversations.ts
  // `settled`).
  let waiting = new Set<() => void>()
  // Conversation reads under way, each shared by every caller asking the
  // same one meanwhile: two drawings of one large conversation at once,
  // beside the Operator's turn, overran the isolate's memory (bug b61fedd7).
  let drawing = sharedReads()
  let answer = async (request: Request, came: Came): Promise<Response> => {
    // Read here for every request, the seat was a round trip on each chat
    // page, asked only once a new incarnation had made its Operator: a
    // runtime sends a request when the code before it yields (T-149700).
    let asked = await admitted(request, {
      open: lent.open,
      seat: lent.seat,
      viewing: async (request) =>
        await (await import('./operator-api.ts')).viewing(request),
      panel: true,
    })
    if (asked.refused) return asked.refused
    let { person, spaceId, space, role, administrative, contentApp } = asked
    let read = asked.opened
    let awake = Date.now()
    let held = {
      person,
      role,
      space: spaceId,
      administrative,
      called: space.operator,
      contentApp,
      ...askedBy(request.headers, person),
    }
    let conversation = async (args: Record<string, unknown>) => {
      let { paintWith } = await import('./operator-render.ts')
      try {
        // The same read asked again while it runs (the front resends a
        // read slow to answer) shares the one under way (bug b61fedd7).
        let key = JSON.stringify([held, args])
        // It runs to its answer whoever leaves, holding its allowance until
        // then: a read freed when its caller left went on drawing beside the
        // resend that replaced it.
        return await drawing(
          key,
          () =>
            lent.reads(() =>
              lent.draw(
                read,
                held,
                args,
                lent.threaded(spaceId),
                paintWith(lent.assets),
              ), { admission: 'page' }),
          request.signal,
        )
      } catch (e) {
        return tooLarge(e)
      }
    }
    let { kernel } = lent
    let asker = {
      person,
      space: spaceId,
      contentApp,
      ...role && !contentApp && request.headers.get(TASKS) == '1' &&
          request.headers.get('x-yak-kernel') == '1'
        ? { taskSeat: role }
        : {},
      search: async (q: string) => {
        let { operatorJump } = await import('./operator-jump.ts')
        return operatorJump(read.store, space, { person, role }, q)
      },
      arming: lent.armed,
      ...marked(request.headers, !!administrative, {
        ...kernel && {
          call: async (calling: Calling) => {
            let [{ calledIn }, { chat, settled }] = await Promise.all([
              import('./operator-called.ts'),
              import('./operator-conversations.ts'),
            ])
            // A chat's words are worked by the store's own alarm, and its
            // answer read once it ends or the wait does.
            let heard = (stirred: () => void) => {
              waiting.add(stirred)
              return () => waiting.delete(stirred)
            }
            return calledIn(
              {
                store: read.store,
                work: kernel.work,
                chat: (operator, held, args) =>
                  chat(
                    operator,
                    held,
                    space,
                    args,
                    (session) =>
                      kernel.settle
                        ? kernel.settle(operator, session)
                        : settled(operator.store.g, session, { heard }),
                  ),
              },
              held,
              space,
              calling,
            )
          },
        },
        history: async (asked: HistoryAsked) => {
          let { historyIn } = await import('./operator-host.ts')
          return historyIn(read.store, held, asked)
        },
        repairs: async (ids: string[]) => {
          let { activeRepairs } = await import(
            './operator-wait.ts'
          )
          return activeRepairs(read.store.g, spaceId, ids)
        },
        send: async (sending: Sending) => {
          let { sentIn } = await import('./operator-host.ts')
          let sent = await sentIn(
            read.store,
            held,
            space,
            sending,
            lent.armed,
            lent.threaded(spaceId),
          )
          if (sent?.fresh) {
            lent.took(sent.request, spaceId, { ...came, awake })
          }
          return sent
        },
        said: async (said: Omit<Said, 'person'> & { told?: true }) => {
          let { keepSaid, keepTold, saidFrom } = await import(
            '@yaks/connector/person-said'
          )
          let words = saidFrom(person, said)
          return said.told
            ? keepTold(read.store.g, spaceId, words)
            : keepSaid(read.store.g, words)
        },
        ...kernel && {
          join: async (joining: Joining) => {
            if (joining.act == 'handover') {
              let { handOver } = await import(
                './operator-handover.ts'
              )
              await handOver(read.store, spaceId, joining.from, person)
              return {}
            }
            let { linkedTo } = await import('./operator-escalate.ts')
            await linkedTo(read.store, space, joining.from, {
              person,
              role,
              name: joining.name || 'the person',
            }, await kernel.give())
            return {}
          },
        },
      }, {
        inspect: async (asked: Inspecting) => {
          let { inspectIn } = await import('./operator-host.ts')
          return inspectIn(read, held, asked)
        },
      }),
      // Pressed on an approval's card in the person's conversation
      // (./views.ts `approvalCard`): theirs alone.
      press: async ({ approval, digest, act }: Pressing) =>
        (await lent.press()).approve(approval, digest, {
          press: act == 'approve',
          decline: act == 'decline',
          who: person,
          own: true,
        }),
      // Its contact card's form (./views.ts `contactCard`).
      confirm: async ({ contact, number, agreed, code }: Confirming) =>
        (await lent.press()).confirmContact(
          held,
          contact,
          number,
          agreed,
          code,
        ),
      update: (acting: Acting) => lent.update(read.store, held, acting),
      conversation: async ({ space: _, page, ...asked }: Reading) => {
        let at = managePath('operator', space.slug)
        // Anybody's only as the kernel asks, which audits it
        // (build-door.ts `storeReading`).
        if (page) {
          let everyone = everyoneAsked(asked.everyone, request.headers)
          return conversation({
            ...asked,
            everyone,
            at,
            ...asked.updates ? { updateCounts: true } : {},
          })
        }
        let { from, before, line, chat, app, open } = asked
        let mentions = await lent.mentions(person, spaceId)
        return conversation({
          open,
          from,
          before,
          line,
          chat,
          app,
          at,
          ...line ? {} : { data: true },
          ...mentions ? { mentions } : {},
        })
      },
    }
    return await read.door.answer(
      request,
      asker,
      administrative,
      contentApp ? 'editor' : role,
    )
  }
  return {
    answer,
    stirred: () => {
      for (let stirred of waiting) stirred()
    },
  }
}
