/** Live search on server-rendered pages. @module */
import { inPage } from '@yaks/ui/in-page'
import { searchGets } from './search-get.ts'
import { searchLists } from './search.ts'

if (inPage()) {
  searchLists(document)
  searchGets(document)
}
