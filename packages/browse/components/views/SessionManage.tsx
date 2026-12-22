/** @jsxImportSource react */
// A session's phone sized controls: choose the model for the next input and
// open its children and claims without leaving the transcript.
import { useEffect, useState } from 'react'
import { catalog, transport, usingOf } from '../../providers.ts'
import { type Ent } from '../../types.ts'
import { Composer } from '@yaks/kernel/Comments'
import { Entity } from '../Entity.tsx'
import { load, providers } from '../Run.tsx'
import { useModel } from '../subscriptions.ts'
import { block, Button, Select } from '@yaks/ui'
import { Answer } from '@yaks/ux'
import { answeredOf, retryOf } from '../answered.ts'
import { usePage } from '../useQuery.ts'
import { owner, subWindow } from '../../live.ts'
import type { Bundle } from '@yaks/graph'

let Frame = block('div', 'SessionManage', {
  Input: 'div',
  Label: 'label',
  Related: 'div',
  Group: 'details',
  Gist: 'summary',
  List: 'div',
})
let { Input, Label, Related, Group, Gist, List } = Frame

// Words for a session another harness runs, one row that is both: a comment on
// the session, kept and shown here, and the knock its listener says to it.
let knocked = (session: string, body: string, from?: string): Bundle[] => [{
  entity: { eid: crypto.randomUUID() },
  doc: { title: '', body },
  comment: { target: session },
  knock: { target: session, ...from ? { from } : {} },
}]

// A session read from a harness's own file takes words by knock: an entry
// written here is never run, and no model picked here reaches that harness.
export let SessionInput = ({ e }: { e: Ent }) =>
  e.session?.transcript && !e.process
    ? (
      <Input>
        <Composer
          eid={e.eid}
          entry
          make={(body) => knocked(e.eid, body, owner.value)}
        />
      </Input>
    )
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
    <Input>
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
      <Composer eid={e.eid} entry using={using} />
    </Input>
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
