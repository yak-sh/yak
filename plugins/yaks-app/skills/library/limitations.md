## Limitations

- **One answer, no conversation.** `ask` answers each question on its own. A
  follow-up question has to carry what it refers to.
- **Ten passages.** An answer reads at most ten passages, so a question whose
  answer is spread across many documents gets the ten that match it best.
- **A Word file, web article or text file is one passage.** Only a PDF is read
  page by page; a long Word file is cited as a whole, without a page number.
- **Extraction takes files up to 16 MiB.** A larger file is kept, and its row
  gets `failed{reason}`.

---

Related pages: uploads, extraction and the search endpoints are in Files and
Uploads (<https://yaks.app/docs/files.md>); `access`, `floor` and inviting
editors are in Access, Publishing and Installing
(<https://yaks.app/docs/sharing.md>); worker routes and `env.STORE` are in
Backend Code (<https://yaks.app/docs/code.md>); model costs are in AI Models
(<https://yaks.app/docs/models.md>). The whole guide:
<https://yaks.app/docs.md>.
