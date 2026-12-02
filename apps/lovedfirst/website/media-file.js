let addressPattern = /^[0-9a-f]{64}(?:\/(?:[0-9a-f]{64}|[0-9a-f-]{36}))?$/
let assetPattern =
  /^api\/blob\/([0-9a-f]{64}(?:\/(?:[0-9a-f]{64}|[0-9a-f-]{36}))?)(?:\?|$)/
let routePattern = /^(.*)\/media-file\/([0-9a-f-]{36})\/([^?]+)$/

export let isAddress = (value) =>
  typeof value === 'string' && addressPattern.test(value)
export let fileFields = ['admin_blob', 'blob_hash', 'asset', 'thumb']
export let fileState = (item) =>
  Object.fromEntries(
    fileFields.filter((key) => item[key]).map((key) => [key, item[key]]),
  )
export let websiteAddress = (item) =>
  item.asset?.match(assetPattern)?.[1] ?? item.blob_hash
export let photoHash = (item) => websiteAddress(item)?.split('/')[0]
export let mediaKey = (item) =>
  item.admin_blob
    ? 'admin:' + item.admin_blob
    : photoHash(item)
    ? 'website:' + photoHash(item)
    : item.asset ?? item.original

export let uploadedFile = (receipt, photo) => {
  let address = receipt.eid + '/' + receipt.attachment
  if (!isAddress(address)) {
    throw new Error('The upload did not return a file address.')
  }
  let asset = 'api/blob/' + address
  return photo
    ? { asset: asset + '?width=960', thumb: asset + '?width=360' }
    : { asset }
}

export let swappedPhotos = (photos, before, after) => {
  if (!isAddress(before) || !isAddress(after)) return
  let old = before.split('/')[0]
  if (
    !photos?.some(({ blob }) => isAddress(blob) && blob.split('/')[0] === old)
  ) return
  return photos.map((photo) =>
    isAddress(photo.blob) && photo.blob.split('/')[0] === old
      ? { ...photo, blob: after }
      : photo
  )
}

// Static pages keep their original responsive URLs as the fallback. One
// graph pointer moves every size together and remains reversible.
export let mediaFile = async (request, env) => {
  if (!['GET', 'HEAD'].includes(request.method)) return
  let url = new URL(request.url)
  let [, base, eid, fallback] = url.pathname.match(routePattern) ?? []
  if (!isAddress(fallback)) return
  let q = '.entity.eid=' + eid + '&.lovedfirst_media&?lovedfirst_media_file'
  let result = await env.APP.fetch('/query?' + new URLSearchParams({ q }))
  if (!result.ok) return result
  let [row] = await result.json()
  let file = row?.lovedfirst_media_file
  let current = file?.page_source === fallback.split('/')[0]
    ? websiteAddress(row.lovedfirst_media)
    : undefined
  url.pathname = base + '/api/blob/' + (isAddress(current) ? current : fallback)
  return new Response(null, {
    status: 307,
    headers: {
      location: url.pathname + url.search,
      'cache-control': 'no-store',
    },
  })
}

export let mediaQuery = '.lovedfirst_media&?lovedfirst_media_file'
let patch = (eid, word, value) => ({ entity: { eid }, [word]: value })

let newsChanges = async ({ query, token }, before, after) => {
  if (!before || !after || before === after) return []
  let rows = await query(
    '(.facebook_post|.website_news)&?facebook_post&?website_news',
  )
  return (await Promise.all(
    rows.flatMap((row) =>
      ['facebook_post', 'website_news'].flatMap((word) => {
        let fields = Object.fromEntries(['photos', 'media'].flatMap((key) => {
          let previous = row[word]?.[key]
          let next = swappedPhotos(
            previous,
            before,
            key === 'photos' ? after : after.split('/')[0],
          )
          return next ? [[key, next]] : []
        }))
        return Object.keys(fields).length
          ? [(async () => ({
            ...patch(row.entity.eid, word, fields),
            $was: {
              [word]: Object.fromEntries(
                await Promise.all(
                  Object.keys(fields).map(async (
                    key,
                  ) => [key, await token(row[word][key])]),
                ),
              ),
            },
          }))()]
          : []
      })
    ),
  ))
}

let faceChanges = async ({ query, token }, before, after) => {
  if (!before || !after || before === after) return []
  let rows = await query('.face.photo=' + before + '&.face')
  let previous = await token(before)
  return rows.map((row) => ({
    ...patch(row.entity.eid, 'face', { photo: after }),
    $was: { face: { photo: previous } },
  }))
}

let statePatch = async ({ mint, token }, row, next, coarse, restore, at) => {
  let item = row.lovedfirst_media
  let history = row.lovedfirst_media_file
  let trash = (history?.trash ?? []).filter((file) => file.at !== restore)
  return {
    ...patch(
      row.entity.eid,
      'lovedfirst_media',
      Object.fromEntries(
        fileFields.map((key) => [key, next[key] ?? null]),
      ),
    ),
    lovedfirst_media_file: {
      revision: mint(),
      page_source: history?.page_source ?? photoHash(item) ?? null,
      jpeg_coarse: coarse,
      trash: [...trash, {
        ...fileState(item),
        at,
        jpeg_coarse: history?.jpeg_coarse ?? false,
      }],
    },
    $was: {
      lovedfirst_media_file: { revision: await token(history?.revision) },
      lovedfirst_media: Object.fromEntries(
        await Promise.all(
          fileFields.map(async (key) => [key, await token(item[key])]),
        ),
      ),
    },
  }
}

export let swapMedia = async (graph, row, next, coarse, restore) => {
  let before = row.lovedfirst_media
  let key = mediaKey(before)
  let rows = key ? await graph.query(mediaQuery) : []
  let group = [
    row,
    ...rows.filter((other) =>
      other.entity.eid !== row.entity.eid &&
      mediaKey(other.lovedfirst_media) === key
    ),
  ]
  let at = new Date().toISOString()
  let [items, news, faces] = await Promise.all([
    Promise.all(
      group.map((item) => statePatch(graph, item, next, coarse, restore, at)),
    ),
    newsChanges(graph, websiteAddress(before), websiteAddress(next)),
    faceChanges(graph, photoHash(before), photoHash(next)),
  ])
  await graph.apply([...items, ...news, ...faces])
}
