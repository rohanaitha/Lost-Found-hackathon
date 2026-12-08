/**
 * Creates a lightweight sliding-window rate limiter middleware.
 * Keyed by authenticated user ID when available, falling back to IP address.
 */
export function createRateLimiter({
  windowMs = 60_000,
  max = 20,
  prefix = "rl",
  message = "Too many requests. Please try again later.",
} = {}) {
  const buckets = new Map();

  // Periodically prune expired timestamps so memory stays bounded.
  const cleanupTimer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, timestamps] of buckets.entries()) {
      const recent = timestamps.filter((ts) => ts > cutoff);
      if (recent.length === 0) {
        buckets.delete(key);
      } else {
        buckets.set(key, recent);
      }
    }
  }, Math.max(windowMs, 30_000));
  if (typeof cleanupTimer.unref === "function") {
    cleanupTimer.unref();
  }

  return function rateLimitMiddleware(req, res, next) {
    const identity = req.user?.id
      ? `user:${req.user.id}`
      : `ip:${req.ip || req.socket?.remoteAddress || "unknown"}`;
    const key = `${prefix}:${identity}`;
    const now = Date.now();
    const cutoff = now - windowMs;

    const existing = buckets.get(key) || [];
    const recent = existing.filter((ts) => ts > cutoff);

    if (recent.length >= max) {
      const oldest = recent[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      if (typeof res.set === "function") {
        res.set("Retry-After", String(retryAfterSec));
      }
      return res.status(429).json({
        message,
        retryAfterSeconds: retryAfterSec,
      });
    }

    recent.push(now);
    buckets.set(key, recent);
    return next();
  };
}
