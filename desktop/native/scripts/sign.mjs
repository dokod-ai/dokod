import { execFileSync } from "node:child_process";
export const run = (file, args, options = {}) => execFileSync(file, args, { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8", ...options });
const dictionary = entries => Object.entries(entries).map(([key, value]) => `<key>${key}</key>${encode(value)}`).join("\n");
export const plist = entries => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
${dictionary(entries)}
</dict></plist>
`;
const encode = value => typeof value === "boolean" ? (value ? "<true/>" : "<false/>")
  : typeof value === "number" ? `<integer>${value}</integer>`
  : Array.isArray(value) ? `<array>${value.map(encode).join("")}</array>`
  : typeof value === "object" ? `<dict>${dictionary(value)}</dict>` : `<string>${value}</string>`;
export const identity = process.env.DOKOD_SIGNING_IDENTITY || "-";

// Inside-out signing; every executable runs under the Hardened Runtime.
export function sign(path, { identifier, entitlements } = {}) {
  run("/usr/bin/codesign", ["--force", "--options", "runtime", ...(identity === "-" ? [] : ["--timestamp"]),
    "--sign", identity, ...(identifier ? ["--identifier", identifier] : []),
    ...(entitlements ? ["--entitlements", entitlements] : []), path]);
}
