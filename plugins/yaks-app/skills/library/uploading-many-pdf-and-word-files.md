## Uploading many PDF and Word files

An upload of a PDF, Word `.docx`, `.odt`, spreadsheet, `.csv` or web page
(`.html`) extracts its text in the background into `document_page` rows that
search reads (<https://yaks.app/docs/files.md>, "Searching documents"). The
editor's page takes many files at once and uploads them one at a time:

    <input id="files" type="file" multiple
      accept=".pdf,.docx,.odt,.xlsx,.csv,.html" />
    <ul id="shelf"></ul>
    <script type="module">
      import { me, upload, query, subscribe } from './api/client.js'

      let who = await me()
      document.getElementById('files').hidden =
        !['owner', 'editor'].includes(who.role)

      document.getElementById('files').addEventListener('change', async (e) => {
        for (let file of e.target.files) await upload(file)
        e.target.value = ''
      })

      // Every document, and whether its text is ready.
      let draw = (rows) => {
        document.getElementById('shelf').replaceChildren(...rows.map((r) => {
          let li = document.createElement('li')
          li.textContent = r.attachment.name + ' — ' + (
            r.failed ? r.failed.reason
            : r.document_text ? r.document_text.pages + ' pages searchable'
            : 'reading…')
          return li
        }))
      }
      subscribe('.attachment&?document_text&?failed', draw)
    </script>

`me()` answers the person's `role`, so the file input shows for owners and
editors and stays hidden for everyone else, whom the floor refuses anyway.
Uploading one file at a time keeps a dropped folder of fifty sermons from making
fifty requests at once. Extraction takes seconds for a text PDF and longer for a
scanned one; `document_text{blob, pages}` appears on the row when it is done,
and `failed{reason}` when it could not be read.
