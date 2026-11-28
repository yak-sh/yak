import { type Client, client } from '@yaks/client'
import type { UploadInput, UploadQueue } from '@yaks/client/uploads'
import { derivedEid } from '@yaks/graph'
import { line } from '@yaks/query'
import { surface } from '@yaks/react/draw'
import { Button, Rows } from '@yaks/ui/parts'
import { loadVocab } from '@yaks/vocab'
import { createElement as h, type JSX } from 'react'
import { useRows } from '@yaks/ux'
import {
  type Face,
  FaceTagger,
  type FaceTaggerProps,
  type TagStore,
} from '@yaks/ux/face-tagger'
import { bindUploads } from '@yaks/ux/upload'
import { uxDoc } from '@yaks/ux/vocab'
import {
  faceNameRecipe,
  faceNameStep,
  photoGroup,
  photoRecipe,
  photoScanStep,
  photoWorkflow,
} from './recipe.ts'

export type ImportStore = TagStore & {
  uploads: (group: string) => Promise<UploadQueue>
}

export type FaceImportProps =
  & Omit<FaceTaggerProps, 'store' | 'photo' | 'firstFace' | 'untagged'>
  & {
    store: ImportStore
    /** True only after the person authorizes recognition for this folder. */
    authorized?: boolean
  }

let accept =
  'image/jpeg,image/png,image/webp,image/gif,image/tiff,image/avif,.heic,.heif'
let raster = (entry: UploadInput) => {
  let file = 'file' in entry ? entry.file : entry
  return accept.split(',').includes(file.type) ||
    /\.(jpe?g|png|webp|gif|tiff?|avif|hei[cf])$/i.test(file.name)
}

type Picked = { photo: string; face: string; group?: boolean }
let stateId = derivedEid('page|face-import')

/** The live review queue produced by the photo workflow. */
let Review = (
  { front, ...opts }: FaceImportProps & { front: Client },
): JSX.Element => {
  let faces = useRows(
    opts.store,
    '.face .portrait !identified .limit=100',
  ) as Face[]
  let unnamed = useRows(opts.store, '.face_group !face_merged .limit=100')
  let samples = unnamed.flatMap((row) => {
    let face = (row.face_group as { sample?: string }).sample
    return face ? [face] : []
  })
  let members = useRows(
    opts.store,
    line`.entity.eid=${samples.length ? samples : [stateId]} .face ?portrait`,
  ) as Face[]
  let select = (row: Face, group = false) =>
    void front.mutate([{
      entity: { eid: stateId },
      FaceImport: { photo: row.face.photo, face: row.entity.eid, group },
    }])
  let tile = (row: Face, label: string, action: string, group = false) =>
    h(
      Rows.Item,
      { key: row.entity.eid },
      h(
        Rows.Main,
        null,
        row.portrait && h('img', {
          width: 48,
          height: 48,
          alt: '',
          src: new URL('blob/' + row.portrait.artifact, opts.api).href,
        }),
      ),
      h(
        Rows.Actions,
        null,
        h(Button, {
          type: 'button',
          'aria-label': label,
          onClick: () => select(row, group),
        }, action),
      ),
    )
  let [state] = useRows(front, '.FaceImport')
  let chosen = state?.FaceImport as Picked | undefined
  return h(
    'section',
    { className: 'FaceImport_Review', 'aria-label': 'Faces to review' },
    h('h2', null, 'Faces to review'),
    faces.length
      ? h(
        Rows,
        {},
        ...faces.map((row, i) => tile(row, `Review face ${i + 1}`, 'Review')),
      )
      : h('p', null, 'No faces waiting for review.'),
    !!members.length &&
      h(
        'section',
        { 'aria-label': 'Unnamed people' },
        h('h2', null, 'Unnamed people'),
        h(
          Rows,
          {},
          ...members.map((row, i) =>
            tile(row, `Review unnamed person ${i + 1}`, 'Review group', true)
          ),
        ),
      ),
    chosen && h(FaceTagger, {
      ...opts,
      front,
      photo: {
        eid: chosen.photo,
        url: new URL('blob/' + chosen.photo, opts.api).href,
      },
      firstFace: chosen.face,
      untagged: !chosen.group,
      suggestNames: true,
    }),
  )
}

/** Mount the dedicated resumable folder uploads and their live review queue. */
export let bindFaceImport = async (
  root: HTMLElement,
  opts: FaceImportProps,
): Promise<() => void> => {
  let { store, authorized = false } = opts
  let installed = await store.query(
    line`.entity.eid=${[
      photoWorkflow,
      photoScanStep,
      faceNameStep,
    ]} (.workflow|.step)`,
  )
  if (!installed.some((row) => row.entity.eid == photoScanStep)) {
    await store.apply(
      photoRecipe(installed.some((row) => row.entity.eid == photoWorkflow)),
    )
  }
  if (!installed.some((row) => row.entity.eid == faceNameStep)) {
    await store.apply(faceNameRecipe())
  }
  // Resume both groups. Only the active mode takes new files.
  let [own] = await Promise.all([
    store.uploads(photoGroup(authorized)),
    store.uploads(photoGroup(!authorized)),
  ])
  let waiting = root.ownerDocument.createElement('div')
  let review = root.ownerDocument.createElement('div')
  root.append(waiting, review)
  let off = bindUploads(waiting, {
    ...own,
    add: (files) => {
      let accepted = Array.from(files).filter(raster)
      return accepted.length
        ? own.add(accepted)
        : Promise.reject(new Error('Choose a folder with photos'))
    },
  }, { accept, label: 'Import photos' })
  let front = client(loadVocab(uxDoc), [], {
    vault: false,
    wireVault: false,
  })
  let ui = surface(review)
  ui.draw(h(Review, { ...opts, front }))
  return () => {
    off()
    ui.close()
    front.close()
    waiting.remove()
    review.remove()
  }
}
