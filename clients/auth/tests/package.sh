#!/usr/bin/env bash
# Run outside the workspace so a local SDK cannot hide an incomplete tarball.
set -euo pipefail
root=$PWD
project=$(mktemp -d)
trap 'rm -rf "$project"' EXIT
cd "$project"
echo '{"private":true,"type":"module"}' > package.json
npm install --offline --ignore-scripts --no-fund --no-audit "$root/output/auth/dokod-auth.tgz"
cat > check.mts <<'TS'
import { createAuth } from "@dokod/auth";
const auth = createAuth({ dokodOrigin: "https://example.test", accountOrigin: "https://example.test", appId: "dokod" });
const account = await auth.status(new AbortController().signal);
if (account !== undefined) throw new Error("Unexpected account in an empty profile");
TS
"$root/clients/auth/node_modules/.bin/tsc" --strict --noEmit --target es2022 --module nodenext check.mts
HOME="$project" USERPROFILE="$project" node check.mts
test -f node_modules/@dokod/auth/LICENSE
node -e 'const p = require("./node_modules/@dokod/auth/package.json"); if (p.license !== "MIT" || p.homepage !== "https://dokod.ai" || p.repository?.type !== "git" || p.repository?.url !== "git+https://github.com/dokod-ai/dokod.git" || p.repository?.directory !== "clients/auth" || p.devDependencies) throw new Error("Unexpected published package metadata");'
