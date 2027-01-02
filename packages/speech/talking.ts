// A call a model hears and speaks itself, asking for what it does not know.
import { system } from '@yaks/fp'
import type { Comp } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { type Around, type Call, carry, GOODBYE, plain } from './call.ts'
import type { Conversing } from './converse.ts'
import { voiceFeedback } from './feedback.ts'
import { type Fragment, Lost, sounds, type Talk, type Talked } from './mod.ts'

/** What a talking model is doing for the caller. */
export type Activity = 'listening' | 'working'

/** A call a model hears and speaks itself, asking whoever knows more. */
export type Talking = Around & {
  /** the tools it calls to `ask` and to have `notes` kept, and who its
   * answers come from, as it is told them */
  names: { ask: string; notes: string; answers: string }
  /** its stream, opened on `opens`: the call's `hello`, the model's first
   * words, said before it hears the caller (@yaks/speech `talk`) */
  talk: (told: Talked, opens: string) => Talk
  /** Raw speech for feedback on a line we carry. */
  say?: Conversing['say']
  /** its status tools beside `ask`, each answered by reading */
  looks?: { name: string; read: () => Promise<string> }[]
  /** more tools, for a larger model the talking model hands hard requests to
   * on its provider's side (`Backend`) */
  tools?: { run: (name: string, args: Comp) => Promise<string> }
  /** each line said on the call, the caller's or (`said`) the model's, for
   * their conversation, settled once it is kept there */
  note: NonNullable<Conversing['note']>
  hearing?: Talked['hearing']
  /** the model's words so far in the line it is saying, `key` the line's,
   * which its kept line (`note`) is given too */
  saying?: (text: string, key: string, start?: number) => void
  /** that someone asked for notes of the call, kept so they are written
   * once it ends */
  notes?: () => Promise<void>
  /** Pass the words heard in the browser through to its chat tools. */
  verbatim?: boolean
  /** whether it is hearing the caller or at work for them */
  activity?: (state: Activity) => void
  /** its stream was lost while the call was on */
  failed?: () => void
}

// What a talking model is given when what it asked failed, for it to tell
// the caller in its own words.
let FAILED =
  'That failed because of an error on our side, which has been reported. Tell them so in a sentence of plain words, without anything technical, and do not ask them to repeat it.'

/**
 * One call's conversation with a model that hears and speaks itself: the
 * caller's audio goes to it and its audio to them, and what it asks
 * (`names.ask`) goes to whoever answers, the answer given back for it to say.
 * An answer that comes with nothing asked, such as a helper's outcome, it says
 * as it comes. Its stream opens on the call's `hello`, the one greeting a call has: the model says it and hears the
 * caller only once it has, so a hello of theirs said over it, or the sound
 * of the line picking up, is not answered with a second.
 */
export let talking = (o: Talking): Call => {
  let pending: ((text: string) => void)[] = []
  let talker: Talk | undefined
  // On a line many share, who spoke last, whose words what is heard is kept
  // as.
  let who: string | undefined
  // What the response under way heard and said, kept in the conversation in
  // the order it was said: once the response ends, or before what it asks
  // (`all`), so the caller's words come before the request made of them. What it says of an answer is what the caller heard of it. A
  // line it said is kept once its audio has played (`due`), and the lines
  // after it wait for it, so the chat shows its words as they are heard.
  let time = o.time ?? system
  let lines: {
    text: string
    said: boolean
    key?: string
    due?: number
    parts?: Fragment[]
  }[] = []
  let kept = Promise.resolve()
  let waiting: (() => void) | undefined
  // The keys of its lines kept, whose captions are over.
  let settled = new Set<string>()
  let keep = (all = true) => {
    waiting?.()
    waiting = undefined
    let now = time.now()
    let at = all || c.over() ? -1 : lines.findIndex((l) => (l.due ?? 0) > now)
    for (let l of lines.splice(0, at < 0 ? lines.length : at)) {
      if (l.key) settled.add(l.key)
      kept = o.note(l.text, l.said, l.key, l.parts)
    }
    if (lines.length) {
      waiting = time.after(lines[0].due! - now, () => void keep(false))
    }
    return kept
  }
  // The words it is saying, captioned in the chat as the audio carrying
  // them plays: each part once what reached the line before it has played.
  let says = 0, saying: string | undefined
  let captions: (() => void)[] = []
  let caption = (text: string, start?: number) => {
    if (!o.saying) return
    let key = saying ??= `said ${++says}`
    let show = () => {
      if (!settled.has(key)) o.saying!(text, key, start)
    }
    let wait = c.ends() - time.now()
    if (wait > 0) captions.push(time.after(wait, show))
    else show()
  }
  let c = carry(
    o,
    (audio) => talker?.send(audio),
    () => talker?.spent().dollars ?? 0,
    () => {
      feedback.clear()
      keep()
      talker?.close()
    },
  )
  let generation = 0
  let speak = async (text: string, signal: AbortSignal) => {
    if (c.over()) return
    let stream = o.stream
    if (!stream || !o.say) {
      let status = talker?.say(text, o.names.answers)
      if (status) c.filled(status)
      return status
    }
    let mine = generation
    let reader = (await o.say(text, signal)).getReader()
    let noted = false
    while (true) {
      let next = await reader.read()
      if (next.done) {
        if (!noted && !signal.aborted) {
          throw new Error('Speech synthesis returned no audible feedback')
        }
        return
      }
      if (c.over() || mine != generation || signal.aborted) {
        return reader.cancel()
      }
      let audible = sounds(next.value, stream.line.format)
      c.play(next.value, false, audible)
      if (audible && !noted) {
        noted = true
        feedback.played(true)
        line(text, true)
      }
    }
  }
  let feedback = voiceFeedback(speak, c.report, time, c.ends)
  let asking = false, latest = ''
  let activity = (state: Activity) => {
    if (!c.over()) o.activity?.(state)
  }
  let working = async <T>(read: () => Promise<T>, speaking = true) => {
    activity('working')
    // A model that takes no words mid-call fills its own waits.
    let work = speaking && !talker?.wordless ? feedback.work() : undefined
    try {
      if (work) await work.ready
      return await read()
    } finally {
      if (work) await work.done()
      if (!asking) activity('listening')
    }
  }
  let line = (
    text: string,
    said: boolean,
    key?: string,
    parts?: Fragment[],
  ) => {
    lines.push({
      text,
      said,
      key,
      ...said ? { due: c.ends() } : {},
      ...parts?.length ? { parts } : {},
    })
    if (said || o.activity || o.hearing) void keep(false)
  }
  let looks = new Map((o.looks ?? []).map((l) => [l.name, l]))
  // What the caller asked, in their words, put to whoever answers: it
  // comes through `answered`.
  let ask = async (input: string) => {
    c.acked()
    asking = true
    let answer!: (text: string) => void
    let answered = new Promise<string>((resolve) => answer = resolve)
    pending.push(answer)
    try {
      await keep()
      await o.ask(input)
    } catch (error) {
      let at = pending.indexOf(answer)
      if (at >= 0) pending.splice(at, 1)
      asking = pending.length > 0
      c.report(error)
      return FAILED
    }
    return await answered
  }
  talker = o.talk({
    over: () => {
      generation++
      feedback.over()
      c.clear()
      for (let cancel of captions.splice(0)) cancel()
    },
    stopped: (ago) => {
      generation++
      c.stopped(ago)
      feedback.begin()
      activity('working')
    },
    hearing: o.hearing &&
      ((text, key, start) =>
        o.hearing!(text && who ? `${who}: ${text}` : text, key, start)),
    heard: (text, key, parts) => {
      latest = text
      line(who ? `${who}: ${text}` : text, false, key, parts)
    },
    saying: caption,
    said: (text, parts) => {
      line(text, true, saying, parts)
      saying = undefined
      captions = []
    },
    done: () => {
      void keep(false)
      if (!asking) activity('listening')
    },
    audio: (bytes) => {
      let audible = !!o.stream && sounds(bytes, o.stream.line.format)
      c.play(bytes, !asking, audible)
      if (audible) feedback.played()
    },
    plays: () => {
      c.plays(!asking)
      feedback.played()
    },
    ended: () => c.finish('ended'),
    call: (name, args, speaking) =>
      working(async () => {
        if (name == o.names.notes) {
          if (!o.notes) return `There is no tool called ${name}.`
          return await o.notes().then(
            () =>
              'Noted. Keep listening: the notes are written from what is said once the call ends.',
            (error) => {
              c.report(error)
              return FAILED
            },
          )
        }
        let look = looks.get(name)
        if (look) {
          return await look.read().catch((error) => {
            c.report(error)
            return FAILED
          })
        }
        if (name != o.names.ask) {
          if (!o.tools) return `There is no tool called ${name}.`
          return await keep().then(() => o.tools!.run(name, JSON.parse(args)))
            .catch((error) => {
              // A tool's refusal of what it was asked is its answer.
              if (error instanceof CallError) return error.message
              c.report(error)
              return FAILED
            })
        }
        let { request } = JSON.parse(args) as { request?: string }
        let input = o.verbatim && latest ? latest : String(request ?? '')
        return { text: await ask(input), from: o.names.answers }
      }, speaking !== false && name != o.names.notes),
    delegate: (request, speaking) =>
      working(async () => ({
        text: await ask(request),
        from: o.names.answers,
      }), speaking),
    lost: (why) => {
      let error = new Lost(`A call's talk stream was lost: ${why.message}`, why)
      if (!o.stream && why.code != undefined) {
        return c.finish(`close ${why.code}`, error)
      }
      c.report(error)
      try {
        if (!c.over()) o.failed?.()
      } finally {
        c.finish()
      }
    },
    refused: (why) =>
      c.report(
        new Error(`A call's talk model refused what it was sent: ${why}`),
      ),
  }, o.hello)
  c.limit(() => talker?.say(GOODBYE))
  return {
    typed: () => {},
    paused: () => {},
    answered: (text) => {
      let next = pending.shift()
      asking = pending.length > 0
      if (next) return next(plain(text))
      // Said as it comes.
      talker?.say(plain(text), o.names.answers)
    },
    waiting: () => pending.length > 0,
    ended: c.ended,
    spoke: (name) => {
      who = name
      if (!c.over()) talker?.tell(`${name} is speaking.`)
    },
    seeing: (source) => {
      if (!c.over()) talker?.see?.(source)
    },
  }
}
