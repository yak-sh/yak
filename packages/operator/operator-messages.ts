// The words people can find, and where they open, in conversation search
// and in the site palette.
import { line } from '@yaks/query'
import type { Bundle } from '@yaks/graph'
import { spoken } from './operator-draw.ts'

export let MESSAGES =
  line`!prompt&!ask&!system&!call&!result&!reasoning&!tool_progress&.channel.name!=wake,subscription&.operator_channel.channel!=wake,subscription&(!notice|.output|.voice_call|.operator_call)`
export let MESSAGE_FIELDS =
  line`.fields=entry.session,entry.seq,content.body,created.at,intake.source,channel.name,channel.framing,operator_channel.channel,operator_channel.framing,voice_call.call,operator_call.call`

export let saved = (row: Bundle) => ({
  id: row.entity.eid,
  text: spoken(row, (row.content as { body: string }).body),
  at: (row.created as { at: string } | undefined)?.at,
  seq: (row.entry as { seq: number }).seq,
  session: (row.entry as { session: string }).session,
})

export let atMessage = (id: string, seq?: number, search = '') => {
  let where = new URLSearchParams(search)
  if (seq) where.set('from', String(seq - 1))
  return `${seq ? '?' + where : ''}#row-${id}`
}
