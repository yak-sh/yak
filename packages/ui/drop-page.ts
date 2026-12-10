/** A page's drop zones, listened for once (./drop-browser.ts). @module */
import { drops, type Page } from './drop-browser.ts'

drops(window as unknown as Page)
