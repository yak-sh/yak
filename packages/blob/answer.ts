// How an app's file door refuses: a code for the page, and a sentence for the
// person reading it.

/** A refusal as an app's door answers it. */
export let json = (
  status: number,
  code: string,
  message: string,
): Response => Response.json({ error: { code, message } }, { status })
