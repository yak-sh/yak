export let websiteCommand = async (name, args) => {
  let res = await fetch('../api/command', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, args }),
  })
  if (!res.ok) {
    let reason = await res.json().catch(() => null)
    throw new Error(
      reason?.error?.message || reason?.error ||
        'The website could not save your changes.',
    )
  }
  return res
}
