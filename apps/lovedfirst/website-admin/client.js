let {
  apply,
  me,
  mint,
  query,
  store,
  subscribe,
  syncStatus,
  videoCover,
  was,
} = await import(new URL('api/client.js', document.baseURI).href)

export { apply, me, mint, query, store, subscribe, syncStatus, videoCover, was }
