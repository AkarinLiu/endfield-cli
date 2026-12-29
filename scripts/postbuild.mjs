import { chmodSync } from "node:fs";
import { fileURLToPath } from "node:url";

if (process.platform !== "win32") {
  const entry = fileURLToPath(new URL("../dist/main.js", import.meta.url));
  chmodSync(entry, 0o755);
}
