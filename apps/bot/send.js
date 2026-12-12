// Each agent has a yaks.app form with a fixed recipient. A reply address is
// just a line in that letter. An email question would mail the visitor too.
export let send = async (
  id,
  { email, message, trap, took, key },
  ask = fetch,
) => {
  let at = './api/form/' + encodeURIComponent(id)
  let form = await ask(at)
  if (!form.ok) throw new Error('Couldn’t open this inbox. Please try again.')
  let { questions } = await form.json()
  let fields = Object.fromEntries(
    questions.map(({ entity, question }) => [question.kind, entity.eid]),
  )
  let headers = { 'content-type': 'application/json' }
  if (key) headers['idempotency-key'] = id + ':' + key
  let sent = await ask(at, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      answers: { [fields.line]: email.trim(), [fields.lines]: message.trim() },
      signs: { trap, took },
    }),
  })
  if (sent.status != 204) {
    throw new Error(
      sent.status == 400
        ? await sent.text()
        : 'Couldn’t send your message. Please try again.',
    )
  }
}
