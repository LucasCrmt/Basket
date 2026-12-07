// Ingredients sent from Cooking.
//
// Cooking opens Basket at /#import=<data>, where <data> is base64url-encoded JSON:
//   { "v": 1, "title": "Blanquette de veau", "url": "https://cooking…/r/12", "servings": 4, "lines": ["800 g de veau", …] }
// The fragment is never sent to a server (not even in logs), and needs no shared account or API
// between the two apps. Cooking opens it in the tab named "basket": the same tab each time, brought
// forward, when it's still open (only the fragment changes: see the hashchange listener in App).
// It's kept in sessionStorage first: if you have to sign in, the trip through
// the identity provider would lose it.

import type { ImportRequest } from "./app";

const KEY = "basket.incoming";

function decode(data: string): ImportRequest | null {
  try {
    const bin = atob(data.replace(/-/g, "+").replace(/_/g, "/"));
    const json = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))) as Record<string, unknown>;
    const lines = (Array.isArray(json.lines) ? json.lines : []).filter((l): l is string => typeof l === "string" && !!l.trim()).slice(0, 300);
    if (!lines.length) return null;
    return {
      lines: lines.map((l) => l.slice(0, 300)),
      title: typeof json.title === "string" ? json.title.slice(0, 120) : undefined,
      url: typeof json.url === "string" && /^https?:\/\//.test(json.url) ? json.url : undefined,
      servings: typeof json.servings === "number" ? json.servings : undefined,
    };
  } catch {
    return null;
  }
}

/** What Cooking sent, once (it's forgotten after being read). */
export function takeIncomingImport(): ImportRequest | null {
  const hash = new URLSearchParams(location.hash.slice(1));
  const data = hash.get("import");
  if (data) {
    history.replaceState(null, "", location.pathname + location.search);
    const request = decode(data);
    if (request) {
      try {
        sessionStorage.setItem(KEY, JSON.stringify(request));
      } catch {
        return request;
      }
    }
  }
  // Still there after a sign-in round trip, until the dialog has been shown.
  try {
    const saved = sessionStorage.getItem(KEY);
    return saved ? (JSON.parse(saved) as ImportRequest) : null;
  } catch {
    return null;
  }
}

/** Once the import dialog has been shown (added or cancelled). */
export function forgetIncomingImport() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing kept.
  }
}

