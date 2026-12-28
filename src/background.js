// Read-only export: track local download completion; no network requests.
const api = globalThis.browser ?? globalThis.chrome;
const CHAT_ORIGINS = new Set(["https://chatgpt.com", "https://chat.openai.com"]);
function downloadBasename(value) {
  return String(value || "").split(/[\\/]/).pop() || "";
}

function validChatSender(sender) {
  if (!sender || sender.id !== api.runtime.id || !sender.tab || sender.tab.id == null) return false;
  if (sender.frameId != null && sender.frameId !== 0) return false;
  for (const candidate of [sender.url, sender.tab.url]) {
    if (typeof candidate !== "string") continue;
    try {
      if (CHAT_ORIGINS.has(new URL(candidate).origin)) return true;
    } catch (_) {}
  }
  return false;
}

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "cgx-download-status") {
    if (!validChatSender(sender)) {
      sendResponse({ ok: false, error: "Download tracking rejected: invalid sender." });
      return false;
    }
    if (!api.downloads?.search) {
      sendResponse({ ok: false, unavailable: true, error: "The browser does not expose download completion events." });
      return false;
    }
    const filename = downloadBasename(msg.filename);
    const startedAt = Number(msg.startedAt);
    if (!filename || filename.length > 240 || !Number.isFinite(startedAt)) {
      sendResponse({ ok: false, error: "Download tracking details are invalid." });
      return false;
    }
    Promise.resolve(api.downloads.search({ query: [filename], orderBy: ["-startTime"], limit: 20 }))
      .then(items => {
        const matches = (Array.isArray(items) ? items : []).filter(item => downloadBasename(item.filename) === filename && (Date.parse(item.startTime || "") || 0) >= startedAt - 3000)
          .sort((a, b) => (Date.parse(b.startTime || "") || 0) - (Date.parse(a.startTime || "") || 0));
        const item = matches[0];
        if (!item || item.state === "in_progress") {
          sendResponse({ ok: true, pending: true });
          return;
        }
        if (item.state === "complete") {
          sendResponse({ ok: true, complete: true, bytesReceived: item.bytesReceived || 0 });
          return;
        }
        sendResponse({ ok: false, error: item.error || "The browser interrupted the download." });
      })
      .catch(() => sendResponse({ ok: false, error: "Could not inspect the browser download status." }));
    return true;
  }
  return false;
});
