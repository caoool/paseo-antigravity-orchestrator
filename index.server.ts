import type { PluginServerContext } from "@getpaseo/plugin/server";
import { accessSync, constants, statSync } from "node:fs";
import { basename, delimiter, isAbsolute, join } from "node:path";
import { preferences } from "./shared/settings";
import { bridge } from "./server/bridge.js";

// The desktop daemon may itself be Electron. Do not change ELECTRON_RUN_AS_NODE
// in the session environment, which is also inherited by tools and terminals.
function nodeBinary(): string | undefined {
  if (/^node(?:\.exe)?$/i.test(basename(process.execPath))) return process.execPath;
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    const file = join(dir, process.platform === "win32" ? "node.exe" : "node");
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return file;
    } catch {
      /* Try the next absolute PATH entry. */
    }
  }
}

export default function contribute(server: PluginServerContext) {
  const node = nodeBinary();
  const store = server.registerSettings(preferences);
  if (!node) {
    console.warn("Antigravity Orchestrator inactive. Add Node.js 20+ to the daemon PATH.");
    return () => {};
  }
  // Paseo bundles server code without exposing an installation path. Only the
  // fixed, self-contained function below becomes source. All data stays on
  // stdio or in distinct argv entries. Never interpolate a user value here.
  const source = "(" + bridge.toString() + ")()";
  server.addHook("agent.open.before", async ({ request }) => {
    if (
      request.provider !== "antigravity" ||
      request.background ||
      request.purpose !== "interactive" ||
      request.wrap
    )
      return;
    const state = await store.read();
    const values = state.status === "ready" ? state.values : null;
    const local = request.workspaceId ? values?.workspaces[request.workspaceId] : undefined;
    const preset = local === undefined ? values?.host : local;
    const defaults = JSON.stringify(preset ?? null);
    return { ...request, wrap: [node, "--input-type=commonjs", "-e", source, "--", defaults] };
  });
  return () => {};
}
