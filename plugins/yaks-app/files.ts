/** The local source of a documentation asset, named by its public path. */
export let docFile = (path: string): URL =>
  new URL(`./public${path}`, import.meta.url)
