/** Binds every Select on the page, and those later pages swap in, to open
 * the kit's list (./select.ts `selecting`). @module */
import { inPage } from '@yaks/ui/in-page'
import { selecting } from './select.ts'

if (inPage()) selecting(document)
