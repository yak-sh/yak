/** Binds every `RefineForm` on the page (./refine-page.ts). @module */
import { inPage } from '@yaks/ui/in-page'
import { refines } from './refine-page.ts'

if (inPage()) refines(document)
