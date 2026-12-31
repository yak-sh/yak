## Example: a reading list and a lending app

Two apps share one set of books.

    reading-list/vocab.json
    { "$defs": {
        "book": { "properties": {
          "author": { "type": "string" },
          "pages":  { "type": "number" } } } } }

    lending/vocab.json
    { "$defs": {
        "book": { "properties": {
          "author": { "type": "string" } } },
        "loan": { "properties": {
          "to":  { "type": "string" },
          "due": { "type": "string", "format": "date-time" } } } } }

The lending deploy reports:

    uses: book from reading-list
    components: loan

One call then writes the components of both apps:

    graph_apply { entities: [
      { entity: { eid: '$b' },
        doc: { title: 'Solenoid' },
        book: { author: 'Mircea Cărtărescu', pages: 672 },
        loan: { to: 'Maya', due: '2026-10-01T00:00:00Z' } } ] }

`doc` and `book` are written to the reading list and `loan` to lending; the
alias is minted once, so both parts are the same entity. Each app's own page
draws its own components (the reading list's `subscribe('.book&?doc', draw)`
never mentions loans), and the lending page can read both of its declared
components through one query:

    subscribe('.book&?loan&?doc', (rows) => {
      draw(rows.map((book) => ({ title: book.doc.title, due: book.loan?.due })))
    })

The person's agent can read the whole entity at once, without naming an app:

    graph_query { q: '.book&.loan&?doc' }
    → every book that is out, with its title and who has it

Neither app knows the other's schema. Deleting the lending app leaves the books
untouched; deleting a book deletes its loan with the entity.

The whole guide is at <https://yaks.app/docs.md>; components and `vocab.json`
are covered in Components and vocab.json, <https://yaks.app/docs/components.md>,
and the full query syntax in Query Syntax, <https://yaks.app/docs/querying.md>.
