import { describe, expect, it } from 'bun:test';
import { HttpError } from '../../lib';
import { clientAddress, hitPublicLimit } from '../../public-rate-limit';

describe('hitPublicLimit', () => {
  it('refuses the request past the limit with 429 and retry-after', () => {
    for (let i = 0; i < 3; i++) hitPublicLimit('test', 'a', 3, 60_000);
    let refused: unknown;
    try {
      hitPublicLimit('test', 'a', 3, 60_000);
    } catch (err) {
      refused = err;
    }
    expect(refused).toBeInstanceOf(HttpError);
    expect((refused as HttpError).status).toBe(429);
    expect((refused as HttpError).code).toBe('RATE_LIMITED');
    expect(Number((refused as HttpError).headers!['retry-after'])).toBeGreaterThan(0);
    // Another key and another bucket count on their own.
    expect(() => hitPublicLimit('test', 'b', 3, 60_000)).not.toThrow();
    expect(() => hitPublicLimit('other', 'a', 3, 60_000)).not.toThrow();
  });

  it('starts a new window once the old one has passed', async () => {
    hitPublicLimit('short', 'a', 1, 5);
    await Bun.sleep(10);
    expect(() => hitPublicLimit('short', 'a', 1, 5)).not.toThrow();
  });
});

describe('clientAddress', () => {
  const server = { requestIP: () => ({ address: '10.0.0.9' }) };
  it('reads the first forwarded address, else the socket, else unknown', () => {
    const forwarded = new Request('http://x/', {
      headers: { 'x-forwarded-for': '203.0.113.5, 10.0.0.1' },
    });
    expect(clientAddress(forwarded, server)).toBe('203.0.113.5');
    expect(clientAddress(new Request('http://x/'), server)).toBe('10.0.0.9');
    expect(clientAddress(new Request('http://x/'), null)).toBe('unknown');
  });
});
