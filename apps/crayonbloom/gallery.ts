import { type Binding, identifier, Refusal, type Store } from '@yaks/store'
import { artifact } from './files.ts'
import type { Page } from './model.ts'
export let gallery = (db: Store, app: Binding) => {
  let selected = async (id: string) => {
    let [page] = await db.query(
      `.entity.eid=${
        identifier(id)
      }&.gallery_approved&?coloring_page&?artwork&?gallery_approved`,
    ) as Page[]
    if (!page?.artwork || page.artwork.private || !page.coloring_page) {
      return null
    }
    let [book] = await db.query(
      `.entity.eid=${page.coloring_page.book}&.gallery_consent`,
    )
    return book ? page : null
  }
  return {
    async list() {
      let candidates = await db.query(
          '.gallery_approved&?coloring_page&?artwork&?gallery_approved',
        ) as Page[],
        rows = []
      let books = [
        ...new Set(
          candidates.map((p) => p.coloring_page?.book).filter(Boolean),
        ),
      ]
      let consented = new Set(
        books.length
          ? (await db.query(`.entity.eid=${books.join(',')}&.gallery_consent`))
            .map((b) => b.entity.eid)
          : [],
      )
      for (let page of candidates) {
        if (
          page.artwork && !page.artwork.private &&
          consented.has(page.coloring_page.book)
        ) {
          rows.push({
            id: page.entity.eid,
            caption: String(
              (page.gallery_approved as { caption?: string } | undefined)
                ?.caption ?? '',
            ),
            mime: page.artwork.mime,
          })
        }
      }
      return rows
    },
    async file(id: string, width: string | null = null) {
      let page = await selected(id)
      if (!page) throw new Refusal('This gallery page is not available.', 403)
      return artifact(app, page.artwork!.blob, width)
    },
  }
}
