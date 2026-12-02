let selector = 'link[rel~="stylesheet"][href]'

let load = (sheet, signal) =>
  new Promise((resolve, reject) => {
    let done = (error) => {
      signal?.removeEventListener('abort', abort)
      sheet.removeEventListener('load', loaded)
      sheet.removeEventListener('error', failed)
      if (error) reject(error)
      else resolve()
    }
    let loaded = () => done()
    let failed = () => done(new Error('Updated stylesheet could not load'))
    let abort = () => done(signal.reason)
    if (signal?.aborted) return abort()
    signal?.addEventListener('abort', abort, { once: true })
    sheet.addEventListener('load', loaded, { once: true })
    sheet.addEventListener('error', failed, { once: true })
  })

// Stage the new links after the old ones. Apply all their media conditions
// and remove the old links together, once all the new sheets have loaded.
export let swapSheets = async (pairs, signal) => {
  let staged = pairs.map(([old, sheet]) => {
    let media = sheet.getAttribute('media')
    sheet.setAttribute('media', 'not all')
    let loaded = load(sheet, signal)
    old.after(sheet)
    return { old, sheet, media, loaded }
  })
  try {
    await Promise.all(staged.map(({ loaded }) => loaded))
  } catch (error) {
    staged.forEach(({ sheet }) => sheet.remove())
    throw error
  }
  for (let { old, sheet, media } of staged) {
    if (media == null) sheet.removeAttribute('media')
    else sheet.setAttribute('media', media)
    old.remove()
  }
}

export let stylesheetLinks = (doc) => [...doc.querySelectorAll(selector)]

export let previewHref = (url, sha) => {
  url.searchParams.set('yak-draft', sha)
  return url.href
}

export let previewSheets = (doc, at, files) => {
  let links = stylesheetLinks(doc)
  let pairs = files.flatMap(({ path, sha }) =>
    sha && /\.css$/i.test(path)
      ? links.filter((link) =>
        new URL(link.getAttribute('href'), doc.baseURI).pathname ==
          new URL(path, at).pathname
      ).map((link) => {
        let next = link.cloneNode()
        next.setAttribute(
          'href',
          previewHref(new URL(link.getAttribute('href'), doc.baseURI), sha),
        )
        return [link, next]
      })
      : []
  )
  return files.every(({ path }) =>
      pairs.some(([link]) =>
        new URL(link.getAttribute('href'), doc.baseURI).pathname ==
          new URL(path, at).pathname
      )
    )
    ? pairs
    : null
}
