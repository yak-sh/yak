/** Binds every composer on the page, and those later pages swap in, to
 * send on Enter (./composer.ts `composing`). @module */
import { composing } from './composer.ts'

if (typeof document != 'undefined') composing(document)
