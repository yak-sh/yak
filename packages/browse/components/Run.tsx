/** @jsxImportSource react */
import { useObserved } from '@yaks/ux'
import { entityPath } from '../url.ts'
import { useEffect, useRef, useState } from 'react'
import { signal } from '@preact/signals-core'
import { base, capable, ent, mutate, toPlane, topZ, uuid } from '../live.ts'
import {
  catalog,
  type Pick,
  type Provider,
  tableOf,
  transport,
  usingOf,
} from '../providers.ts'
import { sessionFrames, type SpawnAsk, spawnPlan } from '../client.ts'
import { box, hosting } from '../hosting.ts'
import { type Change, idOf, vocab } from '../types.ts'
import {
  block,
  Button,
  Card,
  Modal,
  Overlay,
  Select,
  usePlaceAt,
} from '@yaks/ui'
import type { Bundle, Comp } from '@yaks/graph'
import { defaultUsing, HARNESS } from '@yaks/harness/default'
import { WORK } from '@yaks/model/route'
import { line } from '@yaks/query'
import { menu, navigate, screenTarget } from './nav.tsx'

// The Run door: a task's "run session…" verb opens this over the point
// the menu stood on — model, effort; the provider is never asked, it is
// chosen for the pick by readiness — and writes ONE batch: the spawn
// (spawnOf), plus its card and pin when we're over a canvas, minted here
// like any other card the browser spawns. The choices are the graph's own
// provider and model entities, so the form offers only what the host can
// run, and anything it still can't honor shows on the session itself.
//
// Off a canvas (or on the List door, which has no plane) there's nothing
// to pin, so we navigate to the session instead.

type Ask = { eid: string; x: number; y: number }

// The live readiness predicate every spawn door judges transports by. No
// transport is blocked: a provider that cannot start says so on its session.
export let liveBlocked = (): Promise<(name: string) => boolean> =>
  Promise.resolve(() => false)

// The live transport for a picked model: graph-native Codex only when its
// account is signed in, else the permanent CLI fallback.
export let choose = async (pick: Pick): Promise<string> =>
  transport(pick, await liveBlocked())

let Frame = block('div', 'Run', {
  Row: 'label',
  Name: 'span',
})
let { Row, Name } = Frame
let close = () => run.value = null

// The table, read once per page from the graph: the providers, their
// models, and the `serves` edges between them (providers.ts tableOf).
export let providers = signal<Provider[]>([])
let read = async (q: string): Promise<Bundle[]> =>
  await (await fetch(`${base()}/query?q=${encodeURIComponent(q)}`)).json()
export let load = async () => {
  if (!['provider', 'model', 'serves'].every((name) => vocab.comp(name))) {
    return
  }
  try {
    let found = await Promise.all(
      ['.provider', '.model', '.serves&?edge'].map(read),
    )
    providers.value = tableOf(found.flat())
  } catch { /* no table, no form — the verb simply does nothing yet */ }
}

// The local native chat shares the harness default, including explicit pins.
// App mounts use the using{provider, model} their own host configured.
export let nativeUsing = async (): Promise<Comp> => {
  if (hosting() === box) {
    return await defaultUsing({
      read,
      get: (ids, fields) =>
        !ids.length
          ? []
          : fields?.length
          ? read(line`.entity.eid=${ids} .fields=${fields}`)
          : read(line`.entity.eid=${ids} *`),
    })
  }
  let [row] = vocab.comp('using')
    ? await read(`.entity.eid=${HARNESS} ?using`)
    : []
  let using = row?.using as { provider?: string; model?: string } | undefined
  if (!using?.provider) {
    throw new Error('Choose a model: this host names no default for sessions')
  }
  return {
    provider: using.provider,
    ...(using.model ? { model: using.model } : {}),
  }
}

// Every local run is native: a task run asks for a tier on the subscriptions,
// a taskless chat the native harness default. Explicit selections use the
// provider catalogue, and run outside only on an agent's own command line.
export let spawnOf = async (
  ask: SpawnAsk & { task?: string; prompt?: string },
): Promise<{ session: string; changes: Change[] }> => {
  if (
    !['session', 'entry', 'content', 'using'].every((name) => vocab.comp(name))
  ) {
    throw new Error('this host does not run sessions')
  }
  let automatic = !ask.provider && !ask.model
  let local = hosting() === box
  let native = local
  let using: Comp
  if (automatic && local) {
    using = ask.task ? { grade: WORK.code, work: 'code' } : await nativeUsing()
    if (ask.effort) using = { ...using, effort: ask.effort }
  } else {
    if (!providers.value.length) await load()
    let explicit = automatic && !ask.task ? { ...ask, provider: 'codex' } : ask
    let plan = spawnPlan(providers.value, explicit, await liveBlocked())
    if (!plan.provider) throw new Error('no matching provider/model')
    native = local &&
      !providers.value.find((p) => p.name == plan.provider)?.cli
    using = usingOf(providers.value, { ...plan, provider: plan.provider })
  }
  let task = ask.task ? ent(ask.task) : undefined
  let body = ask.prompt ||
    [task && idOf(task), task?.doc?.title].filter(Boolean).join(' — ')
  let session = uuid()
  return {
    session,
    changes: sessionFrames(session, body, using, {
      task: ask.task,
      operator: false,
      native,
    }),
  }
}

export let run = signal<Ask | null>(null)

// The verb opens the form where the menu is: the click that runs it also
// closes the menu, so its point is taken NOW, not read back later.
export let openRun = (eid: string) => {
  run.value = { eid, x: menu.value?.x ?? 0, y: menu.value?.y ?? 0 }
}

// Where the card should land: the root card is the canvas we're looking
// at, and the ask's point is where the session was asked for. Off a canvas
// (or on the List door, which has no plane) there's nowhere to pin.
let spot = (a: Ask) => {
  if (!capable('canvas')) return null
  let t = screenTarget()
  let box = document.querySelector('.Canvas')?.getBoundingClientRect()
  if (!t || !box || !ent(t.eid).canvas) return null
  let at = toPlane(a.x, a.y, box)
  return { canvas: t.eid, x: Math.round(at.x), y: Math.round(at.y) }
}

let Form = ({ a }: { a: Ask }) => {
  let [choice, setChoice] = useState('')
  let [effort, setEffort] = useState('')
  let root = useRef<HTMLElement>(null)
  usePlaceAt(root, a)
  useEffect(() => {
    let node = root.current
    let opener = node?.ownerDocument.activeElement as HTMLElement | null
    node?.querySelector<HTMLElement>('select')?.focus()
    return () => {
      if (
        opener?.isConnected &&
        node?.contains(opener.ownerDocument.activeElement)
      ) {
        opener.focus()
      }
    }
  }, [])
  useEffect(() => {
    if (!providers.value.length) load()
  }, [])

  let automatic = hosting() === box
  let ms = catalog(useObserved(providers))
  let m = ms.find((x) => x.model == choice) ?? (automatic ? undefined : ms[0])
  let ef = m?.efforts.includes(effort) ? effort : m?.efforts[0]

  let go = async () => {
    if (!m && !automatic) return
    let at = spot(a)
    let { session: eid, changes } = await spawnOf({
      task: a.eid,
      ...(m ? { provider: await choose(m), model: m.model } : {}),
      ...(ef ? { effort: ef } : {}),
    })
    let card = uuid()
    mutate(
      ...changes,
      ...(at
        ? [
          {
            eid: card,
            name: 'card',
            comp: { target: eid, view: 'Session' },
          },
          {
            eid: card,
            name: 'pin',
            comp: {
              canvas: at.canvas,
              x: at.x,
              y: at.y,
              w: 420,
              h: 0,
              z: topZ(at.canvas) + 1,
            },
          },
        ]
        : []),
    )
    run.value = null
    if (!at) navigate(entityPath(eid))
  }

  return (
    <Overlay
      as={Card}
      className='Run'
      elRef={root}
      role='dialog'
      aria-labelledby='run-title'
      onCancel={close}
      overlay={{ blur: false }}
      onPointerDown={(e: Event) => e.stopPropagation()}
    >
      <Modal.Head
        title='Run session'
        titleId='run-title'
        close={{ onClick: close }}
      />
      <Row>
        <Name>Model</Name>
        <Select
          value={m?.model ?? ''}
          onChange={(e: Event) =>
            setChoice((e.target as HTMLSelectElement).value)}
        >
          {automatic && <option value=''>Automatic</option>}
          {ms.map((x) => (
            <option key={x.model} value={x.model}>{x.label}</option>
          ))}
        </Select>
      </Row>
      {/* effort is a provider's own axis — claude has none, so no row */}
      {!!m?.efforts.length && (
        <Row>
          <Name>Effort</Name>
          <Select
            value={ef}
            onChange={(e: Event) =>
              setEffort((e.target as HTMLSelectElement).value)}
          >
            {m.efforts.map((x) => <option key={x} value={x}>{x}</option>)}
          </Select>
        </Row>
      )}
      <Button type='button' mod='go' disabled={!m && !automatic} onClick={go}>
        Start
      </Button>
    </Overlay>
  )
}

// Keyed by the task: a second ask is a fresh form, not the last one's
// leftovers.
export let Run = () => {
  let a = useObserved(run)
  return a ? <Form key={a.eid} a={a} /> : null
}
