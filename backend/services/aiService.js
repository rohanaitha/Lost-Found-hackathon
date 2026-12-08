import { GoogleGenAI } from "@google/genai";
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";

const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_TIMEOUT_MS = 25000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB safety limit
const MAX_IMAGE_REDIRECTS = 3;

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
]);

export class AiServiceError extends Error {
  constructor(code, message, statusCode = 500) {
    super(message);
    this.name = "AiServiceError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

let cachedClient = null;
let cachedKey = null;

export function getGeminiModelName() {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
}

export function isGeminiConfigured() {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

/**
 * Returns a cached GoogleGenAI client for the current GEMINI_API_KEY.
 */
export function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new AiServiceError(
      "AI_NOT_CONFIGURED",
      "Gemini API key is not configured",
      503
    );
  }
  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({ apiKey });
    cachedKey = apiKey;
  }
  return cachedClient;
}

function parseIpv4ToInt(ip) {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const num = Number(part);
    if (num < 0 || num > 255) return null;
    result = (result << 8) | num;
  }
  return result >>> 0;
}

function inIpv4Cidr(ipInt, baseStr, prefixLen) {
  const baseInt = parseIpv4ToInt(baseStr);
  if (baseInt === null) return false;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

function isBlockedIpv4(ip) {
  const ipInt = parseIpv4ToInt(ip);
  if (ipInt === null) return true;
  return (
    inIpv4Cidr(ipInt, "0.0.0.0", 8) || // "This" network / unspecified
    inIpv4Cidr(ipInt, "10.0.0.0", 8) || // RFC1918 private
    inIpv4Cidr(ipInt, "100.64.0.0", 10) || // CGNAT RFC6598
    inIpv4Cidr(ipInt, "127.0.0.0", 8) || // Loopback
    inIpv4Cidr(ipInt, "169.254.0.0", 16) || // Link-local & cloud metadata
    inIpv4Cidr(ipInt, "172.16.0.0", 12) || // RFC1918 private
    inIpv4Cidr(ipInt, "192.0.0.0", 24) || // IETF protocol assignments
    inIpv4Cidr(ipInt, "192.0.2.0", 24) || // TEST-NET-1
    inIpv4Cidr(ipInt, "192.88.99.0", 24) || // 6to4 relay anycast
    inIpv4Cidr(ipInt, "192.168.0.0", 16) || // RFC1918 private
    inIpv4Cidr(ipInt, "198.18.0.0", 15) || // Benchmarking
    inIpv4Cidr(ipInt, "198.51.100.0", 24) || // TEST-NET-2
    inIpv4Cidr(ipInt, "203.0.113.0", 24) || // TEST-NET-3
    inIpv4Cidr(ipInt, "224.0.0.0", 4) || // Multicast
    inIpv4Cidr(ipInt, "240.0.0.0", 4) // Reserved / broadcast
  );
}

function expandIpv6ToWords(ip) {
  const withoutZone = ip.split("%")[0].toLowerCase();
  const doubleColonParts = withoutZone.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSide = (side) => {
    if (!side) return [];
    const tokens = side.split(":");
    const words = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const ipv4Int = parseIpv4ToInt(tok);
        if (ipv4Int === null) return null;
        words.push((ipv4Int >>> 16) & 0xffff, ipv4Int & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        words.push(parseInt(tok, 16));
      }
    }
    return words;
  };

  if (doubleColonParts.length === 1) {
    const words = parseSide(doubleColonParts[0]);
    return words && words.length === 8 ? words : null;
  }

  const left = parseSide(doubleColonParts[0]);
  const right = parseSide(doubleColonParts[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array(missing).fill(0), ...right];
}

function wordsToIpv4(w1, w2) {
  return `${(w1 >>> 8) & 0xff}.${w1 & 0xff}.${(w2 >>> 8) & 0xff}.${w2 & 0xff}`;
}

/**
 * Returns true if the IP address is loopback, private, link-local, metadata,
 * multicast, unspecified, or otherwise non-publicly-routable.
 */
export function isPrivateOrReservedIp(ip) {
  if (!ip || typeof ip !== "string") return true;
  const normalized = ip.replace(/^\[|\]$/g, "").split("%")[0].trim();
  const version = net.isIP(normalized);

  if (version === 4) {
    return isBlockedIpv4(normalized);
  }

  if (version === 6) {
    const words = expandIpv6ToWords(normalized);
    if (!words) return true;

    const allZero = words.every((w) => w === 0);
    if (allZero) return true; // ::/128 unspecified

    const isLoopback =
      words.slice(0, 7).every((w) => w === 0) && words[7] === 1;
    if (isLoopback) return true; // ::1/128 loopback

    // IPv4-mapped IPv6 ::ffff:a.b.c.d
    const isIpv4Mapped =
      words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff;
    if (isIpv4Mapped) {
      return isBlockedIpv4(wordsToIpv4(words[6], words[7]));
    }

    // IPv4-compatible ::a.b.c.d
    const isIpv4Compat = words.slice(0, 6).every((w) => w === 0);
    if (isIpv4Compat) {
      return isBlockedIpv4(wordsToIpv4(words[6], words[7]));
    }

    // NAT64 64:ff9b::/96 and 64:ff9b:1::/48
    if (words[0] === 0x0064 && words[1] === 0xff9b) {
      return true;
    }

    // Unique local fc00::/7
    if ((words[0] & 0xfe00) === 0xfc00) return true;

    // Link-local fe80::/10
    if ((words[0] & 0xffc0) === 0xfe80) return true;

    // Multicast ff00::/8
    if ((words[0] & 0xff00) === 0xff00) return true;

    // 6to4 2002::/16 (embeds IPv4 in words[1], words[2])
    if (words[0] === 0x2002 && isBlockedIpv4(wordsToIpv4(words[1], words[2]))) {
      return true;
    }

    // Documentation 2001:db8::/32
    if (words[0] === 0x2001 && words[1] === 0x0db8) return true;

    return false;
  }

  return true;
}

function isBlockedHostname(hostname) {
  const host = String(hostname || "")
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "")
    .toLowerCase();

  if (!host) return true;
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  if (
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localdomain")
  ) {
    return true;
  }
  return false;
}

/**
 * Validates that an image URL targets a public HTTP(S) host whose resolved IP(s)
 * are all public, non-reserved addresses.
 */
export async function validatePublicImageUrl(
  imageUrl,
  { lookupFn = dns.lookup } = {}
) {
  if (!imageUrl || typeof imageUrl !== "string") {
    throw new AiServiceError("INVALID_IMAGE_URL", "Invalid image URL", 400);
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(imageUrl.trim());
  } catch {
    throw new AiServiceError("INVALID_IMAGE_URL", "Invalid image URL", 400);
  }

  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    throw new AiServiceError(
      "INVALID_IMAGE_PROTOCOL",
      "Image URL must use HTTP or HTTPS",
      400
    );
  }

  if (parsedUrl.username || parsedUrl.password) {
    throw new AiServiceError(
      "UNSAFE_IMAGE_URL",
      "Credentials in image URL are not allowed",
      400
    );
  }

  if (
    parsedUrl.port &&
    parsedUrl.port !== "80" &&
    parsedUrl.port !== "443"
  ) {
    throw new AiServiceError(
      "UNSAFE_IMAGE_PORT",
      "Image URL port is not allowed",
      400
    );
  }

  const rawHost = parsedUrl.hostname.replace(/^\[|\]$/g, "");
  if (isBlockedHostname(rawHost)) {
    throw new AiServiceError(
      "SSRF_BLOCKED_HOST",
      "Image host is not permitted",
      400
    );
  }

  const ipVersion = net.isIP(rawHost);
  if (ipVersion !== 0) {
    if (isPrivateOrReservedIp(rawHost)) {
      throw new AiServiceError(
        "SSRF_BLOCKED_IP",
        "Private or reserved IP addresses are not permitted",
        400
      );
    }
    return {
      parsedUrl,
      resolvedAddress: rawHost,
      resolvedFamily: ipVersion,
    };
  }

  let records;
  try {
    records = await lookupFn(rawHost, { all: true, verbatim: true });
  } catch {
    throw new AiServiceError(
      "IMAGE_DNS_FAILED",
      "Unable to resolve image host",
      502
    );
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new AiServiceError(
      "IMAGE_DNS_FAILED",
      "Image host did not resolve to an address",
      502
    );
  }

  for (const rec of records) {
    if (!rec?.address || isPrivateOrReservedIp(rec.address)) {
      throw new AiServiceError(
        "SSRF_BLOCKED_IP",
        "Image host resolved to a private or reserved IP address",
        400
      );
    }
  }

  const primary = records[0];
  return {
    parsedUrl,
    resolvedAddress: primary.address,
    resolvedFamily: primary.family || net.isIP(primary.address) || 4,
  };
}

function requestWithPinnedLookup(
  parsedUrl,
  resolvedAddress,
  resolvedFamily,
  timeoutMs
) {
  const client = parsedUrl.protocol === "https:" ? https : http;
  const hostname = parsedUrl.hostname.replace(/^\[|\]$/g, "");

  return new Promise((resolve, reject) => {
    const req = client.request(
      {
        protocol: parsedUrl.protocol,
        hostname,
        port: parsedUrl.port
          ? Number(parsedUrl.port)
          : parsedUrl.protocol === "https:"
          ? 443
          : 80,
        path: `${parsedUrl.pathname}${parsedUrl.search}`,
        method: "GET",
        headers: {
          Accept: "image/*",
          "User-Agent": "LostFound-VisionAgent/1.0",
        },
        servername: parsedUrl.protocol === "https:" ? hostname : undefined,
        lookup: (_host, options, cb) => {
          // Handle both callback(err, address, family) and { all: true } signatures.
          if (typeof options === "function") {
            return options(null, resolvedAddress, resolvedFamily);
          }
          if (options?.all) {
            return cb(null, [
              { address: resolvedAddress, family: resolvedFamily },
            ]);
          }
          return cb(null, resolvedAddress, resolvedFamily);
        },
      },
      (res) => resolve(res)
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(
        new AiServiceError(
          "IMAGE_FETCH_TIMEOUT",
          "Timed out fetching image",
          504
        )
      );
    });

    req.on("error", (err) => {
      if (err instanceof AiServiceError) {
        reject(err);
      } else {
        reject(
          new AiServiceError(
            "IMAGE_FETCH_FAILED",
            "Unable to download report image",
            502
          )
        );
      }
    });

    req.end();
  });
}

function readImageStream(res, timeoutMs) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      res.destroy();
      reject(
        new AiServiceError(
          "IMAGE_FETCH_TIMEOUT",
          "Timed out reading image response",
          504
        )
      );
    }, timeoutMs);

    const finish = (fn, arg) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(arg);
    };

    res.on("data", (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_IMAGE_BYTES) {
        res.destroy();
        finish(
          reject,
          new AiServiceError(
            "IMAGE_TOO_LARGE",
            "Image exceeds maximum allowed size",
            413
          )
        );
        return;
      }
      chunks.push(chunk);
    });

    res.on("end", () => {
      finish(resolve, Buffer.concat(chunks, totalBytes));
    });

    res.on("error", () => {
      finish(
        reject,
        new AiServiceError(
          "IMAGE_FETCH_FAILED",
          "Failed while reading image stream",
          502
        )
      );
    });
  });
}

/**
 * Safely downloads an image URL into a Gemini-compatible inlineData part.
 * Protects against SSRF by resolving and validating IPs before connecting,
 * pinning the socket to the validated IP, and manually validating every redirect.
 */
export async function fetchImageAsInlineData(
  imageUrl,
  timeoutMs = 10000,
  options = {}
) {
  if (!imageUrl || typeof imageUrl !== "string") {
    return null;
  }

  let currentUrl = imageUrl.trim();
  const lookupFn = options.lookupFn || dns.lookup;
  const validateUrlFn = options.validateUrlFn || validatePublicImageUrl;
  const deadline = Date.now() + timeoutMs;

  for (let hop = 0; hop <= MAX_IMAGE_REDIRECTS; hop++) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      throw new AiServiceError(
        "IMAGE_FETCH_TIMEOUT",
        "Timed out fetching image",
        504
      );
    }

    const { parsedUrl, resolvedAddress, resolvedFamily } =
      await validateUrlFn(currentUrl, { lookupFn, hop });

    const res = await requestWithPinnedLookup(
      parsedUrl,
      resolvedAddress,
      resolvedFamily,
      remainingMs
    );

    const status = res.statusCode || 0;
    if ([301, 302, 303, 307, 308].includes(status)) {
      res.resume();
      const location = res.headers.location;
      if (!location) {
        throw new AiServiceError(
          "IMAGE_REDIRECT_INVALID",
          "Redirect response missing Location header",
          502
        );
      }
      if (hop === MAX_IMAGE_REDIRECTS) {
        throw new AiServiceError(
          "IMAGE_TOO_MANY_REDIRECTS",
          "Too many redirects when fetching image",
          502
        );
      }
      currentUrl = new URL(location, parsedUrl).toString();
      continue;
    }

    if (status < 200 || status >= 300) {
      res.resume();
      throw new AiServiceError(
        "IMAGE_FETCH_FAILED",
        `Image fetch returned HTTP ${status}`,
        502
      );
    }

    const contentType = String(res.headers["content-type"] || "")
      .split(";")[0]
      .trim()
      .toLowerCase();

    if (!contentType.startsWith("image/")) {
      res.resume();
      throw new AiServiceError(
        "INVALID_IMAGE_TYPE",
        "Remote resource is not an image",
        400
      );
    }

    const contentLength = Number(res.headers["content-length"] || 0);
    if (contentLength > MAX_IMAGE_BYTES) {
      res.resume();
      throw new AiServiceError(
        "IMAGE_TOO_LARGE",
        "Image exceeds maximum allowed size",
        413
      );
    }

    const remainingReadMs = Math.max(100, deadline - Date.now());
    const buffer = await readImageStream(res, remainingReadMs);
    if (buffer.byteLength === 0) {
      throw new AiServiceError("EMPTY_IMAGE", "Downloaded image is empty", 400);
    }

    return {
      inlineData: {
        mimeType: contentType,
        data: buffer.toString("base64"),
      },
    };
  }

  throw new AiServiceError(
    "IMAGE_TOO_MANY_REDIRECTS",
    "Too many redirects when fetching image",
    502
  );
}

function extractTextFromResponse(response) {
  if (!response) return "";
  if (typeof response.text === "string" && response.text.trim()) {
    return response.text;
  }
  const parts = response.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    return parts
      .map((p) => (typeof p?.text === "string" ? p.text : ""))
      .join("")
      .trim();
  }
  return "";
}

function stripMarkdownFences(raw) {
  const trimmed = raw.trim();
  if (trimmed.startsWith("```")) {
    return trimmed
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
  }
  return trimmed;
}

/**
 * Calls Gemini with optional multimodal parts and returns parsed JSON.
 * Never returns mock data; throws AiServiceError on configuration, network,
 * timeout, or JSON parsing failures.
 */
export async function generateStructuredJson({
  parts,
  responseSchema,
  systemInstruction,
  temperature = 0.2,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  model = getGeminiModelName(),
}) {
  const client = getGeminiClient();

  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(
        new AiServiceError(
          "GEMINI_TIMEOUT",
          `Gemini request timed out after ${timeoutMs}ms`,
          504
        )
      );
    }, timeoutMs);
  });

  try {
    const config = {
      temperature,
      responseMimeType: "application/json",
      ...(responseSchema ? { responseSchema } : {}),
      ...(systemInstruction ? { systemInstruction } : {}),
    };

    const response = await Promise.race([
      client.models.generateContent({
        model,
        contents: [{ role: "user", parts }],
        config,
      }),
      timeoutPromise,
    ]);

    const rawText = extractTextFromResponse(response);
    if (!rawText) {
      throw new AiServiceError(
        "EMPTY_AI_RESPONSE",
        "Gemini returned an empty response",
        502
      );
    }

    const cleaned = stripMarkdownFences(rawText);
    try {
      return JSON.parse(cleaned);
    } catch {
      throw new AiServiceError(
        "INVALID_AI_JSON",
        "Gemini returned malformed JSON",
        502
      );
    }
  } catch (err) {
    if (err instanceof AiServiceError) throw err;
    const status = Number(err?.status || err?.statusCode || 502);
    throw new AiServiceError(
      "GEMINI_API_ERROR",
      err?.message ? `Gemini API error: ${err.message}` : "Gemini API call failed",
      status >= 400 && status < 600 ? status : 502
    );
  } finally {
    clearTimeout(timer);
  }
}
