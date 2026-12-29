/** Terminal transcript trees selected by query specificity, not a kind switch. */
import type { Comp } from '@yaks/graph'
import { expiredNote } from '@yaks/tools/expired'
import { toolEid } from '@yaks/tools/result'
import { parse } from '@yaks/query'
import { showing } from '@yaks/tui'
import { define, type Renderer, type Rendering } from '@yaks/render'
import { entryBody, partSaid } from '@yaks/session/lines'
import { parse as markdown, render as renderMarkdown } from '@yaks/markdown'

let row = (
  query: string,
  label: string,
  color: string,
  dim = false,
  prose = false,
  boxed = false,
  content?: Rendering,
): Renderer & { render: Rendering } => ({
  view: 'Transcript',
  match: parse(query),
  render: (b, h, ctx) =>
    h(
      'div',
      { wrap: '1', ...(boxed ? { border: 'Composer_Border' } : {}) },
      h(
        'span',
        { class: 'Dim' },
        String((b.entry as Comp)?.seq ?? '').padStart(3),
      ),
      ' ',
      h('span', { class: color }, label.padEnd(9)),
      ' ',
      content ? content(b, h, ctx) : prose
        ? h(
          'div',
          { class: dim ? 'Dim' : undefined },
          renderMarkdown(
            markdown(String((b.content as Comp)?.body ?? '')),
            h,
            {
              // A `show` block is its part in words, a line each.
              part: (part) =>
                h(
                  'div',
                  null,
                  ...partSaid(ctx, part).split('\n').map((text) =>
                    h('div', { wrap: '1' }, text)
                  ),
                ),
            },
          ),
        )
        : h(
          'span',
          { class: dim ? 'Dim' : undefined },
          entryBody(b, h, { ...ctx, full: true }),
        ),
    ),
})

// Previews affect presentation only. Inspection and model context use the
// original content. Bound characters as well as lines for minified tool output.
const resultPreview: Rendering = (b, h) => {
  const text = String((b.content as Comp | undefined)?.body ?? '')
  const lines = text.split('\n', 6)
  const head = lines.slice(0, 5).join('\n')
  const preview = Array.from(head.slice(0, 4000)).slice(0, 2000).join('')
  const clipped = preview.length < text.length
  return h(
    'div',
    { class: 'Dim' },
    h(
      'div',
      {
        wrap: '1',
        'max-height': '5',
        ...(!clipped
          ? {
            'overflow-text':
              '… output preview; full text retained in transcript storage',
          }
          : {}),
      },
      ...preview.split('\n').flatMap((line, i) =>
        i ? [h('br', null), line] : [line]
      ),
    ),
    clipped
      ? h(
        'div',
        null,
        '… output preview; full text retained in transcript storage',
      )
      : null,
  )
}

const shellCommand: Rendering = (b, h, ctx) => {
  const command = ((b.call as Comp)?.args as Comp | undefined)?.command
  // A call with no command to show, or arguments the model spelled as no
  // object, gets the ordinary view.
  if (typeof command != 'string') {
    return entryBody(b, h, { ...ctx, full: true })
  }
  return h(
    'div',
    { wrap: '1' },
    h('span', { class: 'Muted' }, '$ '),
    ...command.split('\n').flatMap((line, i) =>
      i ? [h('br', null), line] : [line]
    ),
  )
}

// A view matching more predicates beats the generic entry/content rows. Views
// with equal scores fall back to registration order: failures outrank tool
// results, which outrank prose. Older content-only receipts carry no author
// component; their durable delivery IDs keep them out of the user-message
// fallback. Other machine-written components win ties.
export let transcriptViews = define([
  {
    view: 'Transcript',
    match: parse('.entry&.attachment&.content'),
    render: (b, h, ctx) => {
      let gone = expiredNote(b)
      if (gone) return h('div', { wrap: '1' }, gone)
      let eid = String((b.attachment as Comp).artifact ?? '')
      let alt = String((b.content as Comp).body ?? 'Image artifact')
      let load = ctx.image as
        | ((eid: string) => Promise<Uint8Array>)
        | undefined
      if (!load || !ctx.inlineImages) return h('div', { wrap: '1' }, alt)
      return h('terminal-image', {
        ref: showing({ key: eid, alt, rows: 8, load: () => load(eid) }),
      })
    },
  },
  {
    view: 'Transcript',
    match: parse('.entry&.prompt'),
    render: (b, h) => {
      let prompt = b.prompt as Comp
      // Display provenance, not instruction text. A fixed row also prevents
      // long source names from changing the virtual list's measured height.
      let source = String(prompt.source ?? '').replaceAll('\\', '/')
        .split('/').filter(Boolean).at(-1) ?? ''
      let summary = [prompt.scope, source].filter(Boolean).join(' · ')
        .replace(/\s+/g, ' ')
      return h(
        'div',
        { height: '1' },
        h(
          'span',
          { class: 'Dim' },
          String((b.entry as Comp)?.seq ?? '').padStart(3),
        ),
        ' ',
        h('span', { class: 'Muted' }, 'prompt'.padEnd(9)),
        ' ',
        h('span', { class: 'Muted' }, summary),
      )
    },
  },
  row('.entry&.interrupted', 'interrupted', 'Muted'),
  row('.entry&.refusal', 'refusal', 'Bad'),
  row('.entry&.failed', 'failed', 'Bad'),
  row('.entry&.exception', 'exception', 'Bad'),
  row('.entry&.notice&.content', 'notice', 'Muted', true),
  row('.entry&.result', 'result', 'Muted', true, false, false, resultPreview),
  row(
    `.entry&.call&.call.to=${toolEid('shell')}`,
    'call',
    'Key',
    false,
    false,
    false,
    shellCommand,
  ),
  row('.entry&.call', 'call', 'Key'),
  // A provider run's last turn is both, and reads as the stop it is.
  row('.entry&.stop', 'stop', 'Warn'),
  row('.entry&.ask&.attempt.by&!interrupted', 'asking', 'Key'),
  row('.entry&.ask&.interrupted', 'interrupted', 'Muted'),
  row('.entry&.ask', 'ask', 'Muted'),
  row('.entry&.output', 'output', 'Accent', false, true),
  {
    ...row('.entry&.content', 'input', 'Good', false, true, true),
    render: (b, h, ctx) => {
      // Child receipts are ordinary context entries, not control notices.
      // Their envelope survives identity migration without treating human
      // authorship as machine output or changing session readiness.
      const body = String((b.content as Comp | undefined)?.body ?? '')
      const receipt =
        /^(?:child [0-9a-f-]{36} (?:settled|failed|stopped)|task (?:T-\d+|[0-9a-f-]{36}) (?:done|cancelled))\n/i
          .test(body)
      const selected = receipt
        ? row('.entry&.content', 'notice', 'Muted', true)
        : row('.entry&.content', 'input', 'Good', false, true, true)
      return selected.render(b, h, ctx)
    },
  },
  row('.entry', 'entry', 'Muted'),
])
