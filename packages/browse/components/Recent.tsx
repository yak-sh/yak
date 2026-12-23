/** @jsxImportSource react */
// Recent shows work records, not session entries or the pages someone opened.
import { Rows, Section } from '@yaks/ui'
import { Answer } from '@yaks/ux'
import { ent } from '../live.ts'
import { answeredOf, refusalOf, retryOf } from './answered.ts'
import { Entity } from './Entity.tsx'
import { useFilteredQuery } from './Filter.tsx'
import { useDerived } from './read.ts'
import { useQueryResult } from './useQuery.ts'
import type { Ent } from '../types.ts'

let LIMIT = 50
let touch = (e: Ent) => e.updated?.at ?? e.created?.at ?? ''
let newest = (a: Ent, b: Ent) => touch(b).localeCompare(touch(a))

export let Recent = ({ eid, query }: { eid: string; query: string }) => {
  let line = useFilteredQuery(eid, query)
  // The latest n from each disjoint set suffice for the latest n overall.
  // Each set can walk its own timestamp index without sorting the whole graph.
  let edits = useQueryResult(
    `${line}&.updated.at&.order=-updated.at&.limit=${LIMIT}`,
    true,
    true,
  )
  let births = useQueryResult(
    `${line}&!updated&.created.at&.order=-created.at&.limit=${LIMIT}`,
    true,
    true,
  )
  let subscription = refusalOf(births.subscription)
    ? births.subscription
    : edits.subscription
  let ready = edits.ready && births.ready
  let rows = useDerived(() =>
    [...new Set([...edits.eids, ...births.eids])]
      .map(ent).sort(newest).slice(0, LIMIT), [edits.eids, births.eids])
  return (
    <>
      <Section>
        <Section.Sub>
          Recently created or edited tasks, designs, decisions, and letters.
        </Section.Sub>
      </Section>
      <Rows mod='ruled' aria-busy={!ready}>
        <Answer
          answered={answeredOf(ready ? rows : [], { ready, subscription })}
          empty='No recent work.'
          failed='Recent work could not load.'
          retry={retryOf(subscription)}
        >
          {(items) =>
            items.map((e) => (
              <Rows.Item key={e.eid}>
                <Entity eid={e.eid} view='Feed.List.Tile' />
              </Rows.Item>
            ))}
        </Answer>
      </Rows>
    </>
  )
}
