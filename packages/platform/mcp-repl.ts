/**
 * yaks.app's page for calling its MCP tools by hand, at `/repl`: what the
 * server draws of it. The browser draws the rest (./mcp-repl-browser.ts, the
 * view of @yaks/mcp-client/repl) and calls `POST /mcp` with the page's own
 * cookie, so the page is the apex's alone: `/mcp` answers no other origin.
 *
 * @module
 */
import { createElement as h, type ReactNode } from 'react'
import { Loading } from '@yaks/ui/Loading'

/** Where the page is. */
export let MCP_REPL = '/repl'

/** The view, naming the person whose typed arguments and calls it keeps. */
export let mcpReplView = (person: string): ReactNode =>
  h('div', { 'data-mcp-repl': person }, h(Loading, null))
