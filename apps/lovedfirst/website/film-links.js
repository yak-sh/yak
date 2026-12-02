export let filmPage = (slug) =>
  /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug ?? '') ? `film?film=${slug}` : ''

let hash = (value) => /^[0-9a-f]{64}$/.test(value ?? '')

export let filmDate = (at) =>
  new Intl.DateTimeFormat('en', {
    dateStyle: 'long',
    timeZone: 'America/Detroit',
  }).format(new Date(at))

export let mediaPath = (item, small = false) =>
  hash(item.admin_blob)
    ? `/website-admin/gallery-media/${item.admin_blob}`
    : hash(item.blob_hash)
    ? `api/blob/${item.blob_hash}`
    : (small ? item.thumb || item.asset : item.asset) || ''
