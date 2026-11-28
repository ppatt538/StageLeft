// Run on the VPS. Credentials are written only to private files, never stdout.
import { randomBytes, createHash } from "node:crypto";
import { readFile, writeFile, mkdir, lstat, rename } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

function argument(name) {
  const index = process.argv.indexOf(name);
  if (index < 0 || !process.argv[index + 1] || process.argv[index + 1].startsWith("--")) {
    throw new Error(`Missing ${name}`);
  }
  return path.resolve(process.argv[index + 1]);
}

export async function generateAccess({ tokenFile, envFile, origin, rotate = false }) {
  const parsed = new URL(origin);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password ||
    parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error("Origin must be an HTTPS origin without a path.");
  }
  if (path.resolve(tokenFile) === path.resolve(envFile)) throw new Error("Use different token and environment file paths.");
  for (const file of [tokenFile, envFile]) {
    try {
      const stat = await lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Output must be a regular file, not a symlink.");
      if (file === tokenFile && !rotate) throw new Error("A token file already exists. Use --rotate to replace it and invalidate sessions.");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  let previous = "";
  try { previous = await readFile(envFile, "utf8"); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  if (!rotate && previous.split(/\r?\n/).some((line) =>
    /^[ \t]*(?:export[ \t]+)?STAGELEFT_ACCESS_TOKEN(?:_HASH)?[ \t]*=[ \t]*\S/.test(line))) {
    throw new Error("Access is already configured. Use --rotate to replace it and invalidate sessions.");
  }
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const updates = {
    STAGELEFT_ACCESS_TOKEN_HASH: tokenHash,
    SESSION_SECRET: randomBytes(48).toString("base64url"),
    STAGELEFT_PUBLIC_ORIGIN: parsed.origin,
  };
  // Drop any old plaintext credential. Preserve unrelated configuration.
  const keys = [...Object.keys(updates), "STAGELEFT_ACCESS_TOKEN"];
  const lines = previous.split(/\r?\n/).filter((line) =>
    !keys.some((key) => new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=`).test(line)));
  const text = lines.join("\n").replace(/\n*$/, "\n") +
    Object.entries(updates).map(([key, value]) => `${key}=${value}`).join("\n") + "\n";

  for (const file of [tokenFile, envFile]) await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const suffix = randomBytes(8).toString("hex");
  const tempToken = `${tokenFile}.${suffix}.tmp`;
  const tempEnv = `${envFile}.${suffix}.tmp`;
  await writeFile(tempToken, `${token}\n`, { mode: 0o600, flag: "wx" });
  await writeFile(tempEnv, text, { mode: 0o600, flag: "wx" });
  await rename(tempToken, tokenFile);
  await rename(tempEnv, envFile);
  // Return paths only: callers must never print credentials.
  return { tokenFile, envFile };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const index = process.argv.indexOf("--origin");
    if (index < 0 || !process.argv[index + 1]) throw new Error("Missing --origin");
    const result = await generateAccess({
      tokenFile: argument("--token-file"), envFile: argument("--env-file"),
      origin: process.argv[index + 1], rotate: process.argv.includes("--rotate"),
    });
    process.stdout.write(`Saved the access token privately to ${result.tokenFile}\nUpdated server configuration at ${result.envFile}\nRestart Stage Left to apply the credentials. Transfer the token privately, never through chat or a URL.\n`);
  } catch (error) {
    // Error messages are fixed strings or filesystem error codes, not file contents.
    process.stderr.write(`Token setup failed: ${error.code || error.message}\n`);
    process.exitCode = 1;
  }
}
