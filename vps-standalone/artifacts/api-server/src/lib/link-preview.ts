import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import tls from "node:tls";

const MAX_HTML_BYTES = 1_000_000;
const MAX_REDIRECTS = 3;
const REQUEST_TIMEOUT_MS = 5_000;
const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".test", ".invalid", ".example", ".onion"];

type ResolvedAddress = { address: string; family: 4 | 6 };
type PageResponse = { statusCode: number; contentType: string; location?: string; html: string };

export class InvalidPreviewUrlError extends Error {}

function isPublicIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && (b === 0 || b === 168 || (b === 88 && c === 99))) return false;
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

function ipv6Groups(address: string): number[] | null {
  let value = address.toLowerCase().split("%")[0];
  if (value.includes(".")) {
    const lastColon = value.lastIndexOf(":");
    const ipv4 = value.slice(lastColon + 1);
    if (!isPublicIpv4(ipv4)) return null;
    const octets = ipv4.split(".").map(Number);
    value = `${value.slice(0, lastColon)}:${((octets[0] << 8) | octets[1]).toString(16)}:${((octets[2] << 8) | octets[3]).toString(16)}`;
  }

  const [leftRaw, rightRaw = ""] = value.split("::");
  const left = leftRaw ? leftRaw.split(":") : [];
  const right = rightRaw ? rightRaw.split(":") : [];
  const missing = 8 - left.length - right.length;
  if (missing < 0 || (value.includes("::") && missing < 1) || (!value.includes("::") && missing !== 0)) return null;
  const groups = [...left, ...Array(missing).fill("0"), ...right].map((part) => Number.parseInt(part || "0", 16));
  return groups.length === 8 && groups.every((part) => Number.isInteger(part) && part >= 0 && part <= 0xffff)
    ? groups
    : null;
}

function isPublicIp(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isPublicIpv4(address);
  if (family !== 6) return false;

  const groups = ipv6Groups(address);
  if (!groups) return false;
  const first = groups[0];
  const second = groups[1];
  // Global unicast only. Excludes unspecified, loopback, mapped, unique-local,
  // link-local, multicast, and most IANA special-purpose IPv6 ranges.
  if (first < 0x2000 || first > 0x3fff) return false;
  if (first === 0x2001 && (second <= 0x01ff || second === 0x0db8)) return false;
  if (first === 0x2002 || first === 0x3fff) return false;
  return true;
}

function parsePublicHttpUrl(raw: string, httpsOnly = false): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new InvalidPreviewUrlError("A valid web URL is required.");
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  const blockedName = hostname === "localhost" || BLOCKED_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
  if (
    (httpsOnly ? url.protocol !== "https:" : !["http:", "https:"].includes(url.protocol)) ||
    !hostname ||
    url.username ||
    url.password ||
    blockedName
  ) {
    throw new InvalidPreviewUrlError("Only public HTTP or HTTPS URLs can be previewed.");
  }
  url.hash = "";
  return url;
}

async function resolvePublicAddress(hostname: string): Promise<ResolvedAddress> {
  const normalizedHost = hostname.replace(/^\[|\]$/g, "");
  const ipFamily = isIP(normalizedHost);
  let dnsTimer: ReturnType<typeof setTimeout> | undefined;
  const addresses = await Promise.race([
    ipFamily
      ? Promise.resolve([{ address: normalizedHost, family: ipFamily as 4 | 6 }])
      : dns.lookup(normalizedHost, { all: true, verbatim: true }),
    new Promise<never>((_resolve, reject) => {
      dnsTimer = setTimeout(() => reject(new Error("DNS lookup timed out.")), REQUEST_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(dnsTimer));

  if (!addresses.length || addresses.some(({ address }) => !isPublicIp(address))) {
    throw new InvalidPreviewUrlError("The URL must resolve only to public IP addresses.");
  }
  const first = addresses[0];
  if (first.family !== 4 && first.family !== 6) {
    throw new InvalidPreviewUrlError("The URL must resolve to a public IP address.");
  }
  return { address: first.address, family: first.family };
}

function requestPage(url: URL, resolved: ResolvedAddress): Promise<PageResponse> {
  return new Promise((resolve, reject) => {
    const isHttps = url.protocol === "https:";
    const originalHost = url.hostname.replace(/^\[|\]$/g, "");
    const options: http.RequestOptions | https.RequestOptions = {
      hostname: resolved.address,
      family: resolved.family,
      port: url.port ? Number(url.port) : isHttps ? 443 : 80,
      path: `${url.pathname}${url.search}`,
      method: "GET",
      agent: false,
      headers: {
        Host: url.host,
        Accept: "text/html,application/xhtml+xml;q=0.9",
        "Accept-Encoding": "identity",
        "User-Agent": "StageLeftLinkPreview/1.0",
      },
      timeout: REQUEST_TIMEOUT_MS,
    };
    if (isHttps) {
      Object.assign(options, {
        servername: isIP(originalHost) ? undefined : originalHost,
        checkServerIdentity: (_host: string, certificate: tls.PeerCertificate) =>
          tls.checkServerIdentity(originalHost, certificate),
      });
    }

    const client = isHttps ? https : http;
    const request = client.request(options, (response) => {
      response.on("error", reject);
      const statusCode = response.statusCode ?? 0;
      const location = response.headers.location;
      const contentType = response.headers["content-type"] ?? "";
      if ([301, 302, 303, 307, 308].includes(statusCode) && location) {
        response.destroy();
        resolve({ statusCode, contentType, location, html: "" });
        return;
      }
      if (statusCode < 200 || statusCode >= 300) {
        response.destroy();
        resolve({ statusCode, contentType, html: "" });
        return;
      }
      if (!/^(text\/html|application\/xhtml\+xml)(?:;|$)/i.test(contentType)) {
        response.destroy();
        resolve({ statusCode, contentType, html: "" });
        return;
      }

      const declaredLength = Number(response.headers["content-length"]);
      if (Number.isFinite(declaredLength) && declaredLength > MAX_HTML_BYTES) {
        response.destroy(new Error("The page is too large to preview."));
        return;
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      response.on("data", (chunk: Buffer | string) => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        bytes += buffer.length;
        if (bytes > MAX_HTML_BYTES) {
          response.destroy(new Error("The page is too large to preview."));
          return;
        }
        chunks.push(buffer);
      });
      response.on("end", () => {
        resolve({ statusCode, contentType, html: Buffer.concat(chunks).toString("utf8") });
      });
    });

    const deadline = setTimeout(() => request.destroy(new Error("The preview exceeded its time limit.")), REQUEST_TIMEOUT_MS);
    request.once("close", () => clearTimeout(deadline));
    request.setTimeout(REQUEST_TIMEOUT_MS, () => request.destroy(new Error("The page took too long to respond.")));
    request.on("error", reject);
    request.end();
  });
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#([0-9]+);/g, (_match, code: string) => String.fromCodePoint(Number.parseInt(code, 10)));
}

function getMetaContent(html: string, name: string): string | undefined {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const attributes: Record<string, string> = {};
    for (const match of tag.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attributes[match[1].toLowerCase()] = decodeHtmlEntities(match[2] ?? match[3] ?? match[4] ?? "");
    }
    if ([attributes.property, attributes.name].some((value) => value?.toLowerCase() === name)) {
      const content = attributes.content?.trim();
      if (content) return content;
    }
  }
  return undefined;
}

export function extractPreviewImageUrl(html: string, pageUrl: string): string | null {
  const rawImage =
    getMetaContent(html, "og:image:secure_url") ??
    getMetaContent(html, "og:image") ??
    getMetaContent(html, "twitter:image");
  if (!rawImage) return null;

  try {
    const imageUrl = new URL(rawImage, pageUrl);
    if (imageUrl.protocol !== "https:" || imageUrl.username || imageUrl.password) return null;
    return imageUrl.toString();
  } catch {
    return null;
  }
}

export async function fetchLinkPreviewImage(rawUrl: string): Promise<string | null> {
  let currentUrl = parsePublicHttpUrl(rawUrl);
  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
    const address = await resolvePublicAddress(currentUrl.hostname);
    const response = await requestPage(currentUrl, address);
    if (response.location) {
      if (redirectCount === MAX_REDIRECTS) throw new Error("The page redirected too many times.");
      const redirectedUrl = parsePublicHttpUrl(new URL(response.location, currentUrl).toString());
      if (currentUrl.protocol === "https:" && redirectedUrl.protocol !== "https:") {
        throw new Error("The page attempted an insecure redirect.");
      }
      currentUrl = redirectedUrl;
      continue;
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error("The page could not be read.");
    }

    const imageUrl = extractPreviewImageUrl(response.html, currentUrl.toString());
    if (!imageUrl) return null;
    const safeImageUrl = parsePublicHttpUrl(imageUrl, true);
    await resolvePublicAddress(safeImageUrl.hostname);
    return safeImageUrl.toString();
  }
  return null;
}
