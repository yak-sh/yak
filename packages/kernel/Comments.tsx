/** @jsxImportSource react */
import { type JSX, useId, useRef, useState } from 'react'
// Comments and reply branches, rendered through the registry on every host.
// The composer is the kit's Composer, its keys @yaks/ux's; its words are
// durable drafts.
import type { Bundle, Comp } from '@yaks/graph'
import {
  Button,
  Combobox,
  comboboxAttrs,
  Composer as Box,
  ErrorNotice,
  Notes,
  Time,
} from '@yaks/ui'
import { attached, useAttaching, useTaking } from '@yaks/ux/attaching'
import { sends } from '@yaks/ux/composer'
import { editKeys } from '@yaks/ux/edit-keys'
import { drafts, useDraft } from '@yaks/draft/input'
import { commentHost } from './comment-host.ts'
import { type Branch, branches, type CommentRow, writers } from './comments.ts'

let comp = (b: Bundle, name: string) => b[name] as Comp | undefined
export let viaName = (eid?: string | null): string => {
  if (!eid) return 'anon'
  let host = commentHost(), b = host.get(eid)
  return b.client ? `web-${b.entity.num}` : host.id(b)
}
export let byline = (b: Bundle): string => {
  let host = commentHost(), stamp = comp(b, 'created')
  let actor = stamp?.by ? host.get(String(stamp.by)) : undefined
  let instrument = stamp?.via ? host.get(String(stamp.via)) : undefined
  let by = actor ? String(comp(actor, 'doc')?.title || host.id(actor)) : ''
  let via = instrument ? viaName(instrument.entity.eid) : ''
  return by && via && actor?.entity.eid != instrument?.entity.eid
    ? `${by} · via ${via}`
    : by || via || 'anon'
}
export let prompt = (b: Bundle, entry = false, model?: string): string => {
  let host = commentHost(), s = comp(b, 'session')
  let settled = !!s && !['pending', 'running'].includes(String(s.status))
  // A session wearing a persona is greeted by the persona's name.
  let worn = s?.persona
    ? comp(host.get(String(s.persona)), 'doc')?.title
    : undefined
  let who = s && (worn || host.modelName(model) || host.id(b))
  return entry
    ? `send to ${who || host.id(b)}…`
    : settled
    ? `send to ${who}… (resumes the session)`
    : s
    ? 'comment… (the agent hears it on its next tool call)'
    : 'comment…'
}
/** The bundles a comment's words become. Words commented on a session are also
 * a knock at it, in the one row, since no session hears a comment on itself
 * (@yaks/session); a command is a comment alone. */
export let composerBundles = (
  target: string,
  body: string,
  eid: string = crypto.randomUUID(),
  replyTo?: string,
): Bundle[] => {
  let host = commentHost()
  let knock = !host.command(body.split('\n')[0]) && host.has('knock') &&
    !!comp(host.get(target), 'session')
  let from = knock ? host.me?.() : undefined
  return [{
    entity: { eid },
    doc: { title: '', body },
    comment: { target, ...(replyTo ? { reply_to: replyTo } : {}) },
    ...(knock ? { knock: { target, ...(from ? { from } : {}) } } : {}),
  }]
}

export let commentPlace = (eid: string, replyTo?: string): string =>
  `${eid}.${replyTo ? `reply:${replyTo}` : 'comment'}`

// Escape leaves the box, what is typed kept as the draft.
let leave = editKeys({})

/** The `:` commands a box offers while its first line names one: the list,
 * what its field says of the list, and the keys that walk it and complete the
 * line. `put` types into the box. A hook, for any box words are sent from. */
export let useCommands = (
  line: string,
  put: (text: string) => void,
  anchor: { current: HTMLElement | null },
): {
  list: JSX.Element
  attrs: ReturnType<typeof comboboxAttrs>
  key: (e: KeyboardEvent) => void
} => {
  let host = commentHost(), id = useId() + '-commands'
  // The pick and a dismissal are of the line they were made on.
  let [at, setAt] = useState({ line: '', pick: 0, dismissed: false })
  let { pick, dismissed } = at.line == line ? at : { pick: 0, dismissed: false }
  let choose = (pick: number) => setAt({ line, pick, dismissed: false })
  let typing = !line.includes('\n') &&
    (line == ':' || host.command(line))
  let options = !typing || dismissed
    ? []
    : host.hints(line.slice(1)).slice(0, 6).map((hint) => ({
      value: hint.name,
      label: ':' + hint.name + ' ' + hint.args,
      note: hint.about,
    }))
  let active = Math.min(pick, options.length - 1)
  return {
    attrs: comboboxAttrs(id, options, active),
    list: (
      <Combobox.List
        id={id}
        anchor={anchor}
        side='above'
        options={options}
        active={active}
        onHover={choose}
        onChoose={(value) => put(`:${value} `)}
        onDismiss={() => setAt({ line, pick, dismissed: true })}
      />
    ),
    key: (e) => {
      if (leave(e) || !options.length) return
      if (e.key == 'Tab') {
        e.preventDefault()
        put(`:${options[active].value} `)
      } else if (e.key == 'ArrowUp' || e.key == 'ArrowDown') {
        e.preventDefault()
        let to = active + (e.key == 'ArrowUp' ? -1 : 1)
        choose(Math.max(0, Math.min(options.length - 1, to)))
      }
    },
  }
}

/** The paperclip that adds files to a box. */
export let AddFiles = (
  { take }: { take: (files: File[]) => void },
): JSX.Element => (
  <Box.Attach data-tip='Add files: choose, paste, or drop'>
    <Box.Name>Add files</Box.Name>
    <Box.File
      type='file'
      multiple
      onChange={(e: Event) => {
        let input = e.currentTarget as HTMLInputElement
        take([...input.files ?? []])
        input.value = ''
      }}
    />
  </Box.Attach>
)

export let Composer = ({ eid, replyTo, onPost }: {
  eid: string
  replyTo?: string
  onPost?: () => void
}): JSX.Element => {
  let host = commentHost(), box = useRef<HTMLTextAreaElement>(null)
  let model = host.useModel(eid)
  let [line, setLine] = useState('')
  let place = commentPlace(eid, replyTo)
  let { sync, spend } = useDraft(place, box, setLine)
  // A link goes into the draft, so one that lands after the box is gone is
  // still there when it is back.
  let files = useAttaching(
    host.upload,
    place,
    (link) => drafts.type(place, attached(drafts.text(place), link)),
  )
  let taking = useTaking(files.take)
  let put = (v: string) => {
    if (!box.current) return
    box.current.value = v
    setLine(v)
    sync(box.current)
  }
  let commands = useCommands(line, put, box)
  let post = () => {
    let body = box.current?.value ?? ''
    if (!body.trim() || files.sending) return
    spend(composerBundles(eid, body, crypto.randomUUID(), replyTo))
    box.current!.value = ''
    setLine('')
    onPost?.()
  }
  return (
    <>
      {commands.list}
      {files.error && (
        <ErrorNotice onDismiss={files.dismiss}>{files.error}</ErrorNotice>
      )}
      <Box
        as='form'
        {...taking}
        onSubmit={(e: Event) => {
          e.preventDefault()
          post()
        }}
      >
        {files.take && <AddFiles take={files.take} />}
        <Box.Field
          lines
          elRef={box}
          {...commands.attrs}
          data-eid={eid}
          onInput={(e: InputEvent) => {
            let el = e.currentTarget as HTMLTextAreaElement
            sync(el)
            setLine(el.value)
          }}
          placeholder={replyTo ? 'reply…' : prompt(host.get(eid), false, model)}
          onKeyDown={(e: KeyboardEvent) => {
            if (!sends(e)) return commands.key(e)
            e.preventDefault()
            post()
          }}
        />
        <Box.Send type='submit' disabled={!line.trim() || !!files.sending}>
          send
        </Box.Send>
        <Box.Status role='status'>
          {files.sending ? 'Uploading…' : ''}
        </Box.Status>
      </Box>
    </>
  )
}
export let Reply = ({ c }: { c: Bundle }): JSX.Element => {
  let host = commentHost(),
    comment = comp(c, 'comment')!,
    target = String(comment.target)
  let box = host.usePage('commentBox', c.entity.eid)
  let open = box.value && 'open' in box.value
    ? !!box.value.open
    : !!drafts.text(commentPlace(target, c.entity.eid))
  return open
    ? (
      <>
        <Composer
          eid={target}
          replyTo={c.entity.eid}
          onPost={() => box.set({ open: false })}
        />
        <Button
          type='button'
          mod='quiet'
          onClick={() => box.set({ open: false })}
        >
          close reply (draft kept)
        </Button>
      </>
    )
    : (
      <Button type='button' mod='quiet' onClick={() => box.set({ open: true })}>
        reply
      </Button>
    )
}
/** A registry entry's face, used for both comments and commits. */
export let Note = (
  { c, reply = true }: { c: Bundle; reply?: boolean },
): JSX.Element => {
  let host = commentHost(), stamp = comp(c, 'created')
  let actor = stamp?.by ? host.get(String(stamp.by)) : undefined
  let instrument = stamp?.via ? host.get(String(stamp.via)) : undefined
  let who = actor ?? instrument
  let verdict = comp(c, 'review')?.verdict
  return (
    <Notes.Item>
      {who && <Notes.Who>{host.render(who, 'Inline')}</Notes.Who>}
      {actor && instrument && actor.entity.eid != instrument.entity.eid && (
        <Notes.Who>· via {host.render(instrument, 'Inline')}</Notes.Who>
      )}
      {!!verdict && <span>{String(verdict).replaceAll('_', ' ')}</span>}
      <a {...host.link(c)}>
        <Time at={stamp?.at as string} />
      </a>
      {host.pending(c) ? <Notes.Text>…</Notes.Text> : c.commit
        ? (
          <Notes.Text>
            <code>{c.entity.eid.slice(0, 7)}</code>{' '}
            {String(comp(c, 'commit')?.message ?? '').split('\n')[0]}
          </Notes.Text>
        )
        : <Notes.Text>{host.render(c, 'Thread.Body')}</Notes.Text>}
      {reply && c.comment && <Reply c={c} />}
    </Notes.Item>
  )
}
export let Landed = ({ c }: { c: Bundle }): JSX.Element => (
  <Note c={c} reply={false} />
)
export let Twig = ({ node }: { node: Branch }): JSX.Element => (
  <>
    {commentHost().render(node.row, 'Thread.Note')}
    {!!node.children.length && (
      <Notes.Children>
        {node.children.map((child) => (
          <Twig key={child.row.entity.eid} node={child} />
        ))}
      </Notes.Children>
    )}
  </>
)
export let Branches = ({ rows }: { rows: Bundle[] }): JSX.Element => (
  <>
    {branches(rows as CommentRow[]).map((node) => (
      <Twig key={node.row.entity.eid} node={node} />
    ))}
  </>
)
export let Comments = ({ eid }: { eid: string }): JSX.Element => {
  let host = commentHost()
  let said = host.useRows(
    host.has('comment') ? `.comment.target=${eid}&*&.order=created.at` : '',
  )
  let landed = host.useRows(
    host.has('commit') ? `.commit.target=${eid}&*&.order=created.at` : '',
  )
  // Each byline names its writer and instrument, so the thread asks for them.
  let named = writers([...said, ...landed])
  host.useRows(named.length ? `.entity.eid=${named.join(',')}` : '')
  return (
    <Notes>
      <Branches rows={[...said, ...landed]} />
      {host.has('comment') && host.has('doc') && <Composer eid={eid} />}
    </Notes>
  )
}
