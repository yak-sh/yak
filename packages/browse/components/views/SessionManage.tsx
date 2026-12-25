/** @jsxImportSource react */
// A session's phone sized controls: choose the model for the next input and
// open its children and claims without leaving the transcript.
import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { Bundle } from '@yaks/graph'
import { catalog, transport, usingOf } from '../../providers.ts'
import { type Ent } from '../../types.ts'
import {
  AddFiles,
  composerBundles,
  prompt,
  useCommands,
} from '@yaks/kernel/Comments'
import { commentHost } from '@yaks/kernel/comment-host'
import { saying } from '@yaks/session/talk'
import { drafts } from '@yaks/draft/input'
import { attached, useAttaching } from '@yaks/ux/attaching'
import { domainBundle } from '../../domain-host.tsx'
import { Entity } from '../Entity.tsx'
import { load, providers } from '../Run.tsx'
import { useModel } from '../subscriptions.ts'
import { block, Button, Select } from '@yaks/ui'
import { Answer, Conversation, useDraft } from '@yaks/ux'
import { answeredOf, retryOf } from '../answered.ts'
import { usePage } from '../useQuery.ts'
import { mutate, subWindow, uuid } from '../../live.ts'

let Frame = block('div', 'SessionManage', {
  Choices: 'div',
  Label: 'label',
  Related: 'div',
  Group: 'details',
  Gist: 'summary',
  List: 'div',
})
let { Choices, Label, Related, Group, Gist, List } = Frame

/** Stop a session: a `stop` entry in its transcript, after which the host
 * runs nothing more in it. */
export let stopSession = (session: string) => {
  let stop = uuid()
  mutate(
    { eid: stop, name: 'entry', comp: { session } },
    { eid: stop, name: 'stop', comp: {} },
  )
}

/** Where what is typed to a session waits until it is sent. */
export let inputPlace = (eid: string) => `${eid}.input`

// The conversation's box, with what is this page's own handed to it: the `:`
// commands, which stay comments, the files, and the choices over it.
let SayTo = ({ e, model, words, children }: {
  e: Ent
  model?: string
  words: (text: string) => Bundle
  children?: ReactNode
}) => {
  let host = commentHost()
  let place = inputPlace(e.eid)
  let field = useRef<HTMLTextAreaElement>(null)
  let commands = useCommands(
    useDraft(place, drafts),
    (text) => drafts.type(place, text),
    field,
  )
  let files = useAttaching(
    host.upload,
    place,
    (link) => drafts.type(place, attached(drafts.text(place), link)),
  )
  return (
    <>
      {commands.list}
      <Conversation.Box
        mod='inline'
        place={place}
        drafts={drafts}
        session={e.eid}
        words={(text) =>
          host.command(text.split('\n')[0])
            ? composerBundles(e.eid, text)[0]
            : words(text)}
        onSend={(b) => void drafts.spend(place, [b])}
        onStop={() => stopSession(e.eid)}
        sending={!!files.sending}
        attached={false}
        onFiles={files.take}
        before={files.take && <AddFiles take={files.take} />}
        said={files.sending ? 'Uploading…' : ''}
        error={files.error}
        onDismissError={files.dismiss}
        placeholder={prompt(domainBundle(e), true, model)}
        field={{ ...commands.attrs, elRef: field, onKeyDown: commands.key }}
      >
        {children}
      </Conversation.Box>
    </>
  )
}

export let SessionInput = ({ e }: { e: Ent }) =>
  e.session?.transcript && !e.process
    ? <SayTo e={e} words={(text) => composerBundles(e.eid, text)[0]} />
    : <NativeInput e={e} />

let NativeInput = ({ e }: { e: Ent }) => {
  let current = useModel(e)
  let [choice, setChoice] = useState('')
  let [effort, setEffort] = useState('')
  useEffect(() => {
    if (!providers.value.length) load()
  }, [])
  let picks = catalog(providers.value)
  let pick = picks.find((p) => p.model == choice)
  let tier = pick?.efforts.includes(effort)
    ? effort
    : pick?.efforts.includes(current.effort ?? '')
    ? current.effort
    : pick?.efforts[0]
  let provider = pick && transport(pick, () => false)
  let using = pick && provider
    ? usingOf(providers.value, {
      provider,
      model: pick.model,
      ...(tier ? { effort: tier } : {}),
    })
    : current.using
  return (
    <SayTo
      e={e}
      model={current.name}
      words={(text) => saying(uuid(), e.eid, text, using)}
    >
      <Choices>
        <Label>
          model
          <Select
            className='SessionManage_Select'
            aria-label='model for next message'
            value={choice}
            onChange={(ev: Event) => {
              setChoice((ev.currentTarget as HTMLSelectElement).value)
              setEffort('')
            }}
          >
            <option value=''>
              {current.name ? `${current.name} (current)` : 'current model'}
            </option>
            {picks.map((p) => (
              <option key={p.model} value={p.model}>{p.label}</option>
            ))}
          </Select>
        </Label>
        {!!pick?.efforts.length && (
          <Label>
            effort
            <Select
              className='SessionManage_Select'
              aria-label='effort for next message'
              value={tier}
              onChange={(ev: Event) =>
                setEffort((ev.currentTarget as HTMLSelectElement).value)}
            >
              {pick.efforts.map((level) => (
                <option key={level} value={level}>{level}</option>
              ))}
            </Select>
          </Label>
        )}
      </Choices>
    </SayTo>
  )
}

/** How many related sessions or claims a group asks for at a time. */
export let SHOWN = 20

// A group asks for a window of its newest rows, whose answer states how many
// there are, and draws their tiles only while it is open: each tile asks
// reads of its own, and a session can have thousands of children.
let Links = ({ name, query }: { name: string; query: string }) => {
  let [open, setOpen] = useState(false)
  let [limit, setLimit] = useState(SHOWN)
  let read = usePage(
    query,
    `${query}&.order=-created.at&.limit=${limit}&*`,
  )
  let total = (read.subscription && subWindow(read.subscription.sub)?.total) ??
    read.eids.length
  let more = total - read.eids.length
  return (
    <Group open={open}>
      <Gist
        onClick={(ev: Event) => {
          ev.preventDefault()
          setOpen(!open)
        }}
      >
        {name} · {read.ready ? total : '…'}
      </Gist>
      {open && (
        <List>
          <Answer
            answered={answeredOf(read.eids, read)}
            empty={`No ${name.toLowerCase()}`}
            failed={`${name} could not load.`}
            retry={retryOf(read.subscription)}
          >
            {(eids) => (
              <>
                {eids.map((eid) => (
                  <Entity
                    key={eid}
                    eid={eid}
                    view='Session.Related.List.Tile'
                  />
                ))}
                {read.ready && more > 0 && (
                  <Button
                    type='button'
                    mod='quiet'
                    onClick={() => setLimit(limit + SHOWN)}
                  >
                    Load more ({more} remaining)
                  </Button>
                )}
              </>
            )}
          </Answer>
        </List>
      )}
    </Group>
  )
}

export let SessionRelated = ({ eid }: { eid: string }) => (
  <Related>
    <Links name='children' query={`.spawned.parent=${eid}`} />
    <Links name='claims' query={`.claim.session=${eid}`} />
  </Related>
)
