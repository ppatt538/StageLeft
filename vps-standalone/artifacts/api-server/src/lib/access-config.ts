import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Request, CookieOptions } from "express";

export const SESSION_COOKIE = "__Host-stageleft_session";
export const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
export const hashCredential = (value: string) => createHash("sha256").update(value).digest("hex");

export interface AccessConfig {
  tokenHash: string;
  generation: string;
  publicOrigin?: string;
  production: boolean;
}

export function accessConfigForHash(tokenHash: string): AccessConfig | null {
  const secret = process.env.SESSION_SECRET;
  const production = process.env.NODE_ENV === "production";
  if (!/^[a-f0-9]{64}$/i.test(tokenHash) || !secret || secret.length < 32) return null;
  let publicOrigin: string | undefined;
  if (process.env.STAGELEFT_PUBLIC_ORIGIN) {
    try {
      const url = new URL(process.env.STAGELEFT_PUBLIC_ORIGIN);
      if (url.protocol !== "https:" || url.username || url.password ||
        url.search || url.hash || url.pathname !== "/") return null;
      publicOrigin = url.origin;
    } catch { return null; }
  }
  if (production && !publicOrigin) return null;
  return {
    tokenHash: tokenHash.toLowerCase(), production, publicOrigin,
    generation: createHmac("sha256", secret).update(`stageleft-session:${tokenHash.toLowerCase()}`).digest("hex"),
  };
}

export function getEnvironmentAccessConfig(): AccessConfig | null {
  const token = process.env.STAGELEFT_ACCESS_TOKEN;
  const storedHash = process.env.STAGELEFT_ACCESS_TOKEN_HASH;
  const production = process.env.NODE_ENV === "production";
  // On the VPS prefer a hash. Plaintext credentials are supported as a secret
  // for preview setup, never exposed to the client or written to the database.
  if (storedHash && !/^[a-f0-9]{64}$/i.test(storedHash)) return null;
  if (token && !/^[A-Za-z0-9_-]{43,256}$/.test(token)) return null;
  if (token && storedHash && !constantTimeEqual(hashCredential(token), storedHash.toLowerCase())) return null;
  const tokenHash = storedHash?.toLowerCase() || (token ? hashCredential(token) : undefined);
  if (!tokenHash) return null;

  // Rotating either credential immediately makes old sessions unusable.
  return accessConfigForHash(tokenHash);
}

export function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex"), right = Buffer.from(b, "hex");
  return left.length === 32 && right.length === 32 && timingSafeEqual(left, right);
}

export function validBrowserOrigin(req: Request, config: AccessConfig, required: boolean): boolean {
  if (config.production && !req.secure) return false;
  const origin = req.get("origin");
  if (req.get("sec-fetch-site") === "cross-site") return false;
  if (!origin) return !required;
  const host = req.get("host") ?? "";
  if (!config.publicOrigin && !/^[a-z0-9.-]+(?::\d+)?$/i.test(host)) return false;
  return origin === (config.publicOrigin || `https://${host}`);
}

export function sessionCookieOptions(production: boolean): CookieOptions {
  return {
    httpOnly: true, secure: true, path: "/",
    // Partitioned cookies allow the HTTPS development preview to be embedded
    // without storing a long-lived access token in JavaScript. VPS is strict.
    sameSite: production ? "strict" : "none",
    partitioned: !production,
  };
}
