/**
 * Lesson 14: which web pages may open a WebSocket to us.
 *
 * Browsers do NOT apply CORS to WebSocket. Any page (evil.example) can run
 * new WebSocket('wss://api.our-exchange.com/ws'), and the browser attaches the user's cookies.
 * That is Cross-Site WebSocket Hijacking (CSWSH). The only signal is the Origin header the
 * browser sets on the upgrade request, and a page cannot fake it. So: check it, before the
 * upgrade, against an allowlist.
 *
 * No Origin at all = not a browser (a bot, a test, another server). An Origin check cannot
 * protect against those: they need real authentication (see doc 11, Lesson 14).
 */
export const DEFAULT_ALLOWED_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];

/** ALLOWED_ORIGINS="https://a.example,https://b.example" overrides the dev defaults. */
export function allowedOrigins(
  value: string | undefined = process.env.ALLOWED_ORIGINS,
): Set<string> {
  const list = value
    ?.split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return new Set(list && list.length > 0 ? list : DEFAULT_ALLOWED_ORIGINS);
}

export function isAllowedOrigin(origin: string | undefined, allowed: Set<string>): boolean {
  if (!origin) return true;
  return allowed.has(origin);
}
