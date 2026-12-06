/** Binds every composer on the page, and those later pages swap in, to
 * send on Enter (./composer.ts `composing`). @module */
import { inPage } from '@yaks/ui/in-page'
import { composing } from './composer.ts'

if (inPage()) composing(document)
