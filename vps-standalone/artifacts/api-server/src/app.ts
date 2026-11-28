import express, { type Express } from "express";
import path from "node:path";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.disable("x-powered-by");
app.set("trust proxy", "loopback");
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  next();
});
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false, limit: "1mb" }));

app.use("/api", router);
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API route not found" });
});

// A single Node process serves the compiled app and API on the VPS.
// No absolute Replit domains, managed proxies or development servers are needed.
if (process.env.STAGELEFT_PUBLIC_DIR) {
  const publicDir = path.resolve(process.env.STAGELEFT_PUBLIC_DIR);
  app.use(express.static(publicDir, {
    index: false,
    setHeaders(res, filePath) {
      res.setHeader("Cache-Control", filePath.includes(`${path.sep}assets${path.sep}`)
        ? "public, max-age=31536000, immutable" : "no-cache");
    },
  }));
  app.get("/{*path}", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.sendFile(path.join(publicDir, "index.html"));
  });
}

app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  req.log.error({ errorType: err instanceof Error ? err.name : "UnknownError" }, "Request failed");
  if (res.headersSent) return;
  if (err && typeof err === "object" && "code" in err && err.code === "LIMIT_FILE_SIZE") {
    res.status(413).json({ error: "Images must be at most 10 MB." });
    return;
  }
  res.status(500).json({ error: "The request could not be completed. Please try again." });
});

export default app;
