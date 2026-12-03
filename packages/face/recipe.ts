import { link } from '@yaks/edge'
import { type Bundle, derivedEid, identityEid } from '@yaks/graph'
import { line } from '@yaks/query'

/** The photo import workflow's identity within an app store. */
export let photoWorkflow: string = derivedEid('workflow|photo-import')

let call = (name: string, args: Record<string, unknown>): Bundle => ({
  entity: { eid: '$call' },
  call: { to: identityEid('tool', [name]), args },
})

let photo = '$photo .blob .face_import'

export let photoTypes: string[] = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/tiff',
  'image/avif',
  'image/heic',
  'image/heif',
]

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

let scan: Stage = {
  name: 'scan',
  title: 'Find faces and crop portraits',
  match: photo + ' !photo_scanned',
  write: [call('face_scan_photo', { photo: '$photo' })],
}

let stages: Stage[] = [
  intake('uploads', 'Queue photo uploads', false),
  intake('opted', 'Queue authorized photo uploads', true),
  { ...scan, after: ['uploads', 'opted'] },
  {
    name: 'index',
    title: 'Index faces with permission',
    match: photo + '.authorized=true .photo_scanned !photo_indexed',
    write: [call('face_index_photo', { photo: '$photo', authorized: true })],
    after: ['scan'],
  },
]

let stepId = (name: string) => derivedEid(`${photoWorkflow}|${name}`)

/** The step that identifies the current recipe. */
export let photoScanStep: string = stepId('scan')

/** A workflow shared by an app's uploaded photos. Each photo gets a case.
 * Scanning and optional indexing each record one call per photo. */
let recipe = (stages: Stage[], retired: string[] = []): Bundle[] => [
  ...retired.map((name) => ({
    entity: { eid: stepId(name) },
    $delete: true,
  })),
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
        step: { match, write, when: 'write' },
      },
      link(photoWorkflow, 'contains', eid),
      ...(after ?? []).map((name) => link(eid, 'requires', stepId(name))),
    ]
  }),
]

export let photoRecipe = (replace = false): Bundle[] =>
  recipe(
    stages,
    replace ? ['detect', 'crop', 'embed', 'review', 'confirm'] : [],
  )

/** An app's upload workflow when the space owner directs automatic matching. */
export let automaticPhotoRecipe = (group = false): Bundle[] =>
  recipe([
    {
      name: 'images',
      title: 'Queue uploaded photos',
      match: '$photo .blob !face_import; $upload .attachment.blob=$photo ' +
        line`.attachment.mime=${photoTypes}`,
      write: [importPhoto('$photo')],
    },
    { ...scan, after: ['images'] },
    {
      name: 'automatic-index',
      title: 'Match faces when recognition is enabled',
      match: photo + ' .photo_scanned !photo_indexed',
      write: [
        call('face_index_photo', {
          photo: '$photo',
          ...group ? { copies: true } : {},
        }),
      ],
      after: ['scan'],
    },
    {
      name: 'automatic-match',
      title: 'Apply confident matches',
      match:
        '$face .face .face_embedded !identified !face_copy .face.photo=$photo; $photo !faces_set_aside' +
        (group ? ' .photo_signature.aspect=$aspect' : ''),
      write: [call('face_match', { face: '$face', ...group ? { group } : {} })],
    },
    {
      name: 'match-confirmed-tag',
      title: 'Match a confirmed tag to earlier photos',
      match:
        '$face .face .face_embedded .identified.at=$tagged !identified.score !identified.person.face_group.sample !face.photo.faces_set_aside.at',
      write: [
        call('face_match', {
          face: '$face',
          from_tag: true,
          ...group ? { group } : {},
        }),
      ],
    },
  ], ['index'])

let namingWorkflow = derivedEid('workflow|face-names')

/** The workflow step that requests a candidate name from documentary clues. */
export let faceNameStep: string = derivedEid(namingWorkflow + '|ask')

/** The same request and evidence workflow for apps, agents and operators. */
export let faceNameRecipe = (): Bundle[] => {
  let reply = derivedEid(namingWorkflow + '|record')
  return [
    {
      entity: { eid: namingWorkflow },
      workflow: {},
      doc: { title: 'Suggest names from photos' },
    },
    {
      entity: { eid: faceNameStep },
      doc: { title: 'Read the photo and clues' },
      step: {
        match:
          '$request .face_name_request.photo=$photo !completed !cancelled; ' +
          '$photo !faces_set_aside',
        write: [call('face_propose_name', { request: '$request' })],
        when: 'write',
      },
    },
    {
      entity: { eid: reply },
      doc: { title: 'Record the proposed name' },
      step: {
        match:
          '$request .face_name_request.photo=$photo !completed !cancelled; ' +
          '$photo !faces_set_aside; ' +
          '$session .session.source=$request; ' +
          '$answer .entry.session=$session (.output|.refusal) .content',
        write: [
          call('face_record_name', { request: '$request', answer: '$answer' }),
        ],
        when: 'write',
      },
    },
    link(namingWorkflow, 'contains', faceNameStep),
    link(namingWorkflow, 'contains', reply),
    link(reply, 'requires', faceNameStep),
  ]
}
