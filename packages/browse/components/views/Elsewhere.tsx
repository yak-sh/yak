/** @jsxImportSource react */
// The rows of a board that other graphs hold (`board{hosts}`), listed among
// this graph's own as `board_read` lists them. They are asked through this
// box (@yaks/project/routes), never held in the page's cache: each names its
// home and opens there, and nothing here writes to it.
import { useEffect, useMemo, useState } from 'react'
import type { Bundle, Comp } from '@yaks/graph'
import { idOf } from '@yaks/id'
import { matcher } from '@yaks/match'
import { type BoardHost, homeName, merged } from '@yaks/project/board'
import type { Hosted } from '@yaks/project/routes'
import { homeOf } from '@yaks/reach/home'
import { movedTo } from '@yaks/reach/moved'
import { Id, Notice, Rows } from '@yaks/ui'
import { failure } from '../../failure.ts'
import { base } from '../../live.ts'
import { type Ent, statusOf, vocab } from '../../types.ts'
import { Dot } from '../Dot.tsx'
import { TileFrame } from '../Tile.tsx'

/** What a board's other graphs answered, and the hosts it names. `answer` is
 * absent while the first ask is out, and null where this box did not answer. */
export type Away = { hosts: BoardHost[]; answer?: Hosted | null }

/** A board's other graphs, asked when its list opens and again when the page
 * comes back into view. The box keeps each answer a while, so neither wakes a
 * host more than that. */
export let useHosted = (e: Ent): Away | undefined => {
  let hosts = ((e.board as { hosts?: unknown } | undefined)?.hosts ??
    []) as BoardHost[]
  let asked = hosts.length
    ? `${e.eid} ${JSON.stringify([e.board?.query, hosts])}`
    : ''
  let [got, setGot] = useState<{ asked: string; answer: Hosted | null }>()
  useEffect(() => {
    if (!asked) return
    let gone = false
    let ask = async () => {
      let answer: Hosted | null = null
      try {
        let res = await fetch(`${base()}/board/hosts?board=${e.eid}`)
        if (!res.ok) throw new Error(`/board/hosts answered ${res.status}`)
        answer = await res.json()
      } catch (error) {
        failure(error, 'board hosts')
      }
      if (!gone) setGot({ asked, answer })
    }
    let page = globalThis.document
    let back = () => page.visibilityState == 'visible' && ask()
    ask()
    page?.addEventListener('visibilitychange', back)
    return () => {
      gone = true
      page?.removeEventListener('visibilitychange', back)
    }
  }, [asked])
  return useMemo(
    () =>
      asked
        ? { hosts, ...got?.asked == asked && { answer: got.answer } }
        : undefined,
    [asked, got],
  )
}

// The other graphs' rows that pass the title bar's filter, which this graph's
// search cannot read for them.
let passing = (line: string, rows: Bundle[]): Bundle[] => {
  if (!line.trim()) return rows
  try {
    return matcher(line, vocab)(rows)
  } catch {
    return []
  }
}

/** This graph's rows (`eids`, a window of them) and the other graphs' as one
 * list. While this graph holds more (`growing`), a row that sorts past the
 * window waits for it, and is counted in `held`, so loading more only ever adds
 * below. */
export let beside = (
  query: string,
  filter: string,
  eids: string[],
  away: Away | undefined,
  growing: boolean,
  read: (eid: string) => Bundle | undefined,
): { listed: (string | Bundle)[]; held: number } => {
  let lists = away?.answer?.lists.map((rows) => passing(filter, rows))
  if (!lists?.some((rows) => rows.length)) return { listed: eids, held: 0 }
  let here = eids.map((eid) => read(eid) ?? { entity: { eid } })
  let all = merged(query, [here, ...lists])
  let end = growing && here.length
    ? all.indexOf(here[here.length - 1]) + 1
    : all.length
  return {
    listed: all.slice(0, end).map((b) => homeOf(b) ? b : b.entity.eid),
    held: all.length - end,
  }
}

/** One line naming what is missing from the list, or nothing. */
export let Unanswered = ({ away: { hosts, answer } }: { away: Away }) => {
  if (answer === undefined) return null
  let silent = answer ? answer.silent : hosts.map(homeName)
  let named = silent.slice(0, 3).join(', ') +
    (silent.length > 3 ? ` and ${silent.length - 3} more` : '')
  return (
    <>
      {silent.length > 0 && (
        <Notice role='status'>
          No answer from {named}. Tasks there are missing from this list.
        </Notice>
      )}
      {!!answer?.more.length && (
        <Notice role='status'>
          More tasks than shown are on {answer.more.join(', ')}.
        </Notice>
      )}
    </>
  )
}

/** A row another graph holds: what it says, and its id there, opening it
 * there. */
export let Elsewhere = ({ b, away }: { b: Bundle; away: Away }) => {
  let home = homeOf(b)!
  let at = away.hosts.find((h) => homeName(h) == home)
  let space = at?.args?.space
  let id = idOf()(b.entity)
  // A yaks.app space's task opens on its Tasks page, as a moved one does.
  let to = typeof space == 'string'
    ? movedTo({
      entity: b.entity,
      moved: { host: at!.host, space, num: b.entity.num },
    })
    : undefined
  return (
    <Rows.Item>
      <Rows.Link
        href={to?.href ??
          `${/^https?:/.test(home) ? home : `https://${home}`}/${id}`}
      >
        <TileFrame mod={['task', 'dense']}>
          <Dot status={statusOf(b as unknown as Record<string, unknown>)} />
          <TileFrame.Title>
            {String((b.doc as Comp | undefined)?.title ?? '')}
          </TileFrame.Title>
          <TileFrame.Meta>
            <Id>{id}@{home}</Id>
          </TileFrame.Meta>
        </TileFrame>
      </Rows.Link>
    </Rows.Item>
  )
}
