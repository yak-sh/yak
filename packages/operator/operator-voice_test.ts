// A call's lines as the chat draws them: each side's pieces, as GPT-Live sent
// them on a call where both talked at once, read as whole turns.
import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph/bundle'
import { namer } from '@yaks/session/conversation-data'
import { parseHTML } from 'linkedom'
import { markup } from '@yaks/html'
import { type Held, reread } from './operator-conversation.ts'
import { drawLines, lines, wire } from './operator-draw.ts'

// Recorded 2026-12-22: whether the Operator's voice said the line, and its
// pieces with where each starts and ends, in milliseconds.
let CALL: [boolean, [string, number, number][]][] = [
  [true, [[' What', 71600, 71800], [' does the', 71800, 72000], [
    ' meter do',
    72200,
    72400,
  ], ['—', 72800, 73000]]],
  [true, [[' Right.', 74000, 74200]]],
  [false, [
    [' So', 62800, 63000],
    [' uh', 64000, 64200],
    [', it', 65200, 65400],
    [' looks', 65400, 65600],
    [' like', 65600, 65800],
    [" there's", 65800, 66000],
    [' something', 66400, 66600],
    [' wrong', 66800, 67000],
    [' with', 67000, 67200],
    [' the', 67200, 67400],
    [' like', 67600, 67800],
    [' voice', 68400, 68600],
    [' audio', 68800, 69000],
    [' meter', 69400, 69600],
    ['. I', 71200, 71400],
    [" don't know", 71400, 71600],
    [" I'm", 72800, 73000],
    [' gonna go', 73000, 73200],
    [' report', 73600, 73800],
    [' Nothing', 76000, 76200],
    [' right', 76200, 76400],
    [' now,', 76600, 76800],
    [" I'm gonna", 76800, 77000],
    [' go', 77000, 77200],
    [' report', 77800, 78000],
    [' it', 78000, 78200],
    [" .It's", 78200, 78400],
    [' not', 78400, 78600],
    [' moving when', 79000, 79200],
    [' I', 79200, 79400],
    [' talk', 79600, 79800],
    [', which', 80000, 80200],
    [' it', 80200, 80400],
    [' used', 80400, 80600],
    [' to', 80800, 81000],
  ]],
  [true, [
    ['I’ll', 81200, 81400],
    [' take a', 81400, 81600],
    [' quick', 81600, 81800],
    [' look at', 81800, 82000],
    [' that', 82200, 82400],
    [' symptom.', 82400, 82600],
  ]],
  [false, [[' ', 82600, 82800], ['.Meter', 82800, 83000]]],
  [true, [
    ['I', 90000, 90200],
    [' can still', 90200, 90400],
    [' hear', 90400, 90600],
    [' you', 90800, 91000],
    [', so', 91200, 91400],
    [' your audio', 91600, 91800],
    [' is getting', 92000, 92200],
    [' through', 92600, 92800],
    [' even', 93000, 93200],
    [' though the', 93200, 93400],
    [' meter is', 93600, 93800],
    [' not', 93800, 94000],
    [' moving', 94000, 94200],
    ['.', 94200, 94400],
    [' I’ve', 94800, 95000],
    [' reported', 95000, 95200],
    [' it to', 95600, 95800],
    [' yaks', 96000, 96200],
    [' dot', 96400, 96600],
    [' app,', 96600, 96800],
    [' so you', 97000, 97200],
    [' needn', 97200, 97400],
    ['’t', 97400, 97600],
    [' file', 97600, 97800],
    [' a', 97800, 98000],
    [' separate', 98000, 98200],
    [' report', 98400, 98600],
    ['.', 98600, 98800],
  ]],
  [false, [[' ', 99200, 99400], ['Okay', 99400, 99600]]],
  [false, [[' Got', 102400, 102600], [' it', 102600, 102800], [
    '. um',
    104800,
    105000,
  ]]],
]
let rows: Bundle[] = CALL.map(([said, pieces], i) => {
  let parts = pieces.map(([text, start, end]) => ({ text, start, end }))
  return {
    entity: { eid: `l${i}` },
    entry: { session: 's', seq: i + 1 },
    content: { body: parts.map((p) => p.text).join('').trim() },
    notice: said ? { own: true } : {},
    operator_call: { call: 'c', via: 'browser', parts, ...said && { said } },
    ...said ? {} : { channel: { name: 'browser' } },
  }
})
let names = namer({})
let page = (drawn: { node: unknown }[]) =>
  drawn.map((l) => {
    let { document } = parseHTML(
      `<main>${markup(l.node as Parameters<typeof markup>[0])}</main>`,
    )
    let mine = document.querySelector('.Transcript_Bubble')
    let words = (mine ?? document.querySelector('.Transcript_Reply'))!
    return `${mine ? 'you' : 'it'}: ${words.textContent!.trim()}`
  })
let TURNS = [
  'it: What does the meter do— Right.',
  "you: So uh, it looks like there's something wrong with the like voice audio meter. I don't know I'm gonna go report Nothing right now, I'm gonna go report it. It's not moving when I talk, which it used to. Meter",
  'it: I’ll take a quick look at that symptom.',
  'it: I can still hear you, so your audio is getting through even though the meter is not moving. I’ve reported it to yaks dot app, so you needn’t file a separate report.',
  'you: Okay',
  'you: Got it. um',
]

test('a call both sides talk over reads as whole turns, each one bubble', () => {
  equal(page(lines(rows, names)), TURNS)
})

test('a page draws a turn from its lines as the conversation does', () => {
  equal(page(drawLines(wire(lines(rows, names), rows))), TURNS)
})

// A page can hold a call's lines apart: drawn before the server joined them,
// or by a step whose entries began partway through the turn.
test('a read that joins lines the page held apart into a turn leaves out none of them', () => {
  let held = (lines: Held['lines']): Held => ({
    task: 't',
    now: '',
    pending: false,
    earlier: 0,
    lines,
    beside: { tools: {}, helpers: [], offers: {} },
  })
  let apart = rows.map((b, i) => ({
    id: b.entity.eid,
    seq: i + 1,
    ...CALL[i][0] ? {} : { mine: true },
  }))
  let joined = lines(rows, names).map(({ id, of, seq, is }) => ({
    id,
    of,
    seq,
    ...is == 'theirs' ? { mine: true } : {},
  }))
  let ids = joined.map((l) => l.id)
  let read = reread(held(apart), held(joined))
  equal(read.missing, [])
  equal(read.held.lines.map((l) => l.id), ids)
  // Words no line of the read draws stay after the turn they followed.
  let own = { id: 'own', seq: 5, mine: true }
  let short = reread(
    held([...apart.slice(0, 5), own, ...apart.slice(5)]),
    held(joined),
  )
  equal(short.missing, ['own'])
  equal(
    short.held.lines.map((l) => l.id),
    ids.flatMap((id) => id == 'l2' ? [id, 'own'] : [id]),
  )
})
