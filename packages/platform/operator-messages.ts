// The words people can find, and where they open, in conversation search
// and in the site palette.
import { line } from '@yaks/query'
import type { Bundle } from '@yaks/graph'
import { spoken } from './operator-draw.ts'

export let MESSAGES =
  line`!prompt&!ask&!system&!call&!result&!reasoning&!tool_progress&(!notice|.output|.operator_call)`
export let MESSAGE_FIELDS =
  line`.fields=entry.session,entry.seq,content.body,created.at,intake.source,channel.name,channel.framing,operator_channel.channel,operator_channel.framing,operator_call.call`

export let saved = (row: Bundle) => ({
  id: row.entity.eid,
  text: spoken(row, (row.content as { body: string }).body),
  at: (row.created as { at: string } | undefined)?.at,
  seq: (row.entry as { seq: number }).seq,
  session: (row.entry as { session: string }).session,
})

export let excerpt = (text: string, q: string) => {
  let start = Math.max(
    0,
    text.toLowerCase().indexOf(q.toLowerCase().split(/\s+/)[0]) - 50,
  )
  return (start ? '…' : '') + text.slice(start, start + 180) +
    (text.length > start + 180 ? '…' : '')
}

export let atMessage = (id: string, seq?: number, search = '') => {
  let where = new URLSearchParams(search)
  if (seq) where.set('from', String(seq - 1))
  return `${seq ? '?' + where : ''}#row-${id}`
}
