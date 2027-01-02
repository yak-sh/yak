import { More, native as more } from './More.ts'
import { native as pairs } from './Pairs.ts'
import { Attachments, native as attachments, PageMark } from './Attachments.ts'
import { native as notice } from './Notice.ts'
import { Body, native as body } from './Body.ts'
/**
 * Messages, their replies and the marks describing each entry. A message's
 * bubble stands at the right; one said by the other person in a
 * conversation between people (`Transcript_Entry-other`) at the left.
 * History fills the space above a composer and scrolls from the oldest
 * line to the newest. Use its flow variant when the surrounding page scrolls.
 *
 * @module
 */
import type { Sheet } from './sheet.ts'
import {
  type Context,
  createContext,
  createElement as h,
  Fragment,
  type FunctionComponent,
  type ReactNode,
  useContext,
} from 'react'
import { block, type Part } from './el.ts'
import { Icon, type IconProps } from './Icon.ts'
import { Glyph } from './Glyph.ts'
import type { Colors, Native, Specimen } from './theme.ts'
import { Time } from './Time.ts'
import { Button } from './Button.ts'
import { Surface, tagged } from './Surface.ts'
import { Menu } from './Menu.ts'
import { Reveal } from './Reveal.ts'
import { Card } from './Card.ts'
// @ts-types="./lucide.d.ts"
import ellipsis from 'lucide/dist/esm/icons/ellipsis.mjs'
// @ts-types="./lucide.d.ts"
import arrowDown from 'lucide/dist/esm/icons/arrow-down.mjs'
// @ts-types="./lucide.d.ts"
import mic from 'lucide/dist/esm/icons/mic.mjs'

// Back to the newest entry, its arrow pointing down to it.
let Newest: FunctionComponent<{ children?: ReactNode }> = (
  { children, ...props },
) => h(Button, props, h(Icon, { of: arrowDown }), children)

/** Messages, their replies and the marks describing each entry. */
export let Transcript:
  & Part
  & Record<
    | 'History'
    | 'Lines'
    | 'Row'
    | 'Content'
    | 'Bubble'
    | 'Via'
    | 'Entry'
    | 'Subject'
    | 'Actions'
    | 'Meta'
    | 'When'
    | 'Divider'
    | 'Step'
    | 'StepText'
    | 'StepFailed'
    | 'Live'
    | 'Done'
    | 'Latest'
    | 'Note'
    | 'Source'
    | 'Origin'
    | 'App'
    | 'AppIcon'
    | 'Quote'
    | 'Sender'
    | 'Excerpt'
    | 'Reply'
    | 'Activity'
    | 'Jump'
    | 'Newest'
    | 'Status'
    | 'Error',
    Part
  > = block('div', 'Transcript', {
    History: 'div',
    Lines: 'div',
    Row: 'div',
    Content: 'div',
    Bubble: 'div',
    Via: 'span',
    Entry: 'div',
    Subject: Reveal.Subject,
    Actions: Reveal.Control,
    Meta: 'div',
    When: Time as Part,
    Divider: 'div',
    Step: 'span',
    StepText: 'span',
    StepFailed: 'span',
    Live: 'span',
    Done: 'span',
    Latest: 'span',
    Note: tagged(Surface, 'aside'),
    Source: 'div',
    Origin: 'div',
    App: Body.Link,
    AppIcon: 'img',
    Quote: 'div',
    Sender: 'span',
    Excerpt: 'span',
    Reply: 'div',
    Activity: 'div',
    Jump: 'div',
    Newest: Newest as Part,
    Status: 'p',
    Error: 'div',
  })

/** A quote links back when its source is a message in this conversation. */
export type ReplyTo = {
  id?: string
  sender: string
  text: string
  mine?: boolean
}

export let MessageQuote: FunctionComponent<ReplyTo> = (
  { id, sender, text, mine },
) =>
  h(
    Transcript.Quote,
    {
      href: id ? '#row-' + id : undefined,
      mod: mine && 'mine',
      'data-tip': id ? 'Go to original message' : undefined,
    },
    h(Transcript.Sender, {}, sender),
    h(Transcript.Excerpt, {}, text),
  )

/** The app in which a message was sent. */
export type MessageApp = { title: string; href: string; icon: string }

export let MessageOrigin: FunctionComponent<
  { app: MessageApp; mine?: boolean }
> = ({ app, mine }) =>
  h(
    Transcript.Origin,
    { mod: mine ? 'mine' : undefined },
    mine ? 'You, in ' : 'In ',
    h(
      Transcript.App,
      { href: app.href },
      h(Transcript.AppIcon, { src: app.icon, alt: '', loading: 'lazy' }),
      app.title,
    ),
  )

/** The one-line label of a step, led by the glyph its `icon` word names
 * (`Glyph`), or of an activity fold (`group`), led by `steps`. A fold whose
 * work ended on steps that did not work says how many (`failed`) in a small
 * mark after its label, which stays muted. */
export let StepLabel: FunctionComponent<{
  children?: ReactNode
  icon?: string
  group?: boolean
  failed?: number
}> = ({ children, icon, group, failed }) =>
  h(
    Transcript.Step,
    {},
    h(Glyph, { of: group ? 'steps' : icon ?? 'tool' }),
    h(Transcript.StepText, {}, children),
    failed ? h(Transcript.StepFailed, {}, `${failed} failed`) : null,
  )
/** Whether the row drawn is the newest of a conversation whose turn is still
 * running, said by a host with no stylesheet to choose by. A stylesheet goes
 * by `.Transcript[data-pending]` instead. */
export let Running: Context<boolean> = createContext(false)

/** The line of a closed run of steps: what it came to (`done`), its latest
 * step (`latest`) kept beside it for a stylesheet to show while the turn runs
 * on between calls. A `Running` row draws the latest step alone. */
export let RunLabel: FunctionComponent<{
  done: ReactNode
  latest: ReactNode
}> = ({ done, latest }) =>
  useContext(Running) ? latest : h(
    Fragment,
    null,
    h(Transcript.Done, {}, done),
    h(Transcript.Latest, {}, latest),
  )

/** The channel a message came through, named on hover and keyboard focus. */
export let ChannelBadge: FunctionComponent<{
  of: IconProps['of']
  label: string
}> = ({ of, label }) =>
  h(
    Transcript.Via,
    { role: 'img', tabIndex: 0, 'data-tip': label, 'aria-label': label },
    h(Icon, { of }),
  )

/** An entry's actions are hidden until {@link Reveal} shows them. */
export let drawnWith = ['Reveal']

/** What this part presents. */
export let description =
  'Messages, their replies and the marks describing each entry.'
/** The same parts in a terminal. */
export let sheet = (c: Colors): Sheet => ({
  Transcript: { col: true, gap: true },
  Transcript_History: { col: true },
  Transcript_Lines: { col: true, gap: true },
  Transcript_Bubble: { fg: c.text, bg: c.surface, wrap: true },
  Transcript_Meta: { fg: c.muted, row: true },
  Transcript_Divider: { fg: c.muted },
  Transcript_Step: { fg: c.muted, row: true, gap: true },
  Transcript_StepFailed: { fg: c.negative },
  Transcript_Note: { fg: c.text, bg: c.surface, col: true },
  Transcript_Source: { fg: c.muted },
  Transcript_Origin: { fg: c.muted, row: true },
  Transcript_Quote: { block: true, row: true, bg: c.surface, indent: 1 },
  'Transcript_Quote-mine': { align: 'right' },
  Transcript_Sender: { fg: c.text, bold: true, width: 10, ellipsis: true },
  Transcript_Excerpt: { fg: c.muted, ellipsis: true },
  Transcript_Reply: { wrap: true },
  Transcript_Status: { fg: c.muted },
})
// A turn's steps, each led by the glyph of what it did.
let STEPS: [string, string, string?][] = [
  ['search', 'Searched for “soup”'],
  ['look', 'Looked up the details'],
  ['list', 'Listed the files of recipes'],
  ['read', 'Read index.html'],
  ['edit', 'Edited index.html'],
  ['deploy', 'Released recipes'],
  ['send', 'Sent a note'],
  ['tool', 'Used a tool'],
]
// A step that did not work, then the same step again that did.
let RETRIED: [string, string, string?][] = [
  ['read', 'Read index.html'],
  ['look', 'Tried opening recipes at phone size', 'no'],
  ['look', 'Opened recipes at phone size'],
  ['edit', 'Edited index.html'],
]
// The last step is under way.
let WORKING: [string, string, string?][] = [
  ['read', 'Read the notes'],
  ['run', 'Running the numbers…', 'on'],
]
// The work's last step did not work, and nothing came after it.
let ENDED: [string, string, string?][] = [
  ['read', 'Read index.html'],
  ['edit', 'Edited index.html'],
  ['deploy', 'Tried releasing recipes', 'no'],
]

// A page's picture, wider than it is tall, drawn here so the guide loads
// nothing.
let PAGE =
  'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22160%22 height=%22100%22/%3E'

let recipe = {
  id: 'recipe',
  sender: 'You',
  text:
    'Can I save a recipe for later? I want to find it again on my phone when I get to the store.',
}

let actionRow = (id: string, kind: string, subject: ReactNode) =>
  h(
    Transcript.Row,
    { key: id },
    h(
      Transcript.Entry,
      { as: Reveal, mod: [kind, 'actions'] },
      h(Transcript.Subject, { tabIndex: -1 }, subject),
      h(
        Transcript.Actions,
        {},
        h(
          Menu.More,
          { type: 'button', popoverTarget: id, 'aria-label': 'Entry actions' },
          h(Icon, { of: ellipsis }),
        ),
        h(
          Menu.Context,
          { id, 'aria-label': 'Entry actions' },
          h(Menu.Item, { type: 'button', role: 'menuitem' }, 'Copy link'),
        ),
      ),
    ),
  )

/** A complete example. */
export let specimens = (): Specimen[] => [
  [
    'Transcript, asking about an item',
    h(
      Transcript.Row,
      {},
      h(MessageQuote, {
        sender: 'About',
        text: 'Invitation to edit the family recipe collection',
        mine: true,
      }),
      h(Transcript.Bubble, {}, 'What is this?'),
    ),
  ],
  [
    'Transcript, reply to an earlier message',
    h(
      Transcript.Lines,
      {},
      h(
        Transcript.Row,
        { id: 'row-' + recipe.id },
        h(Transcript.Bubble, {}, recipe.text),
      ),
      h(
        Transcript.Row,
        { mod: 'thread' },
        h(More, { mod: 'quiet' }, h(More.Summary, {}, '2 replies'), 'Yes.'),
      ),
      h(
        Transcript.Row,
        { id: 'row-bookmark' },
        h(MessageQuote, recipe),
        h(
          Transcript.Content,
          {},
          h(Transcript.Reply, {}, 'Tap the bookmark beside the recipe.'),
        ),
      ),
      h(
        Transcript.Row,
        {},
        h(MessageQuote, {
          id: 'bookmark',
          sender: 'Alex',
          text: 'Tap the bookmark beside the recipe.',
          mine: true,
        }),
        h(
          Transcript.Content,
          {},
          h(Transcript.Bubble, {}, 'Found it, thanks!'),
        ),
      ),
    ),
  ],
  ...[false, true].map((flow): Specimen => [
    flow
      ? 'Transcript.History, page scroll'
      : 'Transcript.History, pane scroll',
    h(
      'div',
      {
        style: {
          display: 'flex',
          flexDirection: 'column',
          height: '8rem',
          overflow: 'auto',
        },
      },
      h(
        Transcript.History,
        { mod: flow && 'flow' },
        h(
          Transcript,
          {},
          h(Transcript.Entry, {}, h(Transcript.Bubble, {}, 'See you there.')),
        ),
      ),
    ),
  ]),
  [
    'Transcript.History in a card, scrolling edge to edge and fading at the cut-off edges',
    h(
      Card,
      { title: 'Operator' },
      h(
        Transcript.History,
        { style: { maxBlockSize: '10rem' } },
        h(
          Transcript,
          {},
          ...Array.from(
            { length: 8 },
            (_, i) =>
              h(
                Transcript.Entry,
                { key: i },
                h(Transcript.Bubble, {}, `Message ${i + 1} in a long history.`),
              ),
          ),
        ),
      ),
    ),
  ],
  [
    'Transcript, a closed run of steps with one under way, live',
    h(
      Transcript,
      {},
      h(
        Transcript.Lines,
        {},
        h(
          Transcript.Entry,
          { mod: 'step' },
          h(
            More,
            { mod: ['quiet', 'step'] },
            h(
              More.Summary,
              {},
              h(
                Transcript.Live,
                {},
                h(StepLabel, { icon: 'search' }, 'Searching for “soup”'),
              ),
            ),
          ),
        ),
      ),
    ),
  ],
  ...([
    ['Transcript, a finished run of steps', false],
    ['Transcript, a run of steps between two calls of a running turn', true],
  ] as const).map(([name, pending]): Specimen => [
    name,
    h(
      Transcript,
      { 'data-pending': pending ? '' : undefined },
      h(
        Transcript.Lines,
        {},
        h(
          Transcript.Row,
          {},
          h(
            Transcript.Entry,
            { mod: 'step' },
            h(
              More,
              { mod: ['quiet', 'step'] },
              h(
                More.Summary,
                {},
                h(
                  Transcript.Step,
                  {},
                  h(
                    Transcript.Done,
                    {},
                    h(StepLabel, { icon: 'send' }, 'Merged give into website'),
                    h(Transcript.StepText, {}, ', and 2 more'),
                  ),
                  h(
                    Transcript.Latest,
                    {},
                    h(
                      Transcript.Live,
                      {},
                      h(StepLabel, { icon: 'look' }, 'Checked givengrace.org'),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  ]),
  ...([
    ['Transcript, steps', STEPS, 0],
    ['Transcript, steps where one failed and the work went on', RETRIED, 0],
    ['Transcript, steps that ended on a failure', ENDED, 1],
    ['Transcript, steps with one under way', WORKING, 0],
  ] as const).map(([name, steps, failed]): Specimen => [
    name,
    h(
      Transcript,
      {},
      h(
        Transcript.Lines,
        {},
        h(
          Transcript.Entry,
          { mod: 'step' },
          h(
            More,
            { mod: ['quiet', 'step'] },
            h(
              More.Summary,
              {},
              h(
                StepLabel,
                { group: true, failed },
                `${steps.length} steps`,
              ),
            ),
            h(
              More.Body,
              {},
              ...steps.map(([icon, said, tone], i) =>
                h(
                  More,
                  { key: i, mod: ['quiet', 'step', tone ?? ''] },
                  h(More.Summary, {}, h(StepLabel, { icon }, said)),
                )
              ),
            ),
          ),
        ),
      ),
    ),
  ]),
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
            { mod: 'marked' },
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
    'Transcript, said by voice',
    h(
      Transcript,
      {},
      h(
        Transcript.Lines,
        {},
        ...[
          'Okay',
          'It looks like something is wrong with the voice meter. It is not moving when I talk, which it used to.',
        ].map((said) =>
          h(
            Transcript.Entry,
            { key: said, mod: 'theirs' },
            h(
              Transcript.Bubble,
              { mod: 'marked' },
              h(ChannelBadge, { of: mic, label: 'By voice in chat' }),
              h('div', {}, said),
            ),
          )
        ),
      ),
    ),
  ],
  [
    'Transcript, files',
    h(
      Transcript,
      {},
      h(
        Transcript.Lines,
        {},
        h(
          Transcript.Entry,
          { mod: 'theirs' },
          h(
            Transcript.Bubble,
            { mod: 'marked' },
            h(ChannelBadge, { of: mic, label: 'By voice in chat' }),
            h(PageMark, { page: 'Recipes', href: '#', src: PAGE }),
            'Why is this list cut off?',
          ),
          h(
            Attachments,
            { mod: 'end' },
            h(
              Attachments.Picture,
              { href: '#' },
              h(Attachments.Image, { alt: 'kitchen.jpg', src: PAGE }),
            ),
          ),
        ),
        h(
          Transcript.Entry,
          {},
          h(Transcript.Reply, {}, 'Here are both versions.'),
          h(
            Attachments,
            {},
            ...['Before', 'After'].map((name) =>
              h(
                Attachments.Picture,
                { key: name, href: '#' },
                h(Attachments.Image, { alt: `${name}.jpg`, src: PAGE }),
              )
            ),
          ),
        ),
      ),
    ),
  ],
  [
    'Transcript, each entry’s menu in the page’s margin',
    h(
      Transcript,
      { style: { '--entry-gutter': '1rem', paddingInline: '1rem' } },
      h(
        Transcript.Lines,
        {},
        h(
          Transcript.Divider,
          {},
          h(Transcript.When, {
            at: '2026-11-06T15:42:00Z',
            now: 1794238920000,
            timeZone: 'UTC',
          }),
        ),
        actionRow(
          'guide-message',
          'theirs',
          h(
            Transcript.Bubble,
            {},
            'Can you help me find the recipe for the soup we made last week?',
          ),
        ),
        ...['Read the recipes app', 'Check the recipe list'].map((text, i) =>
          actionRow(
            `guide-step-${i}`,
            'step',
            h(
              More,
              { mod: ['quiet', 'step'] },
              h(More.Summary, {}, h(StepLabel, { icon: 'read' }, text)),
              h(More.Body, {}, 'Found the recipe.'),
            ),
          )
        ),
        h(
          Transcript.Note,
          {},
          h(Transcript.Source, {}, 'From the system'),
          'The recipe box is available again.',
        ),
        h(Transcript.Reply, {}, 'Yes. What would you like to do?'),
        h(
          Transcript.Entry,
          { mod: 'other' },
          h(MessageOrigin, {
            mine: true,
            app: {
              title: 'Recipe Box',
              href: 'https://try.yaks.app/recipes/',
              icon: 'https://yaks.app/favicon-32.png',
            },
          }),
          h(Transcript.Bubble, {}, 'Lunch at noon?'),
        ),
        h(Transcript.Error, {}, 'The recipes app did not answer.'),
      ),
      h(
        Transcript.Jump,
        {},
        h(Transcript.Newest, { type: 'button', mod: 'quiet' }, 'New message'),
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
    backgroundColor: c.bubble ?? c.surface,
    borderRadius: 18,
    paddingVertical: 8,
    paddingHorizontal: 14,
    fontSize: 16,
    color: c.text,
  },
  // Said by the other person, in a conversation between people.
  'Transcript_Bubble-other': {
    alignSelf: 'flex-start',
    backgroundColor: c.surface,
  },
  Transcript_Via: { color: c.dim },
  Transcript_Entry: { gap: 4 },
  'Transcript_Entry-hidden': { opacity: 0.5 },
  Transcript_Meta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  Transcript_When: { fontSize: 12, color: c.dim },
  Transcript_Divider: { alignItems: 'center' },
  Transcript_Step: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  Transcript_StepFailed: { fontSize: 12, color: c.negative },
  Transcript_Done: { flexDirection: 'row', alignItems: 'center' },
  Transcript_Latest: { display: 'none' },
  Transcript_Note: { padding: 10, borderRadius: 8, backgroundColor: c.surface },
  Transcript_Source: { fontWeight: '600', fontSize: 13, color: c.muted },
  Transcript_Origin: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  'Transcript_Origin-mine': { justifyContent: 'flex-end' },
  Transcript_AppIcon: { height: 16, width: 16, borderRadius: 4 },
  Transcript_Quote: {
    backgroundColor: c.surface,
    borderLeftColor: c.accent,
    borderLeftWidth: 3,
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  'Transcript_Quote-mine': { alignSelf: 'flex-end' },
  // A line of its own, over what it said.
  Transcript_Sender: {
    display: 'flex',
    color: c.text,
    fontSize: 14,
    fontWeight: '700',
  },
  Transcript_Excerpt: { color: c.muted, fontSize: 14 },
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
