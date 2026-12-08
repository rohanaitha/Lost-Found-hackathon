import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = import.meta.url
  ? path.dirname(fileURLToPath(import.meta.url))
  : typeof __dirname === "string"
    ? __dirname
    : process.cwd();
export const BACKEND_ROOT = path.resolve(currentDir, "..");
export const ENV_PATH = path.resolve(BACKEND_ROOT, ".env");

dotenv.config({ path: ENV_PATH });
