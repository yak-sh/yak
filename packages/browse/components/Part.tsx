/** @jsxImportSource react */
// A reply's part (@yaks/markdown's `show` block) drawn in place from the graph
// this page reads: an entity by its id, or a query's rows, each through
// browse's `Entity` as `Conversation.Part` unless the part names a view. A part
// holds its rows while it is on screen. What the page cannot draw (an unstored
// bundle, an app's query, a query it cannot read) is its words.
import { createContext, type ReactNode, useContext, useMemo } from 'react'
import { entire } from '@yaks/client/named'
import type { Part as Spec } from '@yaks/markdown'
import { Body, Notice, Rows } from '@yaks/ui'
import { Answer, Ux } from '@yaks/ux'
import {
  ent,
  entityRead,
  findEid,
  queryEids,
  querySubscription,
  ROW,
  row,
  useHold,
} from '../live.ts'
import { orderOf, parseQuery, resolveRefs, windowOf } from '../query.ts'
import { answeredOf, retryOf } from './answered.ts'
import { Entity } from './Entity.tsx'
import { showParts } from './Markdown.tsx'
import { useDerived } from './read.ts'
import { resolve } from './registry.ts'
import { served } from './served.ts'

let VIEW = 'Conversation.Part'

// How many rows a part lists when its query names no limit of its own.
let MOST = 20

// A view nothing draws this entity as would fall to its stored JSON, so such a
// part is its words.
let Drawn = (
  { eid, view, said }: { eid: string; view: string; said: ReactNode },
) => {
  let drawn = useDerived(() => {
    let found = resolve(ent(eid), view).view
    return view == found || view.endsWith('.' + found)
  }, [eid, view])
  return drawn ? <Entity eid={eid} view={view} /> : said
}

// A part drawn as a view with prose in it could show itself again.
let Inside = createContext(false)

// The entity an id names, once the page holds it; one it cannot read draws
// nothing.
let Named = (
  { id, view, said }: { id: string; view: string; said: ReactNode },
) => {
  useHold({ entity: id, fields: ROW })
  let eid = useDerived(() => {
    // wakes this read when the subscription answers
    entityRead(id, ROW)
    let eid = findEid(id)
    return eid && row(eid).value ? eid : undefined
  }, [id])
  return eid ? <Drawn eid={eid} view={view} said={said} /> : null
}

// The line a part asks, its newest MOST rows where it says neither how many
// nor in what order, so a broad query never streams its whole membership.
let readable = (said: string) => {
  try {
    let asked = parseQuery(said)
    let most = windowOf(asked).limit == null ? MOST : undefined
    let line = [
      said,
      most && !orderOf(asked) && '.order=-created.at',
      most && `.limit=${most}`,
    ].filter(Boolean).join('&')
    return {
      line,
      most,
      preds: resolveRefs(parseQuery(line), findEid),
    }
  } catch {
    return undefined
  }
}

let Listed = (
  { query, view, said }: { query: string; view: string; said: ReactNode },
) => {
  let asked = useMemo(() => readable(query), [query])
  let preds = asked?.preds, line = asked?.line
  // typed: a line the server refuses is the writer's words, not a failure here
  useHold(preds && { query: preds, source: line, typed: true })
  let read = useDerived(() => {
    if (!preds) return undefined
    let subscription = querySubscription(preds, line)
    return {
      eids: queryEids(preds).value,
      subscription,
      ready: !subscription || subscription.state.status == 'ready',
    }
  }, [preds])
  if (!read || read.subscription?.state.status == 'failed') return said
  return (
    <Answer<string>
      answered={answeredOf(read.eids, read)}
      retry={retryOf(read.subscription)}
      empty='Nothing here.'
    >
      {(eids: string[]) => (
        <>
          <Rows>
            {eids.map((eid) => (
              <Rows.Item key={eid}>
                <Drawn eid={eid} view={view} said={said} />
              </Rows.Item>
            ))}
          </Rows>
          {asked?.most && eids.length >= asked.most
            ? <Notice>The list stops at {asked.most}.</Notice>
            : null}
        </>
      )}
    </Answer>
  )
}

let words = (part: Spec) =>
  'id' in part
    ? part.id
    : 'query' in part
    ? part.app ? `${part.app}: ${part.query}` : part.query
    : part.name ?? (Object.keys(part.bundle).join(' ') || 'part')

let Part = ({ part }: { part: Spec }) => {
  let inside = useContext(Inside)
  let said = <code>{words(part)}</code>
  let view = part.view ?? VIEW
  // spaced as the paragraphs around it are
  return (
    <Body.Paragraph as='div'>
      <Ux host={served()}>
        <Inside.Provider value>
          {inside || 'bundle' in part || 'app' in part && part.app
            ? said
            : 'id' in part
            ? <Named key={part.id} id={part.id} view={view} said={said} />
            : <Listed query={entire(part.query)} view={view} said={said} />}
        </Inside.Provider>
      </Ux>
    </Body.Paragraph>
  )
}

showParts((part) => <Part part={part} />)
