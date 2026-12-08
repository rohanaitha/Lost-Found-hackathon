const DEFAULT_ALLOWED_ORIGINS = [
  "http://localhost:5173",
  "http://localhost:5174",
  "https://lost-found-hackathon.vercel.app",
  "https://lost-found-one-omega.vercel.app",
  "https://lost-found-hnh6kt1g5-rohanaithas-projects.vercel.app",
];

/**
 * Builds the CORS allowlist including deployed frontends and optional
 * comma-separated FRONTEND_URL overrides.
 */
export function getAllowedOrigins(env = process.env) {
  const extraOrigins = String(env.FRONTEND_URL || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  return [...new Set([...DEFAULT_ALLOWED_ORIGINS, ...extraOrigins])];
}

export function createCorsOptions(env = process.env) {
  return {
    origin: getAllowedOrigins(env),
    credentials: true,
  };
}
