import { spawnSync } from "node:child_process";
import { cp, mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = path.join(root, "generated-artifacts/stageleft-vps");

function run(args, extraEnv = {}) {
  const result = spawnSync("pnpm", args, {
    cwd: root, stdio: "inherit",
    env: { ...process.env, ...extraEnv },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run(["run", "typecheck:libs"]);
run(["--filter", "@workspace/api-server", "run", "build"]);
run(["--filter", "@workspace/stage-left", "run", "build"], {
  BASE_PATH: "/", PORT: "4289", NODE_ENV: "production",
});

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(path.join(root, "artifacts/api-server/dist"), path.join(output, "server"), { recursive: true });
await cp(path.join(root, "artifacts/stage-left/dist/public"), path.join(output, "public"), { recursive: true });
await cp(path.join(root, "deploy"), path.join(output, "deploy"), { recursive: true });
await cp(path.join(root, "scripts/create-access-token.mjs"), path.join(output, "create-access-token.mjs"));
await writeFile(path.join(output, "package.json"), JSON.stringify({
  name: "stageleft-personal", private: true, version: "1.0.0", type: "module",
  engines: { node: ">=22.13.0" },
  scripts: { start: "node --env-file=.env server/index.mjs" },
}, null, 2) + "\n");
await cp(path.join(root, "deploy/.env.example"), path.join(output, ".env.example"));
await cp(path.join(root, "deploy/README.md"), path.join(output, "README.md"));

const archive = spawnSync("tar", ["-czf", path.join(root, "generated-artifacts/stageleft-vps.tar.gz"),
  "-C", path.dirname(output), path.basename(output)], { stdio: "inherit" });
if (archive.error) throw archive.error;
if (archive.status !== 0) process.exit(archive.status ?? 1);
process.stdout.write("VPS bundle: generated-artifacts/stageleft-vps.tar.gz\n");
