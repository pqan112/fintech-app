import { describe, expect, it } from 'vitest';
import { allowedOrigins, DEFAULT_ALLOWED_ORIGINS, isAllowedOrigin } from './origin.js';

describe('Origin allowlist (Lesson 14)', () => {
  it('dev defaults when ALLOWED_ORIGINS is unset or empty', () => {
    expect([...allowedOrigins(undefined)]).toEqual(DEFAULT_ALLOWED_ORIGINS);
    expect([...allowedOrigins(' , ')]).toEqual(DEFAULT_ALLOWED_ORIGINS);
  });

  it('parses a comma-separated list', () => {
    expect([...allowedOrigins('https://a.example, https://b.example')]).toEqual([
      'https://a.example',
      'https://b.example',
    ]);
  });

  it('exact match only: scheme, host and port all count', () => {
    const allowed = allowedOrigins('https://app.example');
    expect(isAllowedOrigin('https://app.example', allowed)).toBe(true);
    expect(isAllowedOrigin('http://app.example', allowed)).toBe(false);
    expect(isAllowedOrigin('https://app.example.evil.com', allowed)).toBe(false);
    expect(isAllowedOrigin('https://app.example:8443', allowed)).toBe(false);
  });

  it('no Origin header (not a browser) is allowed: that is what authentication is for', () => {
    expect(isAllowedOrigin(undefined, allowedOrigins())).toBe(true);
  });
});
