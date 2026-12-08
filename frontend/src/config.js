// Central backend URL configuration.
// Use VITE_BACKEND_URL if provided, otherwise fall back to the Railway
// production URL in PROD and localhost during development.
const DEFAULT_PROD_BACKEND_URL =
  "https://lost-found-hackathon-production.up.railway.app";

const configuredUrl = (import.meta.env.VITE_BACKEND_URL || "")
  .trim()
  .replace(/\/+$/, "");

const BACKEND_URL =
  configuredUrl ||
  (import.meta.env.PROD ? DEFAULT_PROD_BACKEND_URL : "http://localhost:5000");

export default BACKEND_URL;
