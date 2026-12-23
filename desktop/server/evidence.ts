// Checks that a quote Claude gives as evidence really is on the page it cites.
import { isIP } from 'node:net';

const MAX_BYTES = 5_000_000;
const MAX_REDIRECTS = 4;

/** The URLs come from a model reading the open web, so never let one reach this Mac or its network. */
export function isPublicUrl(raw: string) {
  if (!URL.canParse(raw)) return false;
  const { protocol, hostname, port } = new URL(raw);
  return (
    protocol === 'https:' &&
    port === '' &&
    hostname.includes('.') &&
    !isIP(hostname.replace(/^\[|\]$/g, '')) &&
    !/\.(local|localhost|internal|lan|home|test)$/.test(hostname)
  );
}

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", nbsp: ' ' };

/**
 * Lowercase words and numbers only, so markup, curly quotes and spacing can't hide a match. Script
 * contents stay in: shops often ship their spec tables as embedded JSON.
 */
export const plain = (text: string) =>
  text
    .replace(/\\u([0-9a-f]{4})/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d{1,6});/g, (_, code) => String.fromCodePoint(Math.min(Number(code), 0x10ffff)))
    .replace(/&(\w+);/g, (_, name) => ENTITIES[name] ?? ' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}.]+/gu, ' ')
    .replace(/\.(?!\d)/g, ' ')
    .replace(/ +/g, ' ')
    .trim();

export function hasQuote(page: string, quote: string) {
  const wanted = plain(quote);
  return wanted !== '' && ` ${plain(page)} `.includes(` ${wanted} `);
}

/** `false` when the page was read and lacks the quote, `undefined` when it could not be read. */
export async function quoteIsOnPage(url: string, quote: string): Promise<boolean | undefined> {
  const signal = AbortSignal.timeout(15_000);
  try {
    let next = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!isPublicUrl(next)) return undefined;
      const res = await fetch(next, {
        redirect: 'manual',
        signal,
        headers: { accept: 'text/html' },
      });
      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location) {
        next = new URL(location, next).href;
        continue;
      }
      // shortcut: PDFs are left for the admin to open, add a text extractor if manuals turn out to be most of the evidence.
      const isText = /text\/|json|xml/.test(res.headers.get('content-type') ?? '');
      if (!res.ok || !isText || Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) {
        return undefined;
      }
      return hasQuote(await res.text(), quote);
    }
  } catch {
    // Blocked, offline or too slow: that says nothing about the quote.
  }
  return undefined;
}
