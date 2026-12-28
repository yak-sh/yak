/** @jsxImportSource react */
// The technical session view can inspect the bundles behind a conversation
// line. A joined tool line holds both the call and its result.
import type { ReactNode } from 'react'
import type { Bundle } from '@yaks/graph'
import { block, Value } from '@yaks/ui'
import { disclosureAt, DisclosureMark, isOpen } from '@yaks/ux'
import { useInspectIo } from '../inspect.tsx'

let Event = block('div', 'SessionEvent', { Raw: Value })

let EventLine = ({ line, entry, result }: {
  line: ReactNode
  entry: Bundle
  result?: Bundle
}) => {
  let io = useInspectIo()
  let eid = disclosureAt(`session event ${entry.entity.eid}`)
  let e = io.state(eid) ?? { entity: { eid } }
  let open = isOpen(e)
  let { seq } = entry.entry as { seq?: number }
  return (
    <Event>
      <DisclosureMark
        e={e}
        onChange={(b) => io.set([b])}
        aria-label={`${open ? 'Hide' : 'Show'} raw event ${seq}`}
        data-tip='Raw event'
      >
        {seq}
      </DisclosureMark>
      {line}
      <Event.Raw as='pre' mod='json' id={`disclosure-${eid}`} hidden={!open}>
        {open && JSON.stringify(result ? [entry, result] : entry, null, 2)}
      </Event.Raw>
    </Event>
  )
}

/** The entry frame passed to the technical session's Conversation view. */
export let eventFrame = (
  line: ReactNode,
  entry: Bundle,
  result?: Bundle,
): ReactNode => <EventLine line={line} entry={entry} result={result} />
