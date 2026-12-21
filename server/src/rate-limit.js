export function createRateLimiter({ windowMs = 15 * 60 * 1000, max = 5 } = {}) {
  const hits = new Map();

  function prune(now) {
    for (const [key, entry] of hits) {
      if (now - entry.start >= windowMs) hits.delete(key);
    }
  }

  return {
    check(key, now = Date.now()) {
      prune(now);
      const entry = hits.get(key);
      if (!entry || now - entry.start >= windowMs) {
        hits.set(key, { start: now, count: 1 });
        return { allowed: true, retryAfterSec: 0 };
      }
      if (entry.count >= max) {
        const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - entry.start)) / 1000));
        return { allowed: false, retryAfterSec };
      }
      entry.count += 1;
      return { allowed: true, retryAfterSec: 0 };
    }
  };
}
