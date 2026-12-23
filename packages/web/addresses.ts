// Canonical addresses shared by the web door and client navigation.
import { queryAt } from '@yaks/query'

/** Move a legacy destination selector to its path, leaving searches alone. */
export let pageRedirect = (url: URL): string | undefined => {
  if (url.pathname != '/') return undefined
  let { query, state } = queryAt(url.search)
  let key = state.get('page')
  if (
    query != null || state.has('task') || !key ||
    !/^[a-z][a-z0-9-]*$/i.test(key)
  ) {
    return undefined
  }
  state.delete('page')
  return `/${key}${state.size ? `?${state}` : ''}${url.hash}`
}
