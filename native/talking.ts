// What the phone holds of one conversation: the web page's own model of it
// (@yaks/operator/operator-conversation), over entries kept in memory. The
// drawing (operator.tsx) draws it with the page's `Talk`.
import type { Bundle } from '@yaks/graph'
import { conversed, conversingOf, TAKE } from '@yaks/ux/conversation'
import {
  heard,
  type Held,
  type Kept,
  prior,
  readerAt,
  reread,
  type Stepped,
  stepped,
  type TalkRead,
} from '@yaks/operator/operator-conversation'
import { type Lines, standsFor } from '@yaks/operator/operator-draw'
import type { Read, Reading } from '@yaks/operator/operator-reading'
import type { Node } from '@yaks/native/paint'

export let talking = () => {
  let held: Held | null = null
  let rows = new Map<string, Bundle>()
  let hear = new Set<() => void>()
  // The lines a lazy fold was opened in, whose entries a read leaves out.
  let unfolded = new Set<string>()
  let tell = () => {
    for (let f of hear) f()
  }
  let ent = (eid: string) => rows.get(eid)
  let keep = (bundles: Bundle[]) => {
    for (let b of bundles) {
      rows.set(b.entity.eid, { ...rows.get(b.entity.eid), ...b })
    }
  }
  let settled = () => held?.lines.filter((l) => !l.live && !l.transient) ?? []
  let reader = (): Bundle => {
    let eid = readerAt(held?.task ?? '')
    return ent(eid) ?? { entity: { eid } }
  }
  let take = () => conversingOf(reader()).take ?? TAKE
  return {
    held: () => held,
    ent,
    reader,
    on: (f: () => void) => (hear.add(f), () => void hear.delete(f)),
    read: ({ entries, ...read }: TalkRead) => {
      keep(entries)
      held = reread(held, read).held
      tell()
    },
    step: (step: Stepped) => {
      if (!held || !step.lines) return
      keep(step.lines.entries)
      held = stepped(held, step)
      tell()
    },
    /** Its earlier lines, read before `before`. */
    prior: ({ entries, ...read }: TalkRead, before: number) => {
      if (!held) return
      keep(entries)
      held = prior(held, read, String(before))
      tell()
    },
    /** One line's entries, read. */
    opened: (lines: Lines) => {
      if (!held) return
      keep(lines.entries)
      for (let l of lines.lines) unfolded.add(l.id)
      held = heard(held, lines)
      tell()
    },
    /** What the drawing emits: a fold opened or closed. */
    change: (b: Bundle) => {
      keep([b])
      tell()
    },
    /** Draw more of its earlier lines. */
    more: () => {
      if (!held) return
      let { more, earlier } = held
      if (settled().length <= take() && !more && !earlier) return
      keep([conversed(reader(), { take: take() + TAKE })])
      tell()
    },
    /** The sequence to read its earlier lines before, where it is to draw more
     * than it holds and the store has them. */
    wants: (): number | undefined => {
      let start = held?.back ?? held?.from
      return held && start != null && (held.more || held.earlier) &&
          take() > settled().length
        ? Number(start) + 1
        : undefined
    },
    /** A lazy fold of the line `id` was opened: what it holds is to be read. */
    unfold: (id: string) => {
      unfolded.add(id)
      tell()
    },
    /** The lines with a fold opened whose entries are still to be read. */
    closed: (): Kept[] =>
      held?.lines.filter((l) => !l.uses && unfolded.has(l.id)) ?? [],
    /** The line that draws the entry `id`. */
    line: (id: string) => held?.lines.find((l) => standsFor(l)(id)),
  }
}
export type Talking = ReturnType<typeof talking>

/** Reads what the conversation is to draw and does not hold: its earlier
 * lines, and the entries of a line the server drew once a lazy fold in it is
 * opened. Call it whenever the conversation changed; what failed is asked again
 * then. */
export let filling = (
  talk: Talking,
  ask: (asked: Pick<Reading, 'before' | 'line'>) => Promise<Read>,
  fail: (e: Error) => void,
) => {
  let asked = new Set<string>()
  let once = async (key: string, read: () => Promise<void>) => {
    if (asked.has(key)) return
    asked.add(key)
    try {
      await read()
    } catch (e) {
      asked.delete(key)
      fail(e as Error)
    }
  }
  return () => {
    let start = talk.wants()
    if (start != null) {
      let key = `before ${start}`
      once(key, async () => {
        let { read } = await ask({ before: start })
        // A read again moved where its lines begin: ask from there instead.
        if (talk.wants() != start) return void asked.delete(key)
        if (read) talk.prior(read, start)
      })
    }
    for (let { id, before } of talk.closed()) {
      let key = `line ${id}`
      once(key, async () => {
        let { lines } = await ask({
          line: id,
          ...before ? { before: Number(before) } : {},
        })
        if (!lines?.lines.some((l) => standsFor(l)(id))) {
          throw new Error('This could not be opened.')
        }
        asked.delete(key)
        talk.opened(lines)
      })
    }
  }
}

let kids = (n?: Node): Node[] => n?.kind == 'box' ? n.children : []

/** The rows a painted conversation holds (the root, the drawing's `main`, then
 * `Talk`), newest first, as the list draws them from its foot: each line, then
 * what stands under the lines (work under way, what the conversation is doing
 * now). A drawing that threw is the one notice saying so. */
export let rowsOf = (painted: Node | null): Node[] => {
  if (painted?.kind == 'web') return [painted]
  let [main] = kids(painted ?? undefined)
  let [talk] = kids(main)
  let [lines, ...under] = kids(talk)
  return [
    ...kids(lines),
    ...under.filter((n) => n.kind != 'box' || kids(n).length),
  ]
    .reverse()
}
