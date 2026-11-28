import { randomBytes } from "node:crypto";
import { Router, type Request, type RequestHandler } from "express";
import cookieParser from "cookie-parser";
import { rateLimit } from "express-rate-limit";
import { LoginStageleftBody } from "@workspace/api-zod";
import { isAIConfigured } from "../lib/ai";
import {
  accessConfigForHash, constantTimeEqual, getEnvironmentAccessConfig, hashCredential, SESSION_COOKIE,
  SESSION_MS, sessionCookieOptions, validBrowserOrigin, type AccessConfig,
} from "../lib/access-config";
import { accessStore, type AccessStore } from "../lib/access-store";

type ConfigReader = () => AccessConfig | null | Promise<AccessConfig | null>;

async function readConfig(store: AccessStore, readEnvironment: ConfigReader): Promise<AccessConfig | null> {
  const configured = await readEnvironment();
  if (configured) return configured;
  const previewSetupAllowed = process.env.NODE_ENV !== "production" &&
    (Boolean(process.env.REPL_ID) || process.env.STAGELEFT_PREVIEW_SETUP === "true");
  if (!previewSetupAllowed) return null;
  const hash = await store.getPreviewTokenHash();
  return hash ? accessConfigForHash(hash) : null;
}

function validSetupOrigin(req: Request): boolean {
  if (!req.secure || req.get("sec-fetch-site") === "cross-site") return false;
  const host = req.get("host") ?? "";
  if (!/^[a-z0-9.-]+(?::\d+)?$/i.test(host)) return false;
  return req.get("origin") === `https://${host}`;
}

async function authenticatedSession(req: Request, store: AccessStore, config: AccessConfig): Promise<boolean> {
  const value: unknown = req.cookies?.[SESSION_COOKIE];
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value)) return false;
  const session = await store.findSession(hashCredential(value));
  return Boolean(session && session.expiresAt.getTime() > Date.now() &&
    constantTimeEqual(session.generation, config.generation));
}

export function createAccessRouter(store: AccessStore = accessStore, readEnvironment: ConfigReader = getEnvironmentAccessConfig) {
  const router = Router();
  router.use(cookieParser());
  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  router.get("/stageleft/session", async (req, res) => {
    const config = await readConfig(store, readEnvironment);
    if (config && !validBrowserOrigin(req, config, false)) {
      res.status(403).json({ error: "This origin is not allowed." }); return;
    }
    res.json({
      authenticated: Boolean(config && await authenticatedSession(req, store, config)),
      configured: Boolean(config), authMode: "access-token", aiConfigured: isAIConfigured(),
    });
  });
  const loginLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 10,
    standardHeaders: "draft-8", legacyHeaders: false,
    message: { error: "Too many sign-in attempts. Try again in 15 minutes." },
  });
  const globalLoginLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 100, keyGenerator: () => "all-sign-ins",
    standardHeaders: false, legacyHeaders: false,
    message: { error: "Sign-in is temporarily rate limited. Try again later." },
  });
  router.post("/stageleft/login", loginLimit, globalLoginLimit, async (req, res) => {
    const config = await readConfig(store, readEnvironment);
    if (!config) {
      res.status(503).json({ error: "Access is not configured. Set a Stage Left access-token hash, session secret and HTTPS public origin on the server." });
      return;
    }
    if (!validBrowserOrigin(req, config, true)) {
      res.status(403).json({ error: "Sign in from the app's own HTTPS address." }); return;
    }
    const parsed = LoginStageleftBody.safeParse(req.body);
    if (!parsed.success || !constantTimeEqual(hashCredential(parsed.data.password), config.tokenHash)) {
      res.status(401).json({ error: "That access token did not work." }); return;
    }
    await issueSession(req, res, store, config);
  });
  const setupLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 5,
    standardHeaders: "draft-8", legacyHeaders: false,
    message: { error: "Too many setup attempts. Try again in 15 minutes." },
  });
  router.post("/stageleft/setup", setupLimit, globalLoginLimit, async (req, res) => {
    if (!validSetupOrigin(req)) {
      res.status(403).json({ error: "Set up access from this secure preview." }); return;
    }
    if (await readConfig(store, readEnvironment)) {
      res.status(409).json({ error: "Private access is already configured. Sign in with your existing token." }); return;
    }
    const parsed = LoginStageleftBody.safeParse(req.body);
    const token = parsed.success ? parsed.data.password : "";
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
      res.status(400).json({ error: "Use a 32-byte random token (43 URL-safe characters)." }); return;
    }
    const tokenHash = hashCredential(token);
    const config = accessConfigForHash(tokenHash);
    if (!config) {
      res.status(503).json({ error: "The server session secret is not configured." }); return;
    }
    if (!await store.claimPreviewTokenHash(tokenHash)) {
      res.status(409).json({ error: "Private access was already set up in this preview. Sign in with that token." }); return;
    }
    await issueSession(req, res, store, config);
  });
  router.post("/stageleft/setup/generate", setupLimit, globalLoginLimit, async (req, res) => {
    if (!validSetupOrigin(req)) {
      res.status(403).json({ error: "Set up access from this secure preview." }); return;
    }
    if (await readConfig(store, readEnvironment)) {
      res.status(409).json({ error: "Private access is already configured. Sign in with your existing token." }); return;
    }
    const token = randomBytes(32).toString("base64url");
    const tokenHash = hashCredential(token);
    const config = accessConfigForHash(tokenHash);
    if (!config) {
      res.status(503).json({ error: "The server session secret is not configured." }); return;
    }
    if (!await store.claimPreviewTokenHash(tokenHash)) {
      res.status(409).json({ error: "Private access was already set up in this preview. Sign in with that token." }); return;
    }
    await issueSession(req, res, store, config, token);
  });
  router.post("/stageleft/logout", async (req, res) => {
    const config = await readConfig(store, readEnvironment);
    if (!config || !validBrowserOrigin(req, config, true)) {
      res.status(403).json({ error: "Sign out from the app's own HTTPS address." }); return;
    }
    const sid: unknown = req.cookies?.[SESSION_COOKIE];
    if (typeof sid === "string") await store.deleteSession(hashCredential(sid));
    res.clearCookie(SESSION_COOKIE, sessionCookieOptions(config.production));
    res.status(204).end();
  });
  return router;
}

async function issueSession(req: Request, res: import("express").Response, store: AccessStore, config: AccessConfig, oneTimeAccessToken?: string): Promise<void> {
  const sid = randomBytes(32).toString("base64url");
  await store.pruneSessions();
  const oldSid: unknown = req.cookies?.[SESSION_COOKIE];
  if (typeof oldSid === "string") await store.deleteSession(hashCredential(oldSid));
  await store.createSession({
    idHash: hashCredential(sid), generation: config.generation,
    expiresAt: new Date(Date.now() + SESSION_MS),
  });
  res.cookie(SESSION_COOKIE, sid, { ...sessionCookieOptions(config.production), maxAge: SESSION_MS });
  const response = { authenticated: true, configured: true, authMode: "access-token", aiConfigured: isAIConfigured() };
  res.json(oneTimeAccessToken ? { ...response, accessToken: oneTimeAccessToken } : response);
}

export function createDeskAccess(store: AccessStore = accessStore, readEnvironment: ConfigReader = getEnvironmentAccessConfig): RequestHandler {
  return async (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    const config = await readConfig(store, readEnvironment);
    if (!config) {
      res.status(503).json({ error: "Standalone access has not been configured. The personal desk is locked." }); return;
    }
    const authorization = req.get("authorization");
    if (authorization) {
      // Scoped agent tokens are distinct from the owner sign-in token. They
      // cannot list, mint or revoke credentials, even with write scope.
      const match = /^Bearer ([a-f0-9]{64})$/i.exec(authorization);
      const token = match ? await store.findApiToken(hashCredential(match[1]!)) : null;
      if (!token) { res.status(401).json({ error: "Unauthorized" }); return; }
      const routePath = req.path.toLowerCase();
      if (routePath === "/tokens" || routePath.startsWith("/tokens/")) {
        res.status(403).json({ error: "Token management requires the owner's browser session." }); return;
      }
      if (!["GET", "HEAD"].includes(req.method) && !token.scopes.split(",").includes("write")) {
        res.status(403).json({ error: "This API token is read-only." }); return;
      }
      if (!validBrowserOrigin(req, config, false)) {
        res.status(403).json({ error: "This origin is not allowed." }); return;
      }
      await store.touchApiToken(token.id);
      next(); return;
    }
    if (!validBrowserOrigin(req, config, !["GET", "HEAD"].includes(req.method))) {
      res.status(403).json({ error: "This origin is not allowed." }); return;
    }
    if (!await authenticatedSession(req, store, config)) {
      res.status(401).json({ error: "Your session has ended. Sign in again." }); return;
    }
    next();
  };
}

export const accessRouter = createAccessRouter();
export const requireDeskAccess = createDeskAccess();
