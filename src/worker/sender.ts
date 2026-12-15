// Use Chrome-provided metadata only. An extension ID alone also identifies
// our own YouTube content script, which must never receive history.
export function senderRole(sender: chrome.runtime.MessageSender, id: string) {
  if (sender.id !== id || !sender.url) return;
  const youtube = "https://www.youtube.com";
  if (
    sender.origin === youtube &&
    sender.url.startsWith(youtube + "/") &&
    sender.frameId === 0
  )
    return "capture";

  const origin = "chrome-extension://" + id;
  // A toolbar popup may have no associated tab or frame ID.
  if (
    sender.origin !== origin ||
    (sender.frameId !== undefined && sender.frameId !== 0)
  )
    return;
  const page = sender.url.split(/[?#]/)[0];
  if (page === origin + "/library.html" || page === origin + "/popup.html")
    return "ui";
}
