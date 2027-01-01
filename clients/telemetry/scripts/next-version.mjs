// The registry owns the version sequence, including releases made with 2FA.
const response = await fetch("https://registry.npmjs.org/@dokod%2ftelemetry/latest", {
  signal: AbortSignal.timeout(20_000),
});
if (response.status === 404) {
  console.log("0.0.1");
} else {
  if (!response.ok) throw new Error(`npm returned HTTP ${response.status}`);
  const { version } = await response.json();
  const match = /^(\d+\.\d+)\.(\d+)$/.exec(version);
  if (!match) throw new Error("Expected a stable npm version");
  console.log(`${match[1]}.${Number(match[2]) + 1}`);
}
