let section = (title, content, actions = '') =>
  '<section class="Profile_Section"><h4 class="Profile_Heading">' + title +
  '</h4>' + content + actions + '</section>'

export let archiveButton = (action, id, label, E) =>
  '<button class="Button Surface_Press Button-quiet" type="button" data-action="' +
  E(action) + '" data-id="' + E(id) + '">' + E(label) + '</button>'

let actions = (buttons) =>
  buttons && '<div class="Profile_ArchiveActions">' + buttons + '</div>'

let list = (items, style) =>
  '<ul class="Profile_ArchiveList ' + style + '">' +
  items.map((item) => '<li>' + item + '</li>').join('') + '</ul>'

let card = (href, content, E, style = '') =>
  '<a class="Card Profile_ArchiveCard ' + style + '" data-route href="' +
  E(href) + '">' + content + '</a>'

let thumb = (src, E, style, alt = '') =>
  '<img class="' + style + '" src="' + E(src) +
  '" alt="' + E(alt) + '" loading="lazy" decoding="async">'

let label = (title, meta, E) =>
  '<strong class="Profile_ArchiveName">' + E(title) + '</strong>' +
  (meta ? '<span class="Profile_ArchiveMeta">' + E(meta) + '</span>' : '')

export let archiveSections = (p, options) => {
  let {
    archive,
    media,
    writable,
    name,
    photoHref,
    recordHref,
    image,
    cropUrl,
    photoActions,
    escape: E,
  } = options
  if (!archive || !media) return ''
  let action = (key, title) => archiveButton(key, p.eid, title, E)
  let photos = media.photos.map((photo) => {
    let title = photo.doc?.title || 'Photo of ' + name(p)
    let src = image(photo)
    return card(
      photoHref(photo.eid),
      (src ? thumb(src, E, 'Profile_PhotoImage') : '') +
        label(title, [photo.date, photo.place].filter(Boolean).join(' · '), E),
      E,
    )
  })
  let crops = media.crops.map(({ crop, photo }) => {
    let title = photo?.doc?.title || 'Photo of ' + name(p)
    let img = thumb(cropUrl(crop), E, 'Profile_FaceImage')
    return photo
      ? '<a class="Card Profile_FaceCard" data-route href="' +
        E(photoHref(photo.eid)) + '" aria-label="' +
        E('Open ' + title) + '">' + img + '</a>'
      : thumb(cropUrl(crop), E, 'Profile_FaceImage', 'Face of ' + name(p))
  })
  let documents = [
    ...archive.documents.map((doc) => ({
      ...doc,
      href: recordHref('documents', doc.eid),
    })),
    ...archive.sourceOnly.map((source) => ({
      ...source,
      href: recordHref('research', source.eid),
    })),
  ].map((record) =>
    card(
      record.href,
      label(record.doc?.title || 'Archive record', record.date, E),
      E,
      'Profile_RecordCard',
    )
  )
  let empty = (text) => '<p class="Profile_Empty">' + text + '</p>'
  return section(
    'Photos',
    photos.length ? list(photos, 'Profile_Photos') : empty('No photos yet.'),
    writable
      ? actions(
        action('photoadd', 'Add photo') + action('photoattach', 'Link photo'),
      ) +
        (photoActions?.(p) ?? '')
      : '',
  ) +
    (crops.length ? section('Face crops', list(crops, 'Profile_Faces')) : '') +
    section(
      'Documents',
      documents.length ? list(documents, '') : empty('No documents yet.'),
      writable
        ? actions(
          action('docadd', 'Add document') +
            action('docattach', 'Link document'),
        )
        : '',
    )
}
