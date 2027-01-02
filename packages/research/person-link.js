export let personLink = (link) => {
  if (!link?.url) return
  let url
  try {
    url = new URL(link.url)
  } catch {
    return
  }
  if (url.protocol === 'https:' && !url.username && !url.password) {
    return url.href
  }
}
