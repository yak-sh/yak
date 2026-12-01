import { native as more } from './More.ts'
import { native as pairs } from './Pairs.ts'
import { native as attachments } from './Attachments.ts'
import { native as notice } from './Notice.ts'
import { native as body } from './Body.ts'
/**
 * Messages, their replies and the marks describing each entry. A message's
 * bubble stands at the right; one said by the other person in a
 * conversation between people (`Transcript_Entry-other`) at the left.
 *
 * @module
 */
import type { Sheet } from '@yaks/tui/theme'
import { createElement as h, type FunctionComponent } from 'react'
import { block, type Part } from './el.ts'
import { discord, Icon, type IconProps } from './Icon.ts'
import type { Colors, Native, Specimen } from './theme.ts'
import { Time } from './Time.ts'
import { Button } from './Button.ts'

/** Messages, their replies and the marks describing each entry. */
export let Transcript:
  & Part
  & Record<
    | 'Lines'
    | 'Row'
    | 'Bubble'
    | 'Via'
    | 'Entry'
    | 'Meta'
    | 'When'
    | 'Reply'
    | 'Activity'
    | 'Jump'
    | 'Newest'
    | 'Status'
    | 'Error',
    Part
  > = block('div', 'Transcript', {
    Lines: 'div',
    Row: 'div',
    Bubble: 'p',
    Via: 'span',
    Entry: 'div',
    Meta: 'div',
    When: Time as Part,
    Reply: 'div',
    Activity: 'div',
    Jump: 'div',
    Newest: Button,
    Status: 'p',
    Error: 'div',
  })
/** The channel a message came through, named on hover and keyboard focus. */
export let ChannelBadge: FunctionComponent<{
  of: IconProps['of']
  label: string
}> = ({ of, label }) =>
  h(
    Transcript.Via,
    { role: 'img', tabindex: 0, 'data-tip': label, 'aria-label': label },
    h(Icon, { of }),
  )

/** What this part presents. */
export let description =
  'Messages, their replies and the marks describing each entry.'
/** The same parts in a terminal. */
export let sheet = (c: Colors): Sheet => ({
  Transcript: { col: true, gap: true },
  Transcript_Lines: { col: true, gap: true },
  Transcript_Bubble: { fg: c.text, bg: c.surface, wrap: true },
  Transcript_Meta: { fg: c.muted, row: true },
  Transcript_Reply: { wrap: true },
  Transcript_Status: { fg: c.muted },
})
/** A complete example. */
export let specimens = (): Specimen[] => [
  [
    'Transcript, variants',
    h(
      Transcript,
      {},
      h(
        Transcript.Row,
        {},
        h(
          Transcript.Entry,
          { mod: 'hidden' },
          h(
            Transcript.Bubble,
            {},
            h(Transcript.Via, {}, 'By email'),
            'Earlier words',
          ),
          h(Transcript.Meta, {}, 'Yesterday'),
        ),
      ),
      h(
        Transcript.Activity,
        {},
        h(Transcript.Status, { role: 'status' }, 'Working'),
      ),
    ),
  ],
  [
    'Transcript',
    h(
      Transcript,
      {},
      h(
        Transcript.Jump,
        {},
        h(Transcript.Newest, { type: 'button', mod: 'quiet' }, 'New message'),
      ),
      h(
        Transcript.Lines,
        {},
        h(
          Transcript.Entry,
          { mod: 'theirs' },
          h(Transcript.Bubble, {}, 'Can you help?'),
          h(
            Transcript.Meta,
            {},
            h(ChannelBadge, { of: discord, label: 'By Discord · garden' }),
            h(Transcript.When, {
              at: '2026-11-06T15:42:00Z',
              now: 1794238920000,
            } as never),
          ),
        ),
        h(
          Transcript.Entry,
          { mod: 'step' },
          h(Transcript.Meta, {}, 'Read the recipes app'),
        ),
        h(Transcript.Reply, {}, 'Yes. What would you like to do?'),
        h(
          Transcript.Entry,
          { mod: 'other' },
          h(Transcript.Bubble, {}, 'Lunch at noon?'),
        ),
        h(Transcript.Error, {}, 'The recipes app did not answer.'),
      ),
    ),
  ],
]

/** The same interface on a native host. */
export let native = (c: Colors): Native => ({
  Transcript_Lines: { gap: 14, padding: 16 },
  Transcript_Bubble: {
    alignSelf: 'flex-end',
    maxWidth: '85%',
    backgroundColor: c.surface,
    borderRadius: 18,
    paddingVertical: 8,
    paddingHorizontal: 14,
    fontSize: 16,
    color: c.text,
  },
  Transcript_Via: { color: c.dim },
  Transcript_Entry: { gap: 4 },
  'Transcript_Entry-hidden': { opacity: 0.5 },
  Transcript_Meta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  Transcript_When: { fontSize: 12, color: c.dim },
  Transcript_Reply: { gap: 8, fontSize: 16, color: c.text },
  Transcript_Error: { gap: 6 },
  Transcript_Status: { fontSize: 15, color: c.muted, paddingHorizontal: 16 },
})

/** The native parts a transcript composes, without loading a stylesheet. */
export let transcriptLook = (c: Colors): Native => ({
  ...body(c),
  ...more(c),
  ...pairs(c),
  ...attachments(c),
  ...notice(c),
  ...native(c),
})
