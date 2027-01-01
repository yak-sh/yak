/** Reads the files given to every `DropField` on a page drawn by a server,
 * and on those later pages swap in (./DropField.ts). @module */
import { inPage } from '@yaks/ui/in-page'
import { dropFields } from './DropField.ts'

if (inPage()) dropFields(document)
