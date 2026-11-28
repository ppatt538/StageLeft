# Stage Left VPS source

This directory is the standalone Stage Left source selected for VPS hosting.
It is kept separate from the older StageLeft files at the repository root.

## Build an upgrade

```sh
git clone --branch vps-standalone --depth 1 \
  https://github.com/ppatt538/StageLeft.git
cd StageLeft/vps-standalone
pnpm install --frozen-lockfile
pnpm build:vps
```

The release archive is written to
`generated-artifacts/stageleft-vps.tar.gz`. Follow `deploy/README.md` for
installing it. Keep the PostgreSQL database, uploaded files, and private
environment file outside the release directory when upgrading.

This repository and branch are public. Do not add `.env` files, credentials,
database exports, personal data, or uploaded media to GitHub.
