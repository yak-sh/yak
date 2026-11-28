import { type Client, client } from '@yaks/client'
import { type Bundle, derivedEid } from '@yaks/graph'
import { line } from '@yaks/query'
import { surface } from '@yaks/react/draw'
import { Button, Choices, Field, Rows } from '@yaks/ui/parts'
import { loadVocab } from '@yaks/vocab'
import {
  createElement as h,
  type FormEvent,
  type JSX,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useState,
} from 'react'
import { useHits } from '../hits.ts'
import { useRows } from '../rows.ts'
import { uxDoc } from '../vocab.ts'
import {
  confirmTags,
  type Face,
  faces,
  fillPortrait,
  type Frame,
  lookup,
  type Match,
  type Portrait,
  rankPeople,
  removeTag,
  type TagStore,
} from './tags.ts'

export type { Face, TagStore } from './tags.ts'

export type FaceTaggerProps = {
  store: TagStore
  api: URL
  photo: Frame
  /** The component that identifies which of the app's entities are people. */
  people: string
  label?: (person: Bundle) => string
  portrait?: Portrait
  /** Only show faces awaiting identification. */
  untagged?: boolean
  firstFace?: string
}
type State = {
  face?: string
  text?: string
  person?: string
  rejected?: string[]
  busy?: boolean
  active?: number
  say?: string
}

let labelOf = (row: Bundle) =>
  String((row.doc as { title?: string } | undefined)?.title ?? row.entity.eid)
let boxStyle = ({ x, y, w, h }: Face['face']['box'], picked: boolean) => ({
  position: 'absolute' as const,
  left: x * 100 + '%',
  top: y * 100 + '%',
  width: w * 100 + '%',
  height: h * 100 + '%',
  padding: 0,
  minHeight: 0,
  background: 'transparent',
  border: picked ? '3px solid #fff' : '2px solid #fff',
  boxShadow: '0 0 0 1px #222',
  borderRadius: '3px',
})

let stage = (
  photo: Frame,
  visible: Face[],
  pick: (eid: string) => void,
  selected?: string,
) =>
  h(
    'div',
    { className: 'FaceTagger_Photo', style: { position: 'relative' } },
    h('img', {
      src: photo.url,
      alt: photo.alt ?? '',
      style: { width: '100%', display: 'block' },
    }),
    ...visible.map((row, i) =>
      h(
        Button,
        {
          key: row.entity.eid,
          className: 'FaceTagger_Box',
          type: 'button',
          'aria-label': `Select face ${i + 1}`,
          'aria-pressed': selected == row.entity.eid,
          onClick: () => pick(row.entity.eid),
          style: boxStyle(row.face.box, selected == row.entity.eid),
        },
      )
    ),
  )

let choose = (
  id: string,
  text: string,
  people: Bundle[],
  label: (row: Bundle) => string,
  change: (s: string) => void,
  active: number,
  cursor: (index: number) => void,
  pick: (eid: string) => unknown,
  close: () => void,
  busy: boolean,
) =>
  h(
    Choices,
    { className: 'FaceTagger_People' },
    h('label', { htmlFor: id }, 'Who is this?'),
    h(Field, {
      id,
      value: text,
      placeholder: 'Find a person',
      'aria-controls': id + '-people',
      autoComplete: 'off',
      autoFocus: true,
      role: 'combobox',
      'aria-expanded': people.length > 0,
      'aria-activedescendant': people[active]
        ? id + '-option-' + active
        : undefined,
      disabled: busy,
      onInput: (event: FormEvent<HTMLInputElement>) =>
        change(event.currentTarget.value),
      onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key == 'Escape') close()
        if (event.key == 'Enter' && people[active]) {
          event.preventDefault()
          void pick(people[active].entity.eid)
        }
        if (
          (event.key == 'ArrowDown' || event.key == 'ArrowUp') && people.length
        ) {
          event.preventDefault()
          cursor(
            (active + people.length + (event.key == 'ArrowDown' ? 1 : -1)) %
              people.length,
          )
        }
      },
    }),
    h(
      'div',
      { id: id + '-people', role: 'listbox', 'aria-label': 'Matching people' },
      ...people.map((row, i) =>
        h(
          Choices.Item,
          { key: row.entity.eid, mod: i == active ? 'on' : undefined },
          h(Button, {
            type: 'button',
            disabled: busy,
            onClick: () => void pick(row.entity.eid),
            role: 'option',
            id: id + '-option-' + i,
            'aria-selected': i == active,
          }, label(row)),
        )
      ),
    ),
  )

let similar = (
  api: URL,
  matches: Match[],
  crops: Face[],
  accept: () => void,
  reject: (eid: string) => void,
  busy: boolean,
) =>
  h(
    Rows,
    { className: 'FaceTagger_Review' },
    h('h3', null, 'Possible matches'),
    h(
      Button,
      { mod: 'go', type: 'button', disabled: busy, onClick: accept },
      'Confirm all',
    ),
    ...matches.map((match, i) => {
      let crop = crops.find((row) => row.entity.eid == match.face)?.portrait
        ?.artifact
      return h(
        Rows.Item,
        { key: match.face },
        h(
          Rows.Main,
          null,
          crop
            ? h('img', {
              width: 52,
              height: 52,
              alt: `Possible match ${i + 1}`,
              src: new URL('blob/' + crop, api).href,
            })
            : `Possible match ${i + 1}`,
        ),
        h(
          Rows.Actions,
          null,
          h(Button, {
            type: 'button',
            disabled: busy,
            onClick: () => reject(match.face),
          }, 'Reject'),
        ),
      )
    }),
  )

/** Live face selection, autocomplete and confirmation for one photo. */
export let FaceTagger = (
  {
    front,
    store,
    api,
    photo,
    people,
    label = labelOf,
    portrait,
    untagged,
    firstFace,
  }:
    & FaceTaggerProps
    & { front: Pick<Client, 'watch' | 'mutate'> },
): JSX.Element => {
  let key = derivedEid('face-tagger|' + photo.eid)
  let id = useId()
  let [state] = useRows(front, line`.entity.eid=${key} ?FaceTagger`)
  let s = (state?.FaceTagger ?? {}) as State
  let patch = (part: Record<string, unknown>) =>
    front.mutate([{ entity: { eid: key }, FaceTagger: part }])
  let rows = useRows(store, faces(photo.eid)) as Face[]
  let [found, show] = useState<Match[]>([])
  let [issue, report] = useState('')
  let selection = s.face
  let active = rows.find((row) => row.entity.eid == selection)
  let model = active?.face_embedded?.model
  useEffect(() => {
    if (firstFace) {
      void patch({
        face: firstFace,
        person: null,
        rejected: [],
        text: '',
        active: 0,
      })
    }
  }, [firstFace])
  useEffect(() => {
    show([])
    report('')
    if (!selection) return
    let stop = new AbortController()
    lookup(api, selection, !!s.person, stop.signal)
      .then((answer) => {
        if (!stop.signal.aborted) show(answer)
      })
      .catch((error) => {
        if (!stop.signal.aborted) report(String(error.message ?? error))
      })
    return () => stop.abort()
  }, [api, selection, s.person, model])

  let search = useCallback(
    (q: string, _limit: number, signal?: AbortSignal) =>
      signal?.aborted ? Promise.resolve([]) : store.query(q),
    [store],
  )
  let searchLine = !selection || s.person ? '' : [
    s.text?.trim() ? encodeURIComponent(JSON.stringify(s.text.trim())) : '',
    '.' + people,
    '*',
    '.limit=12',
  ].filter(Boolean).join(' ')
  let choices = useHits(searchLine, 12, search)
  let proposed = !s.person && !s.text?.trim()
    ? found.flatMap((match) => match.person ? [match.person] : [])
    : []
  let preferred = useHits(
    proposed.length ? `${line`.entity.eid=${proposed}`} .${people} *` : '',
    12,
    search,
    0,
  )
  let options = rankPeople([...choices, ...preferred], found)
  let likely = !s.text && !s.person && found[0]?.score >= 0.55
    ? options.find((row) => row.entity.eid == found[0]?.person)
    : undefined

  let review = s.person
    ? found.filter((match) =>
      !match.person && match.score >= 0.55 && !s.rejected?.includes(match.face)
    )
    : []
  let crops = useRows(
    store,
    line`.entity.eid=${
      review.length ? review.map((row) => row.face) : [key]
    } ?portrait`,
  ) as Face[]
  let pick = (eid: string | null) => {
    if (s.busy) return
    void patch({
      face: eid,
      text: '',
      active: 0,
      person: null,
      rejected: [],
      say: '',
    })
  }
  let job = async (run: () => Promise<void>) => {
    void patch({ busy: true, say: 'Saving…' })
    try {
      await run()
      void patch({ busy: false, say: 'Saved.' })
    } catch (error) {
      void patch({
        busy: false,
        say: error instanceof Error ? error.message : String(error),
      })
    }
  }
  let save = (selected: string[]) => (person: string) =>
    job(async () => {
      await confirmTags(store, selected.map((face) => ({ face, person })))
      if (portrait) await fillPortrait(store, person, portrait)
      void patch({
        person,
        rejected: s.person ? review.map((row) => row.face) : [],
      })
    })
  let [person] = useRows(
    store,
    line`.entity.eid=${active?.identified?.person ?? key} *`,
  )
  return h(
    'section',
    { className: 'FaceTagger', 'aria-label': 'Tag faces' },
    stage(
      photo,
      untagged ? rows.filter((row) => !row.identified) : rows,
      (eid) => pick(eid),
      selection,
    ),
    selection &&
      h(Button, {
        type: 'button',
        onClick: () => pick(null),
        disabled: !!s.busy,
      }, 'Close face'),
    selection && likely && h(
      Button,
      {
        type: 'button',
        mod: 'go',
        disabled: !!s.busy,
        onClick: () => void save([selection])(likely.entity.eid),
      },
      'Confirm ' + label(likely),
    ),
    selection && !s.person && choose(
      id,
      s.text ?? '',
      options,
      label,
      (text) => void patch({ text, active: 0 }),
      Math.min(s.active ?? 0, Math.max(0, options.length - 1)),
      (active) => void patch({ active }),
      save([selection]),
      () => pick(null),
      !!s.busy,
    ),
    person && h('p', { className: 'FaceTagger_Name' }, label(person)),
    active?.identified && h(Button, {
      type: 'button',
      disabled: !!s.busy,
      onClick: () =>
        void job(async () => {
          await removeTag(store, active.entity.eid)
          void patch({ person: null, rejected: [] })
        }),
    }, 'Remove tag'),
    !!review.length && s.person && similar(
      api,
      review,
      crops,
      () => void save(review.map((row) => row.face))(s.person!),
      (face) => void patch({ rejected: [...s.rejected ?? [], face] }),
      !!s.busy,
    ),
    (s.say || issue) && h('p', { role: 'status' }, s.say || issue),
  )
}

/** Mount the tagger in a page with a local graph for its controls. */
export let bindFaceTagger = (
  root: HTMLElement,
  props: FaceTaggerProps,
): () => void => {
  let front = client(loadVocab(uxDoc), [], { vault: false, wireVault: false })
  let ui = surface(root)
  ui.draw(h(FaceTagger, { ...props, front }))
  return () => {
    ui.close()
    front.close()
  }
}
