import { h } from 'preact'
import { AppShell } from '@yaks/ui/parts'
import { useRows } from '@yaks/ux'

const fields = (photo, metadata) =>
  [
    ['Date', photo.date],
    ['Place', photo.place],
    ['Taken', metadata.taken_at],
    [
      'Camera',
      [metadata.camera_make, metadata.camera_model].filter(Boolean).join(' '),
    ],
    [
      'Location',
      metadata.latitude != null && metadata.longitude != null
        ? [metadata.latitude, metadata.longitude].join(', ')
        : undefined,
    ],
    [
      'Altitude',
      metadata.altitude == null ? undefined : metadata.altitude + ' m',
    ],
    ['Orientation', metadata.orientation],
    ['Keywords', metadata.keywords?.join(', ')],
    ['People in metadata', metadata.people?.join(', ')],
    ['Credit', photo.credit],
    ['Rights', photo.rights],
  ].filter(([, value]) => value !== undefined && value !== null && value !== '')

export function PhotoDetails({ archive, options, faces, photo, close }) {
  const record = archive.record
  const [held] = useRows(
    options.store,
    photo.eid ? `.entity.eid=${photo.eid} ?metadata` : '',
  )
  const metadata = held?.metadata ?? {}
  const original = photo.fallback ?? photo.url
  const people = [
    ...new Set([
      ...faces.flatMap((row) =>
        row.identified?.person ? [row.identified.person] : []
      ),
      ...archive.people,
    ]),
  ].map(options.person).filter(Boolean)
  return h(
    AppShell.Panel,
    {
      className: 'FaceReview_DetailsPanel',
      mod: 'end',
      'aria-label': 'Photo details',
    },
    record.doc.body &&
      h('p', { className: 'FaceReview_Caption' }, record.doc.body),
    metadata.caption && metadata.caption !== record.doc.body &&
      h('p', { className: 'FaceReview_Caption' }, metadata.caption),
    h(
      'dl',
      { className: 'FaceReview_Metadata' },
      fields(record, metadata).flatMap(([key, value]) => [
        h('dt', { key: key + '-term' }, key),
        h('dd', { key, className: 'FaceReview_MetadataValue' }, value),
      ]),
      archive.source && [
        h('dt', { key: 'source-term' }, 'Source'),
        h(
          'dd',
          { key: 'source', className: 'FaceReview_MetadataValue' },
          h(
            'a',
            { href: archive.source.href, onClick: close },
            archive.source.title,
          ),
        ),
      ],
    ),
    people.length > 0 &&
      h(
        'div',
        { className: 'FaceReview_PersonLinks' },
        h('strong', null, 'People'),
        ...people.map((person) =>
          h('a', {
            key: person.eid,
            href: archive.personHref(person.eid),
            onClick: close,
          }, options.name(person))
        ),
      ),
    h(
      'div',
      { className: 'FaceReview_PhotoLinks' },
      original &&
        h(
          'a',
          { href: original, target: '_blank', rel: 'noopener' },
          'Open original image',
        ),
      /^https:\/\//i.test(record.original_url ?? '') &&
        h(
          'a',
          { href: record.original_url, target: '_blank', rel: 'noopener' },
          'Original source',
        ),
    ),
  )
}

export function PhotoGrid({ store, photos, photoUrl, href }) {
  const addresses = [
    ...new Set(
      photos.map((row) => row.face_blob ?? row.image)
        .filter((value) => /^[a-f0-9]{64}$/.test(value)),
    ),
  ].slice(0, 80)
  const scanned = useRows(
    store,
    addresses.length ? `.entity.eid=${addresses.join(',')} .photo_scanned` : '',
  )
  const counts = new Map(
    scanned.map((row) => [row.entity.eid, row.photo_scanned.count]),
  )
  return photos.length
    ? photos.map((photo) => {
      const title = photo.doc.title || 'Archive photo'
      const count = counts.get(photo.face_blob ?? photo.image)
      const summary = [
        title,
        count ? count + (count === 1 ? ' face' : ' faces') : '',
      ].filter(Boolean).join(' · ')
      return h(
        'a',
        {
          className: 'FaceReview_GridPhoto',
          key: photo.eid,
          href: href(photo.eid),
          'data-record-id': photo.eid,
          title: summary,
          'aria-label': summary,
        },
        photo.image
          ? h('img', {
            className: 'FaceReview_GridImage',
            src: photoUrl(photo.image),
            loading: 'lazy',
            alt: '',
          })
          : h('div', { className: 'FaceReview_GridEmpty' }, title),
        h('span', { className: 'FaceReview_GridLabel' }, summary),
      )
    })
    : h(
      'p',
      { className: 'meta' },
      'Add a photograph to start the family gallery.',
    )
}
