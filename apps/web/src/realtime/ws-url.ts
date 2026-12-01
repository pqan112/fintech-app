/** Builds the WebSocket URL from the page origin, so it works behind the dev proxy and on https (wss). */
export function wsUrl(path = '/ws'): string {
  const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${window.location.host}${path}`;
}
