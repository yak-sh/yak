let NO_ANSWER =
  /^(?:Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.)$/

// Fetch and response body reads can reject before all the bytes arrive,
// including when the browser stops requests as a tab leaves the page. Read
// these as unanswered only at the call site, not for errors applying a page.
export let unanswered = (error) =>
  error?.name == 'TypeError' && NO_ANSWER.test(error.message)
