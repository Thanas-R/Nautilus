import { API_BASE_URL } from "@/lib/api";

/**
 * Every remote picture is fetched through the backend proxy.
 *
 * Two reasons:
 *  - Some hosts (Wikimedia especially) refuse hot-linked requests, and privacy
 *    extensions block others outright.
 *  - PNG export clones the board and draws it into a canvas. A cross-origin
 *    <img> taints that canvas and makes the export fail, while a same-origin
 *    proxied image always works. See `lib/exportBoard.ts`.
 *
 * Data URLs and same-origin URLs are already safe and stay untouched.
 */
const PROXYABLE = /^https?:\/\//i;

function isSameOrigin(url: string): boolean {
  try {
    const target = new URL(url, window.location.href);
    return target.origin === window.location.origin;
  } catch {
    return false;
  }
}

export function proxiedImageUrl(src?: string): string | undefined {
  if (!src) return undefined;
  if (!PROXYABLE.test(src)) return src;
  if (typeof window !== "undefined" && isSameOrigin(src)) return src;
  return `${API_BASE_URL.replace(/\/$/, "")}/image-proxy?url=${encodeURIComponent(src)}`;
}

/** Proxy first, original URL as the fallback. */
export function imageCandidates(src?: string): string[] {
  if (!src) return [];
  if (!PROXYABLE.test(src)) return [src];
  const proxied = proxiedImageUrl(src);
  if (!proxied) return [src];
  return proxied === src ? [src] : [proxied, src];
}
