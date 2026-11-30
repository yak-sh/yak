export let personLink = (link) => {
  if (!link?.url) return
  let url = URL.parse(link.url)
  if (url?.protocol === 'https:' && !url.username && !url.password) {
    return url.href
  }
}
