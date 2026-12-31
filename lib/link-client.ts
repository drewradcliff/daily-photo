import { LINK_TOKEN_PATTERN } from "./upload-link-limits";

// Family links stay shareable across refreshes. Never read a query or path token.
export function readLinkToken() {
  const token = window.location.hash.slice(1);
  return LINK_TOKEN_PATTERN.test(token) ? token : "";
}

// Upload-only links still clear the fragment after the first read.
export function takeLinkToken() {
  const token = readLinkToken();
  if (window.location.hash) {
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname,
    );
  }
  return token;
}

export function linkFetch(path: string, token: string, init?: RequestInit) {
  return fetch(path, {
    ...init,
    headers: { ...init?.headers, authorization: `Bearer ${token}` },
    mode: "same-origin",
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    referrerPolicy: "no-referrer",
  });
}

export const LINK_REVOKED = "This link is no longer available.";

export async function linkUpload(path: string, token: string, file: File) {
  const { status } = await linkFetch(path, token, {
    method: "POST",
    headers: { "content-type": "image/jpeg" },
    body: file,
  });
  if (status === 204) return null;
  if (status === 401) return LINK_REVOKED;
  if (status === 429 && path === "/api/guest-album")
    return "The album is full or today's upload limit was reached. Ask the frame owner.";
  if (status === 429)
    return "The upload limit has been reached. Try again tomorrow or ask the frame owner.";
  if (status === 400 || status === 413 || status === 415)
    return "Choose a smaller or different photo.";
  return "Couldn't upload your photo. Please try again.";
}
