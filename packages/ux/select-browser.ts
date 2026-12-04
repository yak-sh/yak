/** Binds every Select on the page, and those later pages swap in, to open
 * the kit's list (./select.ts `selecting`). @module */
import { selecting } from './select.ts'

if (typeof document != 'undefined') selecting(document)
