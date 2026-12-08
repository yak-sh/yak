/// <reference types="chrome" />
// Chrome asks for the microphone only on a page in a tab, never in a side
// panel, and what it allows is the extension's, which the panel's frame of
// yaks.app then hears through. So this page, opened once from the panel, asks
// and closes.

let said = document.querySelector('#said')!
try {
  let stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  for (let track of stream.getTracks()) track.stop()
  said.textContent =
    'Your Operator can hear you now. Go back to the side panel and press Voice.'
  let tab = await chrome.tabs.getCurrent()
  setTimeout(() => tab?.id != null && chrome.tabs.remove(tab.id), 1500)
} catch {
  said.textContent =
    "Chrome didn't allow the microphone. Allow it for yaks.app from the icon in the address bar, then reload this page."
}
