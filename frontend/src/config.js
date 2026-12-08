// Central backend URL configuration.
// Configure VITE_BACKEND_URL in Vercel (temporary backend) or when moving to Railway.
const configuredUrl = (import.meta.env.VITE_BACKEND_URL || "")
  .trim()
  .replace(/\/+$/, "");

if (!configuredUrl && import.meta.env.PROD) {
  console.warn(
    "VITE_BACKEND_URL is not configured; set it in your frontend deployment environment variables."
  );
}

const BACKEND_URL =
  configuredUrl || (import.meta.env.PROD ? "" : "http://localhost:5000");

export default BACKEND_URL;
