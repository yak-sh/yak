---
doc:
  title: Photo Import and Face Tagging
guide:
  slug: photos
  brief: folder uploads, face boxes, portrait crops, optional face recognition, and confirmation
  description: >-
    Add a resumable photo-folder drop zone and a live face tagger to an app.
    Install the photo import workflow with detection, portrait crops and
    optional indexing. Enable recognition in the space's Settings after
    agreeing to its terms. Confirm suggested people and fill portraits
    using the app's existing person records.
---

# Photo Import and Face Tagging

Add a folder drop zone to a photo app with `bindFaceImport`. Photos upload with
progress and resume if the page reconnects. Each finished upload starts a
workflow. The workflow finds face rectangles, saves JPEG portrait crops, and
puts the faces in a review queue.

## Folder import and review

Mount the importer where app editors can upload photos. Pass the component your
app uses for people and a function that reads each person's display name. The
example uses `individual{first, last, photo}`. Replace these names with the
words of your own app.

```js ignore
import store from './api/client.js'
import { bindFaceImport } from '@yaks/face/import'

const unmount = await bindFaceImport(document.querySelector('#photos'), {
  store,
  api: new URL('./api/', location.href),
  people: 'individual',
  label: ({ individual }) =>
    [individual.first, individual.last].filter(Boolean).join(' '),
  portrait: { component: 'individual', property: 'photo' },
})
```

The tagger draws face boxes on the photo and searches the app's people when you
select a box. Selecting a person confirms the tag. If recognition is enabled,
the closest confirmed matches appear first. After confirming a person, review
similar untagged faces from this and other photos. Reject any incorrect
suggestions before confirming the rest. Remove a tag to put the face back in the
review queue. An empty person portrait fills from the highest-scoring confirmed
crop. An existing portrait stays in place.

Choose **Keep as unnamed person** when you recognize a face but do not know the
name. Confirm other matches to add them to that person. To revisit one, open
**Unnamed people** and choose **Review group**. **Name or merge this group**
moves the faces to another unnamed group, an existing person, or a new person.
Supply `createPerson(name)` to return the app components for a new person when
the app uses specific name fields.

**Suggest a name from photo clues** sends the selected photo and evidence to a
vision model. It is offered on an untagged face and on an unnamed group, and
displays the evidence beside any proposed name. The reviewer can use the
suggestion or dismiss it. Pass `nameClues(target, photo)`, where `target` is the
face or group eid, to supply relevant app records or a scan of the back of a
photo. Each clue can include `label`, `text`, a `source` entity id and an
`image` blob eid.

To tag faces on a single photo, use `bindFaceTagger` from `@yaks/ux/face-tagger`
with the same options and `photo: {eid, url, alt}`. Use the upload's returned
blob eid and URL. The mount functions return a cleanup function for when the
view closes.

## Recognition and consent

Detection and portrait crops are available in every space. Recognition is off
until a space owner enables it in Settings and accepts the terms shown there.
Before asking for recognition, obtain and document the required permissions for
the faces in the folder. The space setting is the owner's acknowledgement. Each
import still needs authorization for the photos it contains.
[Terms of service](https://yaks.app/terms#face-recognition)

Pass `authorized: true` to `bindFaceImport` only after the app's user explicitly
authorizes recognition for the selected folder. Import with the default options
for detection and portraits alone. Uploads keep their authorization mode when
they resume. The workflow computes suggested people from confirmed tags whenever
someone opens review. Confirmations and removals are recorded as the person who
performed them.

## Workflow and app data

The importer installs `photoRecipe()` from `@yaks/face/recipe`. Each imported
photo's `face_import{authorized}` starts a case. The case calls
`face_scan_photo` once to find and crop faces and, when authorized,
`face_index_photo` once to index them. The review queue reads faces with a
portrait that still need a confirmed person.

`face{photo, box, score}` points at the original blob. The face's
`portrait{artifact, batch, offset, bytes}` gives the crop's address and where
its JPEG is stored. Read the JPEG at `./api/blob/<artifact>`.
`identified{person, by, at}` points at the app's person entity. To use the same
steps from your own workflow, upload a blob and write
`importPhoto(eid, authorized)` from the recipe package. The recipe assigns one
case per blob address.

The name suggestion workflow can use a source photo's embedded caption, capture
date and tagged people as clues. A tag listing people in a group photo gives no
positions. Portrait JPEGs omit source metadata, including GPS. Read the original
with [upload metadata](files.md#embedded-file-metadata).

`face_group{sample, touched}` is an unnamed person. Each confirmed face points
at it through `identified{person, by, at}`. A merge records
`face_merged{person}` and moves the confirmed faces together. Assistants and
apps can submit `face_name_request{group, photo, clues}`, or
`face_name_request{face, photo, clues}` for one untagged face. The naming
workflow reads the photo and the clue evidence, then saves
`face_name_suggestion{name, clues}` on the request for review. It never tags a
face.

See [Files and Uploads](./files) for upload limits and resumable queues.

The guide's map is at <https://yaks.app/docs.md>.
