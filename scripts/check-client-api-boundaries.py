"""Catch dokod and Account API paths declared outside the shared TypeScript SDK."""
from pathlib import Path
import re
import subprocess
import sys

root = Path(__file__).resolve().parents[1]
files = subprocess.check_output(
    ["git", "ls-files", "-co", "--exclude-standard", "-z", "--", "clients/auth/src", "clients/telemetry/src", "web/apps", "web/packages"],
    cwd=root,
).decode().split("\0")
route = re.compile(r"""["'`](?:https?://(?:[\w.-]+\.)?dokod\.ai(?::\d+)?|\$\{[^}]+\})?/(?:v1(?:/|["'`?])|api/account(?:/|["'`])|auth/v1/)""")
errors = []
for filename in files:
    path = root / filename
    if path.suffix not in {".js", ".ts", ".tsx", ".html", ".mjs"} or not path.is_file():
        continue
    if filename.startswith("web/") and not ({'src', 'public'} & set(path.relative_to(root).parts) or path.suffix == ".html"):
        continue
    if ".test." in path.name or ".spec." in path.name:
        continue
    for number, line in enumerate(path.read_text().splitlines(), 1):
        if not line.lstrip().startswith(("//", "*")) and route.search(line):
            errors.append(f"{filename}:{number}: call the SDK instead of declaring a service route")
if errors:
    sys.exit("\n".join(errors))
