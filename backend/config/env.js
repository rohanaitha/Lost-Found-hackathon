import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BACKEND_ROOT = path.resolve(__dirname, "..");
export const ENV_PATH = path.resolve(BACKEND_ROOT, ".env");

dotenv.config({ path: ENV_PATH });
