import { link } from '@yaks/edge'
import { type Bundle, derivedEid, identityEid } from '@yaks/graph'

/** The photo import workflow's identity within an app store. */
export let photoWorkflow: string = derivedEid('workflow|photo-import')

let call = (name: string, args: Record<string, unknown>): Bundle => ({
  entity: { eid: '$call' },
  call: { to: identityEid('tool', [name]), args },
})

let photo = '$photo .blob .face_import'

type Stage = {
  name: string
  title: string
  match: string
  write: Bundle[]
  after?: string[]
}

/** The import modes the photo drop zone uses for its resumable queues. */
export let photoGroup = (authorized: boolean): string =>
  authorized ? 'recognize-photos' : 'crop-photos'

/** Queue an uploaded blob. Authorization is only included for a photo
 * whose required notices, consent and releases have been documented. */
export let importPhoto = (eid: string, authorized = false): Bundle => ({
  entity: { eid },
  face_import: authorized ? { authorized: true } : {},
})

let intake = (name: string, title: string, authorized: boolean): Stage => ({
  name,
  title,
  match: `$photo .blob ${
    authorized
      ? '(!face_import.authorized|.face_import.authorized=false)'
      : '!face_import'
  }; $upload .attachment.group=${
    photoGroup(authorized)
  } .attachment.blob=$photo`,
  write: [importPhoto('$photo', authorized)],
})

let stages: Stage[] = [
  intake('uploads', 'Queue photo uploads', false),
  intake('opted', 'Queue authorized photo uploads', true),
  {
    name: 'detect',
    title: 'Find faces',
    match: photo,
    write: [call('face_detect', { photo: '$photo', crop: false })],
    after: ['uploads', 'opted'],
  },
  {
    name: 'crop',
    title: 'Crop portraits',
    match: photo + '; $face .face.photo=$photo !portrait',
    write: [call('face_crop', { face: '$face' })],
    after: ['detect'],
  },
  {
    name: 'embed',
    title: 'Index faces with permission',
    match: photo +
      '.authorized=true; $face .face.photo=$photo .portrait !face_embedded',
    write: [call('face_embed', { face: '$face', authorized: true })],
    after: ['crop'],
  },
  {
    name: 'review',
    title: 'Ask a person to review each face',
    match: photo + '; $face .face.photo=$photo .portrait !identified',
    write: [{
      entity: { eid: '$review' },
      task: {},
      doc: { title: 'Identify face' },
      face_review: { face: '$face' },
    }],
    after: ['crop'],
  },
  {
    name: 'confirm',
    title: 'Keep the confirmed tag',
    match: photo +
      '; $face .face.photo=$photo .identified; $review .face_review.face=$face !completed',
    write: [{ entity: { eid: '$review' }, completed: {} }],
    after: ['review'],
  },
]

let stepId = (name: string) => derivedEid(`${photoWorkflow}|${name}`)

/** A workflow shared by an app's uploaded photos. Each photo gets a case.
 * Detection, cropping and indexing write individually visible calls. */
export let photoRecipe = (): Bundle[] => [
  {
    entity: { eid: photoWorkflow },
    workflow: {},
    doc: { title: 'Photo import' },
  },
  ...stages.flatMap(({ name, title, match, write, after }) => {
    let eid = stepId(name)
    return [
      {
        entity: { eid },
        doc: { title },
        step: { match, write, when: 'commit' },
      },
      link(photoWorkflow, 'contains', eid),
      ...(after ?? []).map((name) => link(eid, 'requires', stepId(name))),
    ]
  }),
]
