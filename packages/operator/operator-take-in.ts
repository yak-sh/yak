// Words saved at their door, given to the conversation they are for.
import { intakeFailure } from './operator-store.ts'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { Request } from './operator-receive.ts'
import type { ChannelsHost } from './operator-channels-host.ts'
import { heardFirst } from './operator-sent.ts'
import { refuse } from '@yaks/tools/arguments'
import { CONTENT_CHAT } from './operator-panel.ts'
import {
  answersGuests,
  confirmOf,
  PAGE,
  proven,
  unverifiedOf,
} from './operator-trust.ts'
import { askedOf, PROPOSAL_REVIEW, TEXTED } from './operator-arrival.ts'
import { arrivedBy } from './operator-role.ts'
import {
  chatPlatformOf,
  fromWhom,
  LETTERED,
  speakerOf,
  writerOf,
} from './operator-writers.ts'
import { line } from '@yaks/query'
import { BOOK_BUILD, type BuildSlot } from '@yaks/directory/build-queue'
import { KERNEL } from '@yaks/store/meta'
import { system } from '@yaks/fp'
import type { Operator } from './operator-runtime.ts'
import { resumed } from './operator-hearing.ts'
import {
  awayFrom,
  framings,
  FROM,
  IN_CHAT,
  UNKEPT,
} from './operator-framings.ts'
import type { Attempt } from '@yaks/effects'
import { breakTask } from './task-rows.ts'
import { HANDOFF, handoffTask } from './operator-handoff.ts'
import { holdsIn } from './operator-phoned.ts'
import { derivedEid } from '@yaks/graph/identity'
import { attachedTo } from '@yaks/blob/attachment'
import { attachedOf, keptOf } from './operator-files.ts'
import { asIs, fileText } from './operator-kept.ts'
import { replyContext, SYSTEM_CHANNELS } from './operator-source.ts'
import { recordTurn, timed, turnAt, turnsEnded } from './operator-measure.ts'
import { reached } from '@yaks/workerd/hops'
import { inputOf } from '@yaks/session/intake'
import type { Withholds } from '@yaks/model'
import { channelOf } from './operator-view.ts'

let part = <T>(b: Bundle | undefined, name: string) => b?.[name] as T

// The first top-level web request in a space is the first chance to start a
// build. Its words already stand in the Builder; only its start is scheduled.
let buildSlot = async (
  host: ChannelsHost,
  g: Graph,
  row: Bundle,
  request: Request,
) => {
  if (request.channel != 'chat' || request.app || request.resume) return
  // A request, from before words were saved as they arrive, is the older.
  let [first] = await g.read(
    line`.operator_request.channel=chat&!operator_request.app&!operator_request.resume&.order=created.at&.limit=1&.fields=operator_request,operator_arrival,failed,build_slot`,
  )
  if (!first) {
    ;[first] = await g.read(
      line`.operator_arrival.channel=chat&!operator_screen.app&!operator_arrival.resume&.order=created.at&.limit=1&.fields=operator_arrival,failed,build_slot`,
    )
  }
  if (!first || first.failed || askedOf(first)?.session) {
    return
  }
  let slot = (row.build_slot ?? first.build_slot) as BuildSlot | undefined
  if (!slot) {
    let rows = await host.meta().apply([{
      entity: { eid: request.space },
      [BOOK_BUILD]: { interval: host.env.BUILD_START_INTERVAL_MS },
    }], KERNEL)
    slot = rows.find((b) => b.entity.eid == request.space)?.build_slot as
      | BuildSlot
      | undefined
    if (!slot) throw new Error('The directory returned no build slot')
  }
  let wait = slot.at - (host.env.CLOCK ?? system).now()
  if (wait <= 0) return
  if (!row.build_slot) {
    await g.apply([{ entity: row.entity, build_slot: slot }], {
      trusted: true,
    })
  }
  return wait
}

// A group request, with whom in it the number it reached may not text
// added to those already withheld: withheld once, its answer stays the
// sender's alone, as the Operator was told when it answered.
export let heeded = async (
  host: ChannelsHost,
  g: Graph,
  request: Request,
): Promise<Request> => {
  let withheld = [
    ...new Set([
      ...request.withheld ?? [],
      ...await host.unagreed(g, request.reply_to!, request.group ?? []),
    ]),
  ]
  return withheld.length ? { ...request, withheld } : request
}

/** Takes in what a door saved, for the `operator_arrive` effect. */
export let takingIn = (
  operator: Operator,
  host: ChannelsHost,
): (row: Bundle, request: Request, attempt?: Attempt) => Promise<void> => {
  let { g } = operator.store
  let by = framings(host)
  // Words saved at their door, given to their conversation, which their item
  // keeps in the commit that takes them in.
  return async (
    row: Bundle,
    request: Request,
    attempt?: Attempt,
  ) => {
    // A break is a task the Operator starts itself, one for each app, and a
    // fixed bug takes up the task it stopped; a person's words go to their
    // conversation with it.
    let task = request.channel == 'error'
      ? breakTask(request.app ?? row.entity.eid)
      : request.channel == 'fixed'
      ? request.task
      : request.channel == HANDOFF
      ? request.task ?? handoffTask(row.entity.eid)
      : undefined
    try {
      let began = Date.now()
      let dir = host.directory()
      // A shared room routes answers through its guest. Its newest words
      // carry the speaker's identity, and guests can ask with guest tools.
      let chat = chatPlatformOf(host.chat.platforms, request)
      let person = chat ? writerOf(request) : request.person
      let access = request.channel == 'app'
        ? {
          space: await dir.at(request.space),
          role: null,
          administrative: false,
          title: null,
          email: null,
          own: false,
        }
        : await dir.seat(
          request.space,
          person,
          person == request.person && request.administrative === true,
          { caller: true },
        )
      let { space } = access
      let intake = [`at_seat;dur=${Date.now() - began}`]
      if ((!space || space.trashed) && request.channel != HANDOFF) {
        throw refuse('missing', 'That space is gone.')
      }
      if (!space || space.trashed) {
        await g.apply([{
          entity: { eid: derivedEid('operator-answer|' + row.entity.eid) },
          failed: { reason: 'That space is gone.' },
          operator_answer: {
            request: row.entity.eid,
            text: 'That space is gone.',
          },
        }], { trusted: true })
        return
      }
      // A worker's words carry no person's authority, including a request
      // queued by older code. Relay them without reading the owner's context
      // or starting a turn that could use their tools.
      if (request.channel == 'app' && space) {
        let { told } = await import('./app-operator.ts')
        await told(
          operator.store,
          request,
          row.entity.eid,
          String(part<Comp>(row, 'doc')?.body ?? ''),
          await dir.owners(space),
          (person) => operator.conversing({ person }, space),
        )
        return
      }
      let sent = await attachedTo(g, [row.entity.eid])
      request = {
        ...request,
        files: sent.get(row.entity.eid)?.map((f) => keptOf(space, f)) ??
          request.files,
      }
      let role = access.administrative ? 'owner' as const : access.role ?? null
      if (request.channel == HANDOFF && role != 'owner') {
        throw refuse('access', 'You no longer administer this space.')
      }
      let proposalReview = request.channel == PROPOSAL_REVIEW
        ? request.about
        : undefined
      let contentApp = request.channel == CONTENT_CHAT
        ? request.about
        : proposalReview
        ? String(request.context?.app ?? '')
        : undefined
      if (!role && !chat && !contentApp && !answersGuests(request)) {
        throw refuse(
          'access',
          'Only a member can ask the operator.',
        )
      }
      if (contentApp && !proposalReview) {
        if (!await host.contentAccess(space.eid, contentApp, person)) {
          throw refuse(
            'access',
            'Your role in this app no longer opens its Operator.',
          )
        }
      }
      if (
        !contentApp && role == 'owner' && !access.administrative &&
        attempt?.defer
      ) {
        let wait = await buildSlot(host, g, row, request)
        if (wait != null) return await attempt.defer(wait)
      }
      intake.push(`at_build_slot;dur=${Date.now() - began}`)
      // What the model reads as it is goes to it as it is (@yaks/operator/operator-runtime
      // `shown`); the rest goes with the words read from it, kept on its
      // attachment beside the words (@yaks/session `take`).
      let attachments = async (request: Request) => {
        if (!request.files?.length) return []
        let shown = await operator.reads(
          request.model,
          request.provider,
          { person: request.person, administrative: access.administrative },
          space,
        )
        let files = await Promise.all(
          request.files.map(async (file) =>
            asIs(shown, file) ? file : {
              ...file,
              text: file.text ?? await fileText(host, space, file),
            }
          ),
        )
        intake.push(`at_intake_files;dur=${Date.now() - began}`)
        return files
      }
      let framed = async (request: Request) => {
        // A caller who holds nothing here hears their answer on the call,
        // whatever the carriers say of their number (operator-calls.ts).
        let asGuest = request.channel == 'voice' && !role && !chat
          ? holdsIn(dir, space, person).then((held) => held == 'nothing')
          : Promise.resolve(false)
        let [marked, [subject], away, guest, door] = await Promise.all([
          request.group?.length ? heeded(host, g, request) : request,
          request.about ? g.get([request.about]) : [],
          awayFrom(host, space, request),
          asGuest,
          asGuest.then((guest) =>
            arrivedBy(
              g,
              space.eid,
              request,
              row.entity.eid,
              guest && !request.attested,
            )
          ),
        ])
        let speaker = await speakerOf(
          host,
          space,
          marked,
          writerOf(marked) == person
            ? {
              role,
              administrative: access.administrative,
              title: access.title ?? null,
            }
            : undefined,
        )
        intake.push(`at_intake_speaker;dur=${Date.now() - began}`)
        return { marked, subject, speaker, away, guest, door }
      }
      let [files, { marked, subject, speaker, away, guest, door }] =
        await Promise.all([attachments(request), framed(request)])
      request = marked
      let framing = (TEXTED.has(request.channel) ||
          LETTERED.has(request.channel)
        ? await heardFirst(
          operator.store,
          [request.address ?? ''],
          role && proven(request.channel) && !row.heard &&
            !access.administrative
            ? person
            : undefined,
        )
        : '') +
        fromWhom(
          speaker,
          replyContext(row) + away + door +
            (space?.newcomer && IN_CHAT.has(request.channel) ? UNKEPT : '') +
            (by[request.channel]?.(request, row.entity.eid, subject, guest) ??
              ''),
        )
      let body = String(part<Comp>(row, 'doc')?.body ?? '')
      if (request.channel == HANDOFF && request.task) {
        let [held] = await g.get([request.task], ['task'])
        if (!held?.task) {
          throw refuse('missing', `no operator task ${request.task}`)
        }
      }
      let resume = await resumed(
        operator.store,
        request,
        subject,
        request.channel == 'fixed' && !task,
      )
      if (request.channel == 'fixed' && !task && !resume) {
        throw refuse(
          'missing',
          'The conversation to take up again is missing.',
        )
      }
      let starting = Date.now()
      let { value: given, stages } = await timed(async () => {
        let id = request.retry ?? row.entity.eid
        let [kept] = reached(
          'admit_kept',
          await g.get([inputOf(id)], ['entry']),
        )
        let session = part<Comp | undefined>(kept, 'entry')?.session
        if (typeof session == 'string') {
          // An older request's input could go in without its session kept.
          if (!part<Comp | undefined>(row, 'operator_arrival')?.session) {
            await g.apply([{
              entity: row.entity,
              operator_arrival: { session },
            }], { trusted: true })
          }
          return { session }
        }
        let held = {
          person: request.person,
          administrative: access.administrative,
          withholds: row.withholds as Withholds | undefined,
        }
        let model = {
          channel: request.channel,
          ...request.model ? { model: request.model } : {},
          ...request.provider ? { provider: request.provider } : {},
        }
        let open = task
          ? await operator.tasking(held, space, {
            ...model,
            task,
            session: derivedEid('operator-session|' + row.entity.eid),
            // A repair taken up again names the task it stopped on.
            renews: request.channel == 'error' && !request.task,
          })
          : await operator.listening(held, space, {
            ...model,
            ...person == request.person ? { seat: role } : {},
            ...access.own && !access.administrative &&
                person == request.person &&
                (request.signup ||
                  ['chat', 'email', 'text'].includes(request.channel)) &&
                !request.app && !request.rebuild
              ? { onboarding: { email: access.email ?? null } }
              : {},
            ...request.resume &&
                (request.channel == PAGE || request.channel == 'chat' ||
                  contentApp)
              ? {
                resume: request.resume,
                ...request.channel == PAGE && request.app
                  ? { recordApp: request.app }
                  : {},
              }
              : resume
              ? { resume }
              : {},
            ...contentApp ? { contentApp, proposalReview } : {},
            // Nobody vouched that this guest is who wrote from the number
            // before, so the call is a conversation of its own.
            ...guest && !request.attested
              ? { apart: request.call ?? row.entity.eid }
              : {},
            ...request.channel == 'signup' ? { signup: request.address } : {},
            ...confirmOf(request, host.chat.platforms)
              ? { confirm: confirmOf(request, host.chat.platforms) }
              : {},
          })
        let from = FROM[request.channel]?.(request)
        let unverified = unverifiedOf(request, host.chat.platforms)
        await open.give({
          session: open.session,
          id,
          item: row.entity.eid,
          body,
          source: '',
          // Nobody asked for a break's fix, nor raised what another
          // conversation did: the Operator did. In a shared conversation, the
          // input is its speaker's.
          by: request.channel == HANDOFF
            ? request.from_space!
            : SYSTEM_CHANNELS.has(request.channel)
            ? space.eid
            : writerOf(request),
          ...from ? { from } : {},
          channel: channelOf(request.channel, framing),
          files: files.map(attachedOf),
          system: SYSTEM_CHANNELS.has(request.channel),
          with: {
            ...request.call ? { voice_call: { call: request.call } } : {},
            ...unverified ? { unverified: { number: unverified } } : {},
            ...row.heard ? { heard: {} } : {},
          },
        }, {
          files,
          said: body,
          turn: row.entity.eid,
          with: Promise.resolve([{
            entity: row.entity,
            // Its channel again, so whoever watches repairs hears one begin
            // (operator-api.ts).
            operator_arrival: {
              channel: request.channel,
              session: open.session,
            },
            // Whom the Operator was told its answer is kept from.
            ...request.withheld
              ? { operator_group: { withheld: request.withheld } }
              : {},
          }]),
        })
        reached('admit_taken', null)
        return { session: open.session }
      })
      let stored = turnAt(row)
      let turn = {
        turn: row.entity.eid,
        space: space.eid,
        session: given.session,
      }
      let fork = request.channel == 'chat' &&
        (request.threaded || request.resume)
      recordTurn(
        host.env,
        turn,
        {
          phase: 'intake context',
          at: began,
          ms: starting - began,
          stages: intake.join(', '),
        },
        {
          phase: fork ? 'conversation admission' : 'session admission',
          at: starting,
          ms: Date.now() - starting,
          ...stages ? { stages } : {},
        },
        ...Number.isFinite(stored)
          ? [{
            phase: 'wake queued turn',
            at: stored,
            ms: Math.max(0, began - stored),
          }]
          : [],
      )
    } catch (error) {
      let failure = intakeFailure(row, request, attempt, error, task)
      await g.apply(failure, { trusted: true })
      turnsEnded(host.env, [[
        { turn: row.entity.eid, space: request.space },
        turnAt(row),
      ]])
    }
  }
}
