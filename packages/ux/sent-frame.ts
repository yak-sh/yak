/** The mark on a template holding the frame a send to a path draws at once,
 * its value the path (`/login`), or several space-separated paths. A native
 * send of one of the page's forms to it puts the template's content in place
 * of what stands beside the template, in the press's own frame, and the
 * browser sends the form while it shows: the answer's page is drawn over it
 * when it comes. A link to the path is not a send, and draws nothing. */
export let SENT = 'data-sent'
