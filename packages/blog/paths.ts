// Public file paths and the absolute URLs readers and feed clients use.
export type Blog = {
  base: string
  path?: string
  name: string
  description: string
  image?: string
  mark?: string
  sheet?: string
}

export let root = (blog: Blog): string => blog.path ?? 'blog'
export let at = (blog: Blog, path: string): string =>
  new URL(path, `${blog.base.replace(/\/+$/, '')}/`).href
export let indexAt = (blog: Blog): string => at(blog, root(blog))
export let postAt = (blog: Blog, slug: string): string =>
  at(blog, `${root(blog)}/${slug}`)
export let feedAt = (blog: Blog): string => at(blog, `${root(blog)}/feed.xml`)

export let web = (blog: Blog, value?: string): string | undefined => {
  if (!value) return
  try {
    let href = new URL(value, `${blog.base.replace(/\/+$/, '')}/`)
    if (href.protocol === 'https:' || href.protocol === 'http:') {
      return href.href
    }
  } catch {
    return undefined
  }
}
