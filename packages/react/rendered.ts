/** The entity shared by a renderer's controls. @module */
import { type Context as Provided, createContext } from 'react'

/** The entity being rendered, available to its nested controls. */
export let Rendered: Provided<string | undefined> = createContext<
  string | undefined
>(undefined)
