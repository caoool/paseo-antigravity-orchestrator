// This function runs in a new Node process. Keep all helpers and imports inside it.
export function bridge() {
  const { spawn, execFile } = require("node:child_process");
  const { basename } = require("node:path");
  const { createInterface } = require("node:readline");
  const [defaults, binary, ...args] = process.argv.slice(1);

  // Paseo also applies its launch wrap to other tools. Never interpret their I/O.
  if (
    !/^agy(?:-\d[\w.]*)?(?:\.exe)?$/i.test(basename(binary)) ||
    args[0] !== "acp" ||
    args.slice(1).some((arg) => arg !== "--stdio")
  ) {
    const pass = spawn(binary, args, { stdio: "inherit" });
    pass.on("exit", (code) => process.exit(code ?? 1));
    pass.on("error", () => process.exit(1));
    for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => pass.kill(s));
    return;
  }

  const session = { options: [], id: null, mode: null, model: null };
  const prefs = { agy_transport: "acp", agy_planner: "", agy_executor: "" };
  const preset = JSON.parse(defaults);
  const models = new Map();
  const pending = new Map();
  const write = (stream, data) => stream.write(JSON.stringify(data) + "\n");
  const emit = (data) => write(process.stdout, { jsonrpc: "2.0", ...data });
  const reply = (id, result) => emit({ id, result });
  const reject = (id, message) => {
    if (id != null) emit({ id, error: { code: -32000, message } });
  };
  const update = (payload) =>
    emit({ method: "session/update", params: { sessionId: session.id, update: payload } });
  const lines = (input) => createInterface({ input, crlfDelay: Infinity });
  let acp,
    native,
    probe,
    init,
    open,
    stopping = false;
  let active = false;
  const signal = (child, sig) => {
    if (child && child.exitCode === null && child.signalCode === null) {
      try {
        child.kill(sig);
      } catch {
        /* The process already ended. */
      }
    }
  };
  function shutdown(code) {
    if (stopping) return;
    stopping = true;
    process.exitCode = code;
    process.stdin.destroy();
    for (const child of [acp, native, probe]) {
      signal(child, "SIGTERM");
      setTimeout(() => signal(child, "SIGKILL"), 1500).unref();
    }
  }
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => shutdown(0));
  process.stdout.on("error", () => shutdown(1));

  // Look up labels in the current account. CLI role settings accept display
  // names on versions that silently ignore the equivalent slug.
  const catalog = new Promise((resolve) => {
    probe = execFile(
      binary,
      ["models"],
      { timeout: 10000, maxBuffer: 512 * 1024, windowsHide: true },
      (error, stdout) => {
        probe = null;
        if (!error) {
          for (const row of stdout.split(/\r?\n/)) {
            const [id, label] = row.trim().split("\t");
            if (
              !/^[a-z0-9._-]{1,120}$/i.test(id) ||
              !label ||
              label.length > 150 ||
              /[\x00-\x1f]/.test(label)
            )
              continue;
            const planner = /^(?:gemini-(?:\d+-)?(?:carbon|neon|argon)|claude-opus)-/.test(id);
            const executor = /^(?:gemini-(?:\d+-)?(?:helium|hydrogen|neon)|claude-sonnet)-/.test(id);
            if (planner || executor) models.set(id, { label, planner, executor });
          }
        }
        if (models.get(preset?.planner)?.planner && models.get(preset?.executor)?.executor) {
          prefs.agy_planner = preset.planner;
          prefs.agy_executor = preset.executor;
          prefs.agy_transport = "cli";
        }
        resolve();
      },
    );
  });

  function settings() {
    const roles = ["planner", "executor"].map((role) => {
      const key = "agy_" + role;
      const options = Array.from(models)
        .filter(([, m]) => m[role])
        .map(([value, m]) => ({ value, name: m.label }));
      if (!prefs[key]) {
        const first = options.find((o) => o.value !== prefs.agy_planner);
        prefs[key] = (first ?? options[0])?.value ?? "";
      }
      return {
        type: "select",
        id: key,
        name: role === "planner" ? "CLI planner" : "CLI executor",
        currentValue: prefs[key],
        options,
      };
    });
    if (roles.some((r) => !r.options.length)) return [];
    return [
      {
        type: "select",
        id: "agy_transport",
        name: "Orchestrator",
        description:
          "Custom uses the native CLI for text turns. Use Auto for workspace edits. No interactive approvals.",
        currentValue: prefs.agy_transport,
        options: [
          { value: "acp", name: "Built-in ACP" },
          { value: "cli", name: "Custom CLI pair" },
        ],
      },
      ...roles,
    ];
  }
  function decorate(data) {
    if (!Array.isArray(data?.configOptions)) return;
    session.options = data.configOptions;
    session.mode = session.options.find((o) => o.id === "mode")?.currentValue ?? session.mode;
    session.model = session.options.find((o) => o.id === "model")?.currentValue ?? session.model;
    if (session.options.some((o) => Object.hasOwn(prefs, o.id))) throw Error("Option ID conflict");
    data.configOptions = [...session.options, ...settings()];
  }

  function startAcp() {
    const child = spawn(binary, args, { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
    acp = child;
    child.stdin.on("error", () => {});
    child.on("error", () => shutdown(1));
    child.on("close", (code) => {
      if (acp === child) shutdown(code || 0);
    });
    const stream = lines(child.stdout);
    (async () => {
      for await (const line of stream) {
        if (child !== acp || stopping) break;
        const r = JSON.parse(line);
        if (restoring) {
          if (!r.method && r.id === restoring.id) restoring.done(r.result);
          else if (r.method && r.id != null)
            write(child.stdin, {
              jsonrpc: "2.0",
              id: r.id,
              error: { code: -32601, message: "No client during reload" },
            });
          continue;
        }
        if (!r.method && pending.has(r.id)) {
          const q = pending.get(r.id);
          pending.delete(r.id);
          if (q.method === "session/prompt") active = false;
          if (r.result) {
            if (q.method === "session/new" || q.method === "session/load") {
              open = q.params;
              session.id = r.result.sessionId ?? open.sessionId;
              session.mode = r.result.modes?.currentModeId;
              session.model = r.result.models?.currentModelId;
              await catalog;
            }
            if (q.method === "session/set_mode") session.mode = q.params.modeId;
            if (q.method === "session/set_model") session.model = q.params.modelId;
            decorate(r.result);
          }
        } else if (
          r.method === "session/update" &&
          r.params.update?.sessionUpdate === "config_option_update"
        ) {
          await catalog;
          decorate(r.params.update);
        }
        if (child === acp) emit(r);
      }
    })().catch(() => shutdown(1));
  }
  async function pauseAcp() {
    const old = acp;
    if (!old) return;
    acp = null;
    const exited = new Promise((resolve) => old.once("close", resolve));
    old.stdin.end();
    const timer = setTimeout(() => signal(old, "SIGTERM"), 2000);
    const kill = setTimeout(() => signal(old, "SIGKILL"), 4000);
    await exited;
    clearTimeout(timer);
    clearTimeout(kill);
  }

  // Reopen only when a later request needs ACP. Never reuse a writer that
  // predates a native CLI turn, and never replay the restored history twice.
  let restoring = null;
  async function restoreAcp() {
    const desired = { mode: session.mode, model: session.model };
    function call(method, params) {
      return new Promise((resolve, reject) => {
        const id = "restore:" + method + ":" + (params.configId ?? "");
        const timer = setTimeout(() => reject(Error("Restore timed out")), 30000);
        restoring = {
          id,
          done: (result) => {
            clearTimeout(timer);
            if (!result) reject(Error("Restore failed"));
            else resolve(result);
          },
        };
        write(acp.stdin, { jsonrpc: "2.0", id, method, params });
      });
    }
    startAcp();
    await call("initialize", init);
    const loaded = await call("session/load", { ...open, sessionId: session.id });
    session.mode = loaded.modes?.currentModeId;
    session.model = loaded.models?.currentModelId;
    decorate(loaded);
    for (const configId of ["model", "mode"]) {
      const value = desired[configId];
      if (value && session[configId] !== value) {
        decorate(await call("session/set_config_option", { sessionId: session.id, configId, value }));
      }
    }
    restoring = null;
  }

  let cancelled = false;
  function cancel() {
    cancelled = true;
    const child = native;
    if (child) {
      signal(child, "SIGTERM");
      setTimeout(() => signal(child, "SIGKILL"), 1500).unref();
    }
  }

  async function customTurn(q) {
    const { sessionId, prompt } = q.params;
    if (!/^[\w-]{1,128}$/.test(sessionId) || !settings().length)
      return reject(q.id, "No valid CLI session or role catalog. Reload the agent.");
    if (
      !Array.isArray(prompt) ||
      !prompt.length ||
      !prompt.every((x) => x.type === "text" && typeof x.text === "string")
    )
      return reject(q.id, "Custom CLI supports text only. Choose Built-in ACP for attachments.");
    const content = prompt.map((x) => x.text).join("\n");
    if (content.trimStart().startsWith("/")) return reject(q.id, "Choose Built-in ACP for slash commands.");
    const mode = session.mode;
    if (!["default", "auto", "plan", "accept-edits"].includes(mode))
      return reject(q.id, "An explicit supported permission mode is required.");
    const planner = models.get(prefs.agy_planner);
    const executor = models.get(prefs.agy_executor);
    if (!planner?.planner || !executor?.executor)
      return reject(q.id, "Select both roles from this account's catalog.");
    const config = { orchestrator: { planner: planner.label, executor: executor.label } };
    const selected = session.options
      .find((o) => o.id === "model")
      ?.options?.find((o) => o.value === session.model)?.name;
    if (!/^Orchestrator \([\w .-]+\)$/.test(selected ?? ""))
      return reject(q.id, "Select an Orchestrator model before choosing a custom pair.");
    active = true;
    cancelled = false;
    const tools = new Set();
    const finishTool = (toolCallId, status) => {
      tools.delete(toolCallId);
      update({ sessionUpdate: "tool_call_update", toolCallId, status });
    };
    let response,
      initialized = false,
      denied = false;
    try {
      await pauseAcp();
      if (stopping || cancelled) return reply(q.id, { stopReason: "cancelled" });
      const child = spawn(
        binary,
        [
          "--no-server",
          "--mode",
          mode,
          "--model",
          selected,
          "--settings",
          JSON.stringify(config),
          "--conversation",
          sessionId,
          "--disable-slash-commands",
          "--input-format",
          "stream-json",
          "--output-format",
          "stream-json",
        ],
        { cwd: open.cwd, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
      );
      native = child;
      const exit = new Promise((resolve) => {
        child.once("error", () => resolve(1));
        child.once("close", resolve);
      });
      child.stdin.on("error", () => {});
      child.stderr.on("data", (chunk) => {
        if (/denied|requires approval|permission required|not allowed|permission.*ask/i.test(String(chunk)))
          denied = true;
      });
      child.stdin.end(JSON.stringify({ event: "user", message: { content } }) + "\n");
      for await (const line of lines(child.stdout)) {
        if (cancelled || !line.trim()) continue;
        const j = JSON.parse(line);
        if (j.event === "init") {
          if (j.conversation_id !== sessionId) throw Error("Unexpected session");
          initialized = true;
        }
        if (j.event === "step_update" && j.step_update?.step_type === "tool") {
          const step = j.step_update;
          if (!initialized || (step.conversation_id && step.conversation_id !== sessionId))
            throw Error("Unexpected session");
          // The built-in provider filters UUID-prefixed IDs as relayed child tools.
          const key = "call_orchestrator_" + q.id + "_" + step.step_index;
          if (!tools.has(key)) {
            tools.add(key);
            update({
              sessionUpdate: "tool_call",
              toolCallId: key,
              title: step.tool_name || "Tool",
              kind: "other",
              status: "in_progress",
            });
          }
          if (["DONE", "FAILED", "ERROR"].includes(step.state))
            finishTool(key, step.state === "DONE" ? "completed" : "failed");
        }
        if (j.event === "result") {
          if (
            !initialized ||
            j.result?.conversation_id !== sessionId ||
            j.result?.status !== "SUCCESS" ||
            typeof j.result.response !== "string"
          )
            throw Error("Invalid CLI result");
          response = j.result.response;
        }
      }
      const code = await exit;
      if (cancelled) return reply(q.id, { stopReason: "cancelled" });
      if (code !== 0 || response === undefined) throw Error("No completed result");
      if (denied)
        response += "\n\nSome CLI tools required approval. Use Built-in ACP for interactive permissions.";
      for (const key of tools) finishTool(key, "failed");
      update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: response } });
      reply(q.id, { stopReason: "end_turn" });
    } catch {
      signal(native, "SIGKILL");
      reject(
        q.id,
        "The native CLI turn failed. Check agy login, mode and version. No automatic retry was made.",
      );
    } finally {
      for (const key of tools) finishTool(key, "failed");
      native = null;
      active = false;
    }
  }

  startAcp();
  (async () => {
    for await (const line of lines(process.stdin)) {
      if (stopping) break;
      const q = JSON.parse(line);
      const { method: m, params: p, id } = q;
      if (m === "initialize") init = p;
      if (session.id && (m === "session/new" || m === "session/load")) {
        reject(id, "Use one ACP process per interactive session.");
        continue;
      }
      if (p?.sessionId && session.id && p.sessionId !== session.id && m !== "session/load") {
        reject(id, "Session mismatch");
        continue;
      }
      if (m === "session/cancel" && active && !acp) {
        cancel();
        continue;
      }
      if (m === "session/close" && !acp) {
        cancel();
        reply(id, {});
        continue;
      }
      if (active && (!acp || (m === "session/set_config_option" && Object.hasOwn(prefs, p.configId)))) {
        reject(id, "Wait for the active turn to finish or cancel it.");
        continue;
      }
      if (m === "session/set_config_option" && Object.hasOwn(prefs, p.configId)) {
        const extra = settings();
        if (!extra.find((o) => o.id === p.configId)?.options.some((o) => o.value === p.value)) {
          reject(id, "Unavailable option for this account");
          continue;
        }
        prefs[p.configId] = p.value;
        reply(id, { configOptions: [...session.options, ...settings()] });
        continue;
      }
      if (
        m === "session/prompt" &&
        prefs.agy_transport === "cli" &&
        /^gemini-pro-orchestrator(?:-|$)/.test(session.model)
      ) {
        if (active || pending.size || !session.id || p.sessionId !== session.id) {
          reject(id, "Wait for the session and settings to finish loading.");
          continue;
        }
        void customTurn(q).catch(() => shutdown(1));
        continue;
      }
      if (!acp && m === "session/cancel") continue;
      if (!acp) await restoreAcp();
      if (m === "session/prompt") active = true;
      if (m && id != null) pending.set(id, { method: m, params: p });
      write(acp.stdin, q);
    }
    shutdown(0);
  })().catch(() => shutdown(1));
}
