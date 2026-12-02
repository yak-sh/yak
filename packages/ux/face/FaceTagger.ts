import { type Client, client } from '@yaks/client'
import { type Bundle, derivedEid, mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { surface } from '@yaks/react/draw'
import { Button, Choices, Field, Form, Rows } from '@yaks/ui/parts'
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
  confirmGroup,
  confirmTags,
  type Face,
  faces,
  fillPortrait,
  type Frame,
  lookup,
  type Match,
  mergeGroup,
  type NameClue,
  type Portrait,
  rankPeople,
  removeTag,
  type TagStore,
} from './tags.ts'
import { NameProposal } from './NameProposal.ts'
import { reviewGroups, useReviewFaces } from './review.ts'

export type { Face, TagStore } from './tags.ts'
export { reviewGroups, useReviewFaces, useUnnamedFaces } from './review.ts'
export {
  asideFaces,
  confirmGroup,
  confirmTags,
  faceFinds,
  faces,
  faceSuggestions,
  fillPortrait,
  lookup,
  mergeGroup,
  rejectTag,
  removeTag,
} from './tags.ts'

export type FaceTaggerProps = {
  store: TagStore
  api: URL
  photo: Frame
  /** The component that identifies which of the app's entities are people. */
  people: string
  label?: (person: Bundle) => string
  portrait?: Portrait
  createPerson?: (name: string) => Record<string, unknown>
  suggestNames?: boolean
  /** Evidence for naming an unnamed group or an untagged face, by its eid. */
  nameClues?: (target: string, photo: Frame) => NameClue[] | Promise<NameClue[]>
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
  naming?: boolean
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
    {
      className: 'FaceTagger_People',
      onCancel: close,
      overlay: { blur: false },
    },
    h(
      Form.Field,
      null,
      h(Form.Label, { htmlFor: id }, 'Who is this?'),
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
          if (event.key == 'Enter' && people[active]) {
            event.preventDefault()
            void pick(people[active].entity.eid)
          }
          if (
            (event.key == 'ArrowDown' || event.key == 'ArrowUp') &&
            people.length
          ) {
            event.preventDefault()
            cursor(
              (active + people.length + (event.key == 'ArrowDown' ? 1 : -1)) %
                people.length,
            )
          }
        },
      }),
    ),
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
    createPerson = (name) => ({ [people]: {}, doc: { title: name } }),
    suggestNames,
    nameClues,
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
  let [marked] = useRows(store, line`.entity.eid=${photo.eid} .faces_set_aside`)
  let [found, show] = useState<Match[]>([])
  let [issue, report] = useState('')
  let selection = marked ? undefined : s.face
  let active = rows.find((row) => row.entity.eid == selection)
  let model = active?.face_embedded?.model
  let assigned = selection ? s.person ?? active?.identified?.person : undefined
  let [person] = useRows(store, line`.entity.eid=${assigned ?? key} *`)
  let group = person?.face_group && !person.face_merged
    ? person.entity.eid
    : undefined
  let labelPerson = (row: Bundle) =>
    row.face_group ? 'Unnamed person ' + row.entity.eid.slice(0, 6) : label(row)

  useEffect(() => {
    if (firstFace) {
      void patch({
        face: firstFace,
        person: null,
        rejected: [],
        text: '',
        active: 0,
        naming: null,
      })
    }
  }, [firstFace])
  useEffect(() => {
    show([])
    report('')
    if (!selection) return
    let stop = new AbortController()
    lookup(api, selection, !!assigned, stop.signal)
      .then((answer) => {
        if (!stop.signal.aborted) show(answer)
      })
      .catch((error) => {
        if (!stop.signal.aborted) report(String(error.message ?? error))
      })
    return () => stop.abort()
  }, [api, selection, assigned, model])

  let search = useCallback(
    (q: string, _limit: number, signal?: AbortSignal) =>
      signal?.aborted ? Promise.resolve([]) : store.query(q),
    [store],
  )
  let canChoose = s.naming || (!s.person && !group)
  let searchLine = !selection || !canChoose ? '' : [
    s.text?.trim() ? encodeURIComponent(JSON.stringify(s.text.trim())) : '',
    '.' + people,
    '*',
    '.limit=12',
  ].filter(Boolean).join(' ')
  let choices = useHits(searchLine, 12, search)
  let crops = useReviewFaces(
    store,
    selection && found.length
      ? line`.entity.eid=${found.map((row) => row.face)} .face ?portrait`
      : '',
  )
  let shown = new Set(crops.map((row) => row.entity.eid))
  let eligible = found.filter((match) => shown.has(match.face))
  let proposed = !assigned && !s.text?.trim()
    ? eligible.flatMap((match) => match.person ? [match.person] : [])
    : []
  let preferred = useHits(
    proposed.length
      ? `${line`.entity.eid=${proposed}`} (.${people}|.face_group) !face_merged *`
      : '',
    12,
    search,
    0,
  )
  let groups = useRows(
    store,
    selection && s.naming ? reviewGroups + ' * .limit=12' : '',
  )
  let options = rankPeople([...choices, ...preferred, ...groups], eligible)
    .filter((row) => row.entity.eid != group)
  let likely = !s.text && !assigned && eligible[0]?.score >= 0.55
    ? options.find((row) => row.entity.eid == eligible[0]?.person)
    : undefined

  let review = assigned
    ? eligible.filter((match) =>
      !match.person && match.score >= 0.55 && !s.rejected?.includes(match.face)
    )
    : []
  let pick = (eid: string | null) => {
    if (s.busy) return
    void patch({
      face: eid,
      text: '',
      active: 0,
      person: null,
      rejected: [],
      say: '',
      naming: null,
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
  let write = async (act: () => Promise<void>, after?: () => Promise<void>) => {
    void patch({ say: 'Saving…' })
    try {
      await act()
    } catch (error) {
      void patch({ say: String((error as Error)?.message ?? error) })
      return
    }
    void patch({ say: 'Saved.' })
    try {
      await after?.()
    } catch (error) {
      void patch({
        say: 'Tag saved. ' + String((error as Error)?.message ?? error),
      })
    }
  }
  let save = (selected: string[]) => (person: string) =>
    write(
      () => confirmTags(store, selected.map((face) => ({ face, person }))),
      async () => {
        if (
          portrait &&
          !options.find((row) => row.entity.eid == person)?.face_group &&
          person != group
        ) {
          await fillPortrait(store, person, portrait)
        }
      },
    )
  let startGroup = (selected: string[]) =>
    write(async () => {
      await confirmGroup(store, selected)
    })
  let move = (target: string, create?: Record<string, unknown>) => {
    if (!group) return
    void patch({ naming: null, text: '', rejected: [] })
    return write(() =>
      mergeGroup(
        store,
        group,
        target,
        create,
        rows.filter((row) => row.identified?.person == group)
          .map((row) => row.entity.eid),
      ), async () => {
      if (
        portrait && !options.find((row) => row.entity.eid == target)?.face_group
      ) {
        await fillPortrait(store, target, portrait)
      }
    })
  }
  return h(
    'section',
    { className: 'FaceTagger', 'aria-label': 'Tag faces' },
    stage(
      photo,
      marked ? [] : untagged ? rows.filter((row) => !row.identified) : rows,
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
      'Confirm ' + labelPerson(likely),
    ),
    selection && canChoose && choose(
      id,
      s.text ?? '',
      options,
      labelPerson,
      (text) => void patch({ text, active: 0 }),
      Math.min(s.active ?? 0, Math.max(0, options.length - 1)),
      (active) => void patch({ active }),
      s.naming ? (target) => move(target) : save([selection]),
      () => pick(null),
      !!s.busy,
    ),
    selection && !assigned && h(Button, {
      type: 'button',
      disabled: !!s.busy,
      onClick: () => void startGroup([selection]),
    }, 'Keep as unnamed person'),
    person && h('p', { className: 'FaceTagger_Name' }, labelPerson(person)),
    group && !s.naming && h(Button, {
      type: 'button',
      disabled: !!s.busy,
      onClick: () => void patch({ naming: true, text: '', active: 0 }),
    }, 'Name or merge this group'),
    group && s.naming && s.text?.trim() && h(Button, {
      type: 'button',
      disabled: !!s.busy,
      onClick: () => void move(mint(), createPerson(s.text!.trim())),
    }, 'Create ' + s.text.trim()),
    group && suggestNames && h(NameProposal, {
      store,
      target: { group },
      photo,
      clues: nameClues,
      job,
      busy: !!s.busy,
      keep: (name) => void patch({ naming: true, text: name, active: 0 }),
    }),
    selection && !assigned && suggestNames && h(NameProposal, {
      key: selection,
      store,
      target: { face: selection },
      photo,
      clues: nameClues,
      job,
      busy: !!s.busy,
      keep: (name) => void patch({ text: name, active: 0 }),
    }),
    active?.identified && h(Button, {
      type: 'button',
      disabled: !!s.busy,
      onClick: () =>
        void write(async () => {
          await removeTag(store, active.entity.eid)
          void patch({ person: null, rejected: [] })
        }),
    }, 'Remove tag'),
    !!review.length && assigned && !s.naming && similar(
      api,
      review,
      crops,
      () => void save(review.map((row) => row.face))(assigned),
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
