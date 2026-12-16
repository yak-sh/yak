/** Load the composer and support chat on the first press of the tab. @module */
import { report } from './capture.ts'
import type { Bound } from '@yaks/ux/sidecar'
import type { bindFeedback, FeedbackOptions } from './browser.ts'

/** The tab and pane share this name. */
export let FEEDBACK = 'feedback'

/** Keep one conversation per sidecar through tab changes. A slow import
 * finishing after the person left must not start capture or a subscription. */
export let feedbackSidecar = (
  side: Bound,
  load: () => Promise<{ bindFeedback: typeof bindFeedback }>,
  options: () => Omit<FeedbackOptions, 'pane'>,
): () => void => {
  let pane = side.root.querySelector<HTMLElement>(`[data-pane="${FEEDBACK}"]`)
  if (!pane) return () => {}
  let chat: ReturnType<typeof bindFeedback> | undefined
  let opened = false
  let loading = false
  let moved = async () => {
    let open = side.state().open == FEEDBACK
    if (open == opened) return
    opened = open
    if (!open) return chat?.close()
    if (chat) return chat.open()
    if (loading) return
    loading = true
    let status = pane.querySelector<HTMLElement>('[role=status]') ?? pane
    status.textContent = 'Opening feedback…'
    try {
      let { bindFeedback } = await load()
      if (!opened) return
      chat = bindFeedback({ pane, ...options() })
      chat.open()
    } catch (error) {
      status.textContent =
        'Feedback could not load. Reopen feedback to try again.'
      report(error, 'Feedback pane')
    } finally {
      loading = false
    }
  }
  side.root.addEventListener('sidecar', moved)
  void moved()
  return () => {
    side.root.removeEventListener('sidecar', moved)
    opened = false
    chat?.close()
  }
}
