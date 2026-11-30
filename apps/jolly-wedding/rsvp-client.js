export async function request(method = 'GET', body) {
  let response = await fetch(new URL('rsvp', document.baseURI), {
    method,
    credentials: 'same-origin',
    headers: body ? { 'content-type': 'application/json' } : {},
    ...(body && { body: JSON.stringify(body) }),
  })
  let result = await response.json()
  if (!response.ok) {
    let error = new Error(
      result.error || 'The invitation could not load. Please try again.',
    )
    error.status = response.status
    throw error
  }
  return result
}
