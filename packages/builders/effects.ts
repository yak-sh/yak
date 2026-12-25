// Reconcile builders after scheduled or selected changes, and turn every tool
// output value into stable built rows. The model adapter has the same output
// contract as a code tool; it only translates an ordinary session reply.
//
// Every automatic door (opening, editing, a wake, an input change) settles a
// builder here, so a staged builder is left alone by all of them: only
// `builder build` builds it until the mark comes off, and `builder_open`
// answers that removal.

import { line } from '@yaks/query'
import type { Bundle, Comp, NamedTool, ReadTx } from '@yaks/graph'
import { Refused, Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { derivedEid, mint } from '@yaks/graph/identity'
import { type Handler, type Handlers, maintenance } from '@yaks/effects'
import type { Vocab } from '@yaks/vocab'
import { next, WAKE } from '@yaks/wake'
import { BUILD, clock, due, type Options, reconcile } from './build.ts'
import { answer, Malformed, spent } from './answer.ts'
import { textOf } from '@yaks/session'
import { adapted, modelToolEid } from './model.ts'
import { STEP, stepOf } from './agent.ts'
import { SHELL, UNSTARTED } from './shell.ts'
import { standing, standUp } from './stand.ts'
import { preserve } from './preserve.ts'
import { type Runner, toolEid } from '@yaks/tools'
import { refusalText } from '@yaks/tools/errors'

let str = (c: Comp | undefined, prop: string): string =>
  c?.[prop] == null ? '' : String(c[prop])
let comp = (b: Bundle | undefined, name: string): Comp | undefined =>
  b?.[name] as Comp | undefined
/** How many calls a build makes for one key before a cut-off fails it. A call
 * a restart cut off before anything was sent is not one of them. */
export let ASKS = 5
/** How many calls a restart may cut off unsent before the build fails: about a
 * day of waits, so a request that resets its own host is not made for ever. */
export let CUTS = 30
/** How long a cut-off build waits before each ask again, doubling to an hour.
 * A deploy rolls out over about a minute and cuts every request in flight as
 * it goes, so an ask sent at once dies in the same rollout, and deploys can
 * come a few minutes apart. */
export let AGAIN: number[] = [1, 2, 4, 8, 16, 32, 60].map((minutes) =>
  minutes * 60_000
)

let settle = async (
  eid: string,
  tx: ReadTx,
  write: Parameters<Handler>[2],
  o: Options,
  scheduled: boolean,
) => {
  for (let attempt = 0; attempt < 3; attempt++) {
    let [builder] = await tx.get([eid])
    if (!builder?.builder) return
    let kept = await preserve(tx, builder, o.vocab, o.image)
    if (kept.length) {
      await write(kept)
      let [fresh] = await tx.get([eid])
      builder = fresh
    }
    if (builder.staged) return
    let to = str(comp(builder, 'builder'), 'to')
    await standUp(tx, to, o.stand)
    if (
      scheduled && !builder.archived &&
      !due(comp(builder, 'builder'), (o.now ?? clock)())
    ) {
      if (o.vocab.comp(WAKE)) {
        await write([{
          entity: builder.entity,
          builder: { floor: comp(builder, 'builder')!.floor },
          $was: { builder: { floor: token(comp(builder, 'builder')!.floor) } },
        }, {
          entity: { eid: derivedEid(`builder floor ${eid}`) },
          wake: { at: comp(builder, 'builder')!.floor, target: eid },
        }])
      }
      return
    }
    let { writes } = await reconcile(
      tx,
      builder,
      o,
      (o.now ?? clock)(),
      scheduled,
    )
    if (!writes.length) return
    try {
      await write(writes)
      return
    } catch (err) {
      if (!(err instanceof Stale) || attempt == 2) throw err
    }
  }
}

let stir = (o: Options, scheduled: boolean): Handler => (event, tx, write) =>
  settle(event.entity.eid, tx, write, o, scheduled)

export let opening = (o: Options): Handler => stir(o, true)
export let editing = (o: Options): Handler => stir(o, false)

export let ringing = (o: Options): Handler => async (event, tx, write) => {
  let [fired] = await tx.get([event.entity.eid])
  await stir(o, true)(
    {
      ...event,
      entity: { eid: str(comp(fired, WAKE), 'target') || event.entity.eid },
    },
    tx,
    write,
  )
}

/** A model's reply becomes the same output.value a code tool would answer,
 * once the ask it answers has completed: a streamed reply is written as it
 * arrives, and only the completed ask says its text is whole. */
export let modeling = (o: Pick<Options, 'vocab' | 'now'>): Handler =>
async (
  event,
  tx,
  write,
) => {
  let [said] = await tx.get([event.entity.eid])
  if (!said) return
  // The build a model session answers and the call it waits on, while that
  // session's call is still the build's.
  let waiting = async () => {
    let [session] = await tx.get([str(comp(said, 'entry'), 'session')])
    let call = str(comp(session, 'session'), 'source')
    let [asked] = call ? await tx.get([call]) : []
    let [build] = asked
      ? await tx.get([str(comp(asked, 'call'), 'source')])
      : []
    if (!build || str(comp(build, BUILD), 'call') != call) return
    return { build, asked: asked! }
  }
  // A session that ended without an answer fails its build.
  let ending = async (reason: string) => {
    let held = await waiting()
    if (!held) return
    await write([{
      entity: held.build.entity,
      failed: { reason },
      $was: { [BUILD]: { call: token(held.asked.entity.eid) } },
    }])
  }
  // A session never asks a cut-off request again. A build asks for the same
  // work, so it asks again in a new call under the same key, after a wait
  // (AGAIN). The session has already looked for a saved or provider-held
  // answer and found none. A request a restart cut before anything was sent
  // bought nothing and counts only toward CUTS. One cut after the send may
  // have been bought; a second generation costs less than a failed build, so
  // it is asked again too, as one of the ASKS calls any interruption uses.
  if (said.ask && said.interrupted && said.failed) {
    let held = await waiting()
    if (!held) return
    let { build, asked } = held
    let restarted = (a: Bundle) => comp(a, 'interrupted')?.code == 'restart'
    let key = (comp(asked, 'call')?.args as { key?: string } | undefined)?.key
    let tries = (await tx.read(line`.call.source=${build.entity.eid}&*`))
      .filter((c) =>
        (comp(c, 'call')?.args as { key?: string } | undefined)?.key == key
      )
    let asks = await tx.read(
      line`.ask&.entry.session.session.source.call.source=${build.entity.eid}&*`,
    )
    let sources = new Map(
      (await tx.get(asks.map((a) => str(comp(a, 'entry'), 'session'))))
        .map((s) => [s?.entity.eid, str(comp(s, 'session'), 'source')]),
    )
    // The tries that bought nothing: cut by a restart, with no ask sent.
    let unsent = new Set(
      tries.map((c) => c.entity.eid).filter((call) => {
        let mine = asks.filter((a) =>
          sources.get(str(comp(a, 'entry'), 'session')) == call
        )
        return mine.some(restarted) && !mine.some((a) => a.submitted)
      }),
    )
    let free = unsent.has(asked.entity.eid)
    let n = free ? unsent.size : tries.length - unsent.size
    if (n >= (free ? CUTS : ASKS)) {
      return await ending(str(comp(said, 'failed'), 'reason'))
    }
    let again = mint()
    let { to, source, args } = comp(asked, 'call')!
    let wait = AGAIN[Math.min(n, AGAIN.length) - 1]
    let at = new Date(Date.parse((o.now ?? clock)()) + wait).toISOString()
    return await write([{
      entity: build.entity,
      [BUILD]: { call: again },
      $was: { [BUILD]: { call: token(asked.entity.eid) } },
    }, {
      entity: { eid: again },
      call: { to, source, args },
      ...asked.withholds ? { withholds: asked.withholds } : {},
      ...o.vocab.comp(WAKE) ? { [WAKE]: { at } } : {},
    }])
  }
  if (said.ask) {
    if (str(comp(said, 'attempt'), 'state') != 'completed') return
    let replies = await tx.read(
      line`.output.source=${said.entity.eid}&.order=entry.seq&*`,
    )
    let result = await adapted(tx, replies)
    if (result) await write([result])
    // An ask that completed saying nothing and calling nothing is an answer
    // too: the model spent its reply's length before it wrote a word.
    else if (
      !replies.length &&
      !(await tx.read(line`.call.source=${said.entity.eid}&.limit=1`)).length
    ) {
      await ending(
        'The model answered nothing: its reply ran out before it wrote any',
      )
    }
    return
  }
  if (
    (said.interrupted || said.failed || said.refusal || said.exception) &&
    said.entry
  ) {
    let [session] = await tx.get([str(comp(said, 'entry'), 'session')])
    // Only a turn that failed for good ends the call: a tool's refusal is
    // answered to the model, and a failed request is asked again.
    if (str(comp(session, 'session'), 'status') != 'failed') return
    // The line beside a cut-off ask repeats it: the ask itself says above
    // whether the build asks again or fails.
    let [ask] = await tx.get([str(comp(said, 'output'), 'source')])
    if (ask?.interrupted && ask.failed) return
    // A refusal's or an exception's words are the content beside it.
    await ending(
      str(comp(said, 'failed'), 'reason') ||
        refusalText(
          str(comp(said, 'refusal') ?? comp(said, 'interrupted'), 'code'),
          textOf(said),
        ) || 'Model session failed',
    )
  }
}

// A call that ended in a fault answers no outputs, so its build fails with the
// fault's words. A cut-off shell or model call is asked again instead
// (`shelling`, `modeling`).
let faulted = async (
  said: Bundle,
  call: Bundle,
  tx: ReadTx,
  write: Parameters<Handler>[2],
) => {
  let to = str(comp(call, 'call'), 'to')
  let cut = !!call.interrupted && to != toolEid(SHELL) && to != modelToolEid()
  if (!said.refusal && !said.exception && !cut) return
  let [build] = await tx.get([str(comp(call, 'call'), 'source')])
  if (str(comp(build, BUILD), 'call') != call.entity.eid || build.failed) return
  try {
    await write([{
      entity: build.entity,
      failed: {
        reason: refusalText(str(comp(said, 'refusal'), 'code'), textOf(said)) ||
          'The tool failed without saying why',
      },
      $was: { [BUILD]: { call: token(call.entity.eid) } },
    }])
  } catch (err) {
    // The build moved on to another call.
    if (!(err instanceof Stale)) throw err
  }
}

/** The output source is a call; that call's source is its stable build. */
export let answering = (vocab: Vocab): Handler => async (event, tx, write) => {
  let [said] = await tx.get([event.entity.eid])
  let source = str(comp(said, 'output'), 'source')
  let value = comp(said, 'output')?.value
  if (!source) return
  let [call] = await tx.get([source])
  if (!call?.call) return
  if (value == null) return await faulted(said, call, tx, write)
  let [build] = await tx.get([str(comp(call, 'call'), 'source')])
  if (!build?.[BUILD]) return
  let cost = spent(call, value)
  try {
    let writes = [...cost, ...await answer(tx, call, value, vocab)]
    // The agent's step this answers is done once its outputs are written.
    let [step] = await tx.get([stepOf(call.entity.eid)])
    if (step?.[STEP] && !step.completed && !step.cancelled) {
      writes.push({ entity: step.entity, completed: {} })
    }
    if (writes.length) await write(writes)
  } catch (err) {
    // A build that moved on refuses the outputs, never what the call spent.
    if (err instanceof Stale) {
      if (cost.length) await write(cost)
      return
    }
    // The caller reads the build's failure, including a store admission
    // refusal. A late answer cannot fail the replacement already underway.
    await write([
      ...cost,
      ...comp(build, BUILD)?.call == call.entity.eid
        ? [{
          entity: build.entity,
          failed: { reason: err instanceof Error ? err.message : String(err) },
          $was: { [BUILD]: { call: token(call.entity.eid) } },
        }]
        : [],
    ])
    // A model's malformed answer is the model's mistake; a code tool's is a
    // bug in its code.
    let model = str(comp(call, 'call'), 'to') == modelToolEid()
    if (err instanceof Malformed ? model : err instanceof Refused) return
    throw err
  }
}

/** A shell call a restart or deploy cut off is asked again under its key, as a
 * model call is (D-525): the same work in a new call after a wait (AGAIN), and
 * its process is found by receipt, so a run that had started resumes it. A cut
 * before its process started bought nothing (`UNSTARTED`) and counts toward
 * CUTS; any other cut counts toward ASKS. Only the build's current call asks
 * again. */
export let shelling =
  (o: Pick<Options, 'vocab' | 'now'>): Handler => async (event, tx, write) => {
    let call = event.entity.eid
    let [asked] = await tx.get([call])
    let job = comp(asked, 'call')
    if (!asked?.interrupted || !job || job.to != toolEid(SHELL)) return
    let [build] = await tx.get([str(job, 'source')])
    if (
      !build?.[BUILD] || str(comp(build, BUILD), 'call') != call || build.failed
    ) return
    let key = (job.args as { key?: string } | undefined)?.key
    let tries = (await tx.read(line`.call.source=${build.entity.eid}&*`))
      .filter(
        (c) =>
          (comp(c, 'call')?.args as { key?: string } | undefined)?.key == key,
      )
    let early = (c: Bundle | undefined) =>
      comp(c, 'interrupted')?.code == UNSTARTED
    let free = early(asked)
    let before = tries.filter((c) => early(c)).length
    let n = free ? before : tries.length - before
    let was = { [BUILD]: { call: token(call) } }
    if (n >= (free ? CUTS : ASKS)) {
      return await write([{
        entity: build.entity,
        failed: {
          reason:
            `The shell job was cut off by a restart or deploy ${n} times and did not finish`,
        },
        $was: was,
      }])
    }
    let again = mint()
    let wait = AGAIN[Math.min(n, AGAIN.length) - 1]
    let at = new Date(Date.parse((o.now ?? clock)()) + wait).toISOString()
    return await write([{
      entity: build.entity,
      [BUILD]: { call: again },
      $was: was,
    }, {
      entity: { eid: again },
      call: { to: job.to, source: job.source, args: job.args },
      ...o.vocab.comp(WAKE) ? { [WAKE]: { at } } : {},
    }])
  }

// A store's builders kept with their provenance once a release brings them.
let installing = (o: Options): Handler => async (_event, tx, write) => {
  if (!o.vocab.comp('builder')) return
  let writes: Bundle[] = []
  for (let builder of await tx.read('.builder&*')) {
    writes.push(...await preserve(tx, builder, o.vocab, o.image))
  }
  if (writes.length) await write(writes)
}

export let watches = (o: Options): Handlers => ({
  builder_open: opening(o),
  builder_edit: editing(o),
  builder_ring: ringing(o),
  builder_model_answer: modeling(o),
  builder_answer: answering(o.vocab),
  builder_shell_cut: shelling(o),
})

export let effects = (
  host: { vocab: Vocab; tools?: NamedTool[]; runner?: Runner },
  options: Omit<Options, 'vocab'> = {},
): Handlers => {
  if (options.rest && next(options.rest, Date.now()) == null) {
    console.warn(
      `@yaks/builders: invalid rest ${JSON.stringify(options.rest)}`,
    )
    return {}
  }
  let o: Options = { stand: standing(host), ...options, vocab: host.vocab }
  return { builder_install: maintenance(installing(o)), ...watches(o) }
}
