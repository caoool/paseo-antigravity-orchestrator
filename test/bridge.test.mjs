import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { bridge } from "../server/bridge.js";

const binary = fileURLToPath(new URL("./fixtures/agy", import.meta.url));

async function session(t, env = {}) {
  const child = spawn(
    process.execPath,
    [
      "--input-type=commonjs",
      "-e",
      "(" + bridge.toString() + ")()",
      "--",
      env.PRESET ?? "null",
      binary,
      "acp",
    ],
    { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "inherit"] },
  );
  const closed = once(child, "close");
  t.after(async () => {
    child.stdin.end();
    await closed;
  });
  const queue = new Map(),
    updates = [];
  createInterface({ input: child.stdout }).on("line", (line) => {
    const m = JSON.parse(line);
    if (m.method) updates.push(m.params.update);
    else {
      queue.get(m.id)(m);
      queue.delete(m.id);
    }
  });
  let id = 0;
  function rpc(method, params) {
    return new Promise((resolve) => {
      const key = ++id;
      queue.set(key, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: key, method, params }) + "\n");
    });
  }
  await rpc("initialize", { protocolVersion: 1 });
  const {
    result: { sessionId, configOptions },
  } = await rpc("session/new", { cwd: process.cwd(), mcpServers: [] });
  const option = (configId, value) => rpc("session/set_config_option", { sessionId, configId, value });
  const prompt = (text) => rpc("session/prompt", { sessionId, prompt: [{ type: "text", text }] });
  const cancel = () =>
    child.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId } }) + "\n",
    );
  const custom = async () => {
    const r = await option("agy_transport", "cli");
    assert.ok(r.result);
  };
  return { option, prompt, sessionId, updates, configOptions, rpc, cancel, custom };
}

const check = (name, fn) => test(name, { timeout: 10000, skip: process.platform === "win32" }, fn);

check("Off by default. Catalog labels and roles are account-specific", async (t) => {
  const s = await session(t);
  assert.equal((await s.prompt("hello")).result.path, "stock");
  const get = (id) => s.configOptions.find((o) => o.id === id);
  assert.equal(get("agy_transport").currentValue, "acp");
  assert.equal(get("agy_planner").options.length, 3);
  assert.equal(get("agy_executor").options.length, 2);
  assert.ok((await s.option("agy_executor", "claude-opus-5-5-high")).error);
  assert.ok((await s.option("agy_planner", "gemini-helium-low")).error);
});

check("Custom pair passes display names, current mode and stdin without modifying argv", async (t) => {
  const s = await session(t);
  await s.custom();
  await s.option("mode", "auto");
  await s.option("agy_planner", "gemini-4-carbon-high");
  await s.option("agy_executor", "gemini-4-neon-xhigh");
  const text = 'line one\nquoted "data" and $(echo 123)';
  assert.equal((await s.prompt(text)).result.stopReason, "end_turn");
  const result = JSON.parse(s.updates.at(-1).content.text);
  assert.deepEqual(result, {
    config: { orchestrator: { planner: "Gemini Carbon (High)", executor: "Gemini Neon (XHigh)" } },
    mode: "auto",
    cliModel: "Orchestrator (Carbon)",
    inArgv: false,
    text,
  });
  assert.deepEqual(
    s.updates.map((u) => u.sessionUpdate),
    ["tool_call", "tool_call_update", "agent_message_chunk"],
  );
  assert.equal(s.updates[1].status, "completed");
  assert.match(s.updates[0].toolCallId, /^call_/);
  await s.option("agy_transport", "acp");
  assert.equal((await s.prompt("back")).result.path, "stock");
  assert.equal(s.updates.length, 3);
});

check("Other models remain on ACP and missing catalogs leave normal sessions usable", async (t) => {
  const s = await session(t);
  await s.custom();
  await s.option("model", "normal");
  assert.equal((await s.prompt("normal")).result.path, "stock");
  const empty = await session(t, { EMPTY: "1" });
  assert.equal(empty.configOptions.length, 2);
  assert.equal((await empty.prompt("stock")).result.path, "stock");
});

check("Reject unsupported inputs and mismatched sessions without retries or private stderr", async (t) => {
  const s = await session(t);
  await s.custom();
  assert.ok((await s.prompt("/command")).error);
  assert.ok((await s.rpc("session/prompt", { sessionId: s.sessionId, prompt: [{ type: "image" }] })).error);
  assert.ok((await s.rpc("session/prompt", { sessionId: "wrong", prompt: [] })).error);
  assert.ok((await s.prompt("wrong")).error);
  const fault = await s.prompt("fail");
  assert.ok(fault.error);
  assert.doesNotMatch(JSON.stringify(fault), /private diagnostic/);
  assert.equal(s.updates.length, 0);
});

check("A saved default uses the current catalog, and can be disabled per chat", async (t) => {
  const s = await session(t, {
    PRESET: JSON.stringify({ planner: "gemini-4-carbon-high", executor: "gemini-helium-low" }),
  });
  assert.equal(s.configOptions.find((o) => o.id === "agy_transport").currentValue, "cli");
  await s.prompt("custom");
  const data = JSON.parse(s.updates.at(-1).content.text);
  assert.equal(data.config.orchestrator.executor, "Gemini Helium (Low)");
  assert.equal(data.mode, "default");
  await s.option("agy_transport", "acp");
  assert.equal((await s.prompt("normal")).result.path, "stock");
  const missing = await session(t, {
    PRESET: JSON.stringify({ planner: "unavailable", executor: "gemini-helium-low" }),
  });
  assert.equal((await missing.prompt("other account")).result.path, "stock");
});

check("Two parallel sessions do not share model choices", async (t) => {
  const [a, b] = await Promise.all([session(t), session(t)]);
  await a.custom();
  await a.option("agy_executor", "gemini-helium-low");
  const [native, stock] = await Promise.all([a.prompt("custom"), b.prompt("hello")]);
  assert.equal(stock.result.path, "stock");
  assert.equal(native.result.stopReason, "end_turn");
  assert.equal(JSON.parse(a.updates.at(-1).content.text).config.orchestrator.executor, "Gemini Helium (Low)");
  assert.deepEqual(b.updates, []);
});

check("Cancel terminates the active turn and allows another turn", async (t) => {
  const s = await session(t);
  await s.custom();
  await s.option("mode", "plan");
  const turn = s.prompt("cancel");
  await new Promise((r) => setTimeout(r, 200));
  assert.ok((await s.prompt("parallel")).error);
  s.cancel();
  assert.equal((await turn).result.stopReason, "cancelled");
  assert.equal((await s.prompt("after")).result.stopReason, "end_turn");
  assert.equal(JSON.parse(s.updates.at(-1).content.text).mode, "plan");
});
