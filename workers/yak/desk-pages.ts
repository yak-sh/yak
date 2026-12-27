// The dashboard's pages (@yaks/operator/desk-pages), which name this
// platform's page on connecting an agent.
import { deskPages } from '@yaks/operator/desk-pages'
import { AGENT } from '../../plugins/yaks-app/docs.ts'

export { customerPage, type DeskPage } from '@yaks/operator/desk-pages'

export let desk = deskPages({ agent: AGENT.path })
