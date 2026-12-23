// Videos inside an iframe need the parent page to enlarge that iframe. The frames
// talk with postMessage, which any page (or ad) could fake, so each request carries
// a one-time token that only this extension's own content scripts can register.

const tokens = new Set();

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const key = `${sender.tab?.id}:${message.token}`;
  if (message.type === "grant") {
    tokens.add(key);
    sendResponse(true);
  } else if (message.type === "redeem") {
    sendResponse(tokens.delete(key));
  }
});
