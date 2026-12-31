## Search and answers with citations

`POST ./api/documents/ask` with `{words}` finds the passages that match the
question by words and by meaning, and answers from them alone:

    // The question's answer, and where each part of it came from.
    let ask = async (words) => {
      let r = await fetch('./api/documents/ask', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ words, scope: '.document_page' }),
      })
      if (!r.ok) throw await r.json()
      return r.json()
    }

    let { answer, citations } = await ask('What is the chief end of man?')

`scope: '.document_page'` answers from the library's documents only, so a row a
visitor wrote (a question they saved, say) is never cited. A citation is
`{eid, document: {eid, name, url, source}, page, location}`: the document's
name, the page (`location` is `Page 3` in a PDF, `Document` in a Word file or a
web article), `url`, the stored copy, opened at that page for a PDF, and
`source`, the web address a fetched document came from. If nothing matches, the
answer says so and `citations` is empty.

A cited web article links to its original address, and anything else to its
stored copy:

    let links = (citations) =>
      citations.map((c) => ({
        name: c.document.name,
        where: c.location,
        href: c.document.source ?? c.document.url,
      }))

`POST ./api/documents/search` with `{words}` returns the matching passages
without an answer, up to ten, each with its `text`. Full-text search costs
nothing and answers anyone who may read the app; `semantic: true` and `ask` make
model calls on the space's budget.
