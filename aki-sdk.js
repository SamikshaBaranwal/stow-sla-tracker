// ../../../.sdk/0.22.0/sdk/src/version.ts
var AKI_APP_SDK_VERSION = "0.22.0";
var AKI_APP_SDK_STAMP = "AKI_APP_SDK/0.22.0";

// ../../../.sdk/0.22.0/sdk/src/contract.ts
var APP_FEATURES = ["appearance"];
var TRANSFER_STATE_FEATURE = "transferState";
var APP_SIGNALS = [
  "thread.turnComplete",
  "thread.approvalPending",
  "thread.inputPending",
  "thread.waitingResolved",
  "scheduled.fired",
  "scheduled.changed",
  "aki.updateReady"
];
var RETIRED_SIGNALS = [
  ["task.fired", "scheduled.fired"]
];

// ../../../.sdk/0.22.0/sdk/src/host.ts
var HELLO_TIMEOUT_MS = 1000;
var legacy = { contract: null, features: [], signals: [] };
var info = null;
var waiting = [];
var timer = null;
var announce = null;
function setAnnouncer(fn) {
  announce = fn;
}
function recordHello(params) {
  const p = params ?? {};
  const strings = (raw) => Array.isArray(raw) ? raw.filter((v) => typeof v === "string") : [];
  info = {
    contract: typeof p.contract === "string" ? p.contract : null,
    features: strings(p.features),
    signals: strings(p.signals)
  };
  settle(info);
}
function resetHost() {
  info = null;
  waiting = [];
  if (timer)
    clearTimeout(timer);
  timer = null;
}
function settle(value) {
  if (timer)
    clearTimeout(timer);
  timer = null;
  const woken = waiting;
  waiting = [];
  for (const w of woken)
    w(value);
}
function hostInfo() {
  return info;
}
function hostReady() {
  if (info)
    return Promise.resolve(info);
  announce?.();
  return new Promise((resolve) => {
    waiting.push(resolve);
    timer ??= setTimeout(() => settle(legacy), HELLO_TIMEOUT_MS);
  });
}
function hostSupports(feature) {
  return info?.features.includes(feature) ?? false;
}
function hostGrantsSignal(signal) {
  return info?.signals.includes(signal) ?? false;
}
var host = {
  contract: () => info?.contract ?? null,
  features: () => [...info?.features ?? []],
  signals: () => [...info?.signals ?? []],
  grantsSignal: hostGrantsSignal,
  supports: hostSupports,
  info: hostInfo,
  ready: hostReady,
  mine: () => [...APP_FEATURES]
};

// ../../../.sdk/0.22.0/sdk/src/jsonSafe.ts
function assertJsonSafe(value, path = "$") {
  walk(value, path, new Set);
}
function walk(value, path, ancestors) {
  if (value === null)
    return;
  switch (typeof value) {
    case "string":
    case "boolean":
      return;
    case "number":
      if (!Number.isFinite(value)) {
        throw new Error(`capture() returned ${value} at ${path}, which JSON silently turns into null`);
      }
      return;
    case "undefined":
      throw new Error(`capture() returned undefined at ${path}, which JSON silently drops or nulls`);
    case "function":
      throw new Error(`capture() returned a function at ${path}, which JSON cannot carry`);
    case "symbol":
      throw new Error(`capture() returned a symbol at ${path}, which JSON cannot carry`);
    case "bigint":
      throw new Error(`capture() returned a bigint at ${path}, which JSON.stringify refuses to serialize`);
    default:
      break;
  }
  if (ancestors.has(value)) {
    throw new Error(`capture() returned a circular reference at ${path}`);
  }
  if (Array.isArray(value)) {
    walkArray(value, path, ancestors);
    return;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    const kind = value.constructor?.name ?? "object";
    throw new Error(`capture() returned a ${kind} at ${path}, which is not a plain JSON value`);
  }
  ancestors.add(value);
  for (const [key, v] of Object.entries(value)) {
    walk(v, `${path}.${key}`, ancestors);
  }
  ancestors.delete(value);
}
function walkArray(value, path, ancestors) {
  ancestors.add(value);
  for (let i = 0;i < value.length; i++) {
    if (!Object.prototype.hasOwnProperty.call(value, i)) {
      throw new Error(`capture() returned a sparse array hole at ${path}[${i}], which JSON silently turns into null`);
    }
    walk(value[i], `${path}[${i}]`, ancestors);
  }
  ancestors.delete(value);
}

// ../../../.sdk/0.22.0/sdk/src/transfer.ts
var handlers = null;
function registerTransferHandlers(next) {
  handlers = next;
  return () => {
    if (handlers !== next)
      return false;
    handlers = null;
    return true;
  };
}
function transferHandlersRegistered() {
  return handlers !== null;
}
async function runTransferOperation(operation, state) {
  if (!handlers) {
    return { error: { code: -32601, message: "no transfer handlers registered" } };
  }
  try {
    if (operation === "capture") {
      const snapshot = await handlers.capture();
      if (snapshot !== undefined)
        assertJsonSafe(snapshot);
      return { result: snapshot ?? null };
    }
    if (operation === "restore") {
      await handlers.restore(state);
      return { result: null };
    }
    return { error: { code: -32602, message: `Unknown transfer operation: ${String(operation)}` } };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { error: { code: -32603, message } };
  }
}

// ../../../.sdk/0.22.0/sdk/src/bridge.ts
var pending = new Map;
var nextId = 0;

class AkiInvokeError extends Error {
  code;
  target;
  command;
  constructor(message, code, target, command) {
    super(message);
    this.name = "AkiInvokeError";
    this.code = code;
    this.target = target;
    this.command = command;
  }
  get cancelled() {
    return this.code === THREAD_CANCELLED;
  }
}
var hostEventHandlers = new Set;
var actionHandlers = new Map;
function transfer(handlers) {
  const unregister = registerTransferHandlers(handlers);
  if (readyAnnounced)
    announceReady();
  return () => {
    if (unregister() && readyAnnounced)
      announceReady();
  };
}
var transport = null;
var unbind = null;
function setTransport(next) {
  unbind?.();
  transport = next;
  unbind = next.onMessage(receive);
  resetHost();
  for (const [id, p] of pending) {
    pending.delete(id);
    p.reject(new AkiInvokeError("the Aki SDK was rebound to a new host wire", -32000, p.target, p.command));
  }
}
function send(message) {
  if (!transport)
    throw new Error("the Aki SDK is not bound to a host");
  transport.send(message);
}
function notify(message) {
  try {
    send(message);
  } catch (e) {
    console.error("[aki-sdk]", e instanceof Error ? e.message : String(e));
  }
}
async function runAction(id, action, params) {
  const handler = actionHandlers.get(action);
  if (!handler) {
    notify({ jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown action: ${action}` } });
    return;
  }
  try {
    const result = await handler(params);
    notify({ jsonrpc: "2.0", id, result: result ?? null });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    notify({ jsonrpc: "2.0", id, error: { code: -32603, message } });
  }
}
async function runTransfer(id, operation, state) {
  const reply = await runTransferOperation(operation, state);
  notify({ jsonrpc: "2.0", id, ...reply });
}
function receive(data) {
  const m = data;
  if (m?.method === "aki/event") {
    const ev = m.params?.event;
    if (ev)
      hostEventHandlers.forEach((h) => h(ev, m.params?.payload));
    return;
  }
  if (m?.method === "aki/hello") {
    recordHello(m.params);
    return;
  }
  if (m?.method === "aki/call" && m.id != null) {
    const action = m.params?.action;
    if (action)
      runAction(m.id, action, m.params?.params ?? {});
    return;
  }
  if (m?.method === "aki/transfer" && m.id != null) {
    runTransfer(m.id, m.params?.operation, m.params?.state);
    return;
  }
  if (typeof m?.id !== "number")
    return;
  const p = pending.get(m.id);
  if (!p)
    return;
  pending.delete(m.id);
  const settledId = m.id;
  if (m.error) {
    p.reject(new AkiInvokeError(m.error.message || "InvokeAki failed", m.error.code ?? -32603, p.target, p.command));
  } else
    p.resolve(m.result);
  if (hostSupports(TRANSFER_STATE_FEATURE)) {
    queueMicrotask(() => notify({ jsonrpc: "2.0", method: "aki/settled", params: { id: settledId } }));
  }
}
function onHostEvent(handler) {
  hostEventHandlers.add(handler);
  return () => {
    hostEventHandlers.delete(handler);
  };
}
function onHostEventNamed(name, handler) {
  return onHostEvent((event, payload) => {
    if (event === name)
      handler(payload);
  });
}
var ABORTED = -32800;
var THREAD_CANCELLED = -32010;
function userActivation() {
  const activation = globalThis.navigator?.userActivation;
  return activation ? Boolean(activation.isActive) : undefined;
}
function invoke(target, command, params, signal) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    if (signal?.aborted)
      return reject(new AkiInvokeError("call aborted", ABORTED, target, command));
    const onAbort = () => {
      pending.delete(id);
      reject(new AkiInvokeError("call aborted", ABORTED, target, command));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const done = () => signal?.removeEventListener("abort", onAbort);
    pending.set(id, {
      target,
      command,
      resolve: (v) => {
        done();
        resolve(v);
      },
      reject: (e) => {
        done();
        reject(e);
      }
    });
    try {
      const userInitiated = userActivation();
      const invokeParams = { target, command, params: params || {} };
      if (userInitiated !== undefined)
        invokeParams.userInitiated = userInitiated;
      send({ jsonrpc: "2.0", id, method: "aki/invoke", params: invokeParams });
    } catch (e) {
      pending.delete(id);
      done();
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}
var readyAnnounced = false;
function serve(handlers) {
  actionHandlers.clear();
  for (const [name, handler] of Object.entries(handlers))
    actionHandlers.set(name, handler);
  if (readyAnnounced)
    announceReady();
}
function announceReady() {
  readyAnnounced = true;
  const features = [...APP_FEATURES];
  if (transferHandlersRegistered())
    features.push("transferState");
  notify({
    jsonrpc: "2.0",
    method: "aki/ready",
    params: {
      actions: [...actionHandlers.keys()],
      features,
      sdk: AKI_APP_SDK_VERSION
    }
  });
}
setAnnouncer(() => {
  if (!readyAnnounced)
    announceReady();
});

// ../../../.sdk/0.22.0/sdk/src/agent.ts
var AGENT_ABORTED = ABORTED;
var nextRunId = 0;
async function agent(prompt, opts) {
  const reply = await run(prompt, opts);
  if (!opts?.schema)
    return reply.text;
  if (reply.data === null || reply.data === undefined) {
    throw new Error(`agent: answer did not match the requested schema: ${reply.text.slice(0, 200)}`);
  }
  return reply.data;
}
var models = () => invoke("agent", "models", {});
function run(prompt, opts) {
  const signal = opts?.signal;
  const runId = `run-${++nextRunId}`;
  const call = invoke("agent", "run", {
    prompt,
    runId,
    ...opts?.schema ? { schema: opts.schema } : {},
    ...opts?.profile ? { profile: opts.profile } : {},
    ...opts?.mode ? { mode: opts.mode } : {},
    ...opts?.timeoutSeconds !== undefined ? { timeoutSeconds: opts.timeoutSeconds } : {},
    ...opts?.model ? { model: opts.model } : {},
    ...opts?.reasoning ? { reasoning: true } : {}
  }, signal);
  if (signal && !signal.aborted) {
    const onAbort = () => {
      if (hostSupports("agentCancel"))
        invoke("agent", "cancel", { runId }).catch(() => {});
    };
    signal.addEventListener("abort", onAbort, { once: true });
    call.finally(() => signal.removeEventListener("abort", onAbort)).catch(() => {});
  }
  return call;
}
var setContext = (text) => invoke("agent", "setContext", { text }).then((r) => r.ok);
var schedule = (prompt, chips) => invoke("agent", "schedule", { prompt, chips }).then((r) => r.ok);

// ../../../.sdk/0.22.0/sdk/src/ext.ts
var ext = (selector, params) => invoke("ext", selector, params);

// ../../../.sdk/0.22.0/sdk/src/feedThread.ts
var feedThread = (input) => invoke("thread", "feed", { ...input });

// ../../../.sdk/0.22.0/sdk/src/opening.ts
function openingParams() {
  return new URLSearchParams(typeof location === "undefined" ? "" : location.search);
}

// ../../../.sdk/0.22.0/sdk/src/i18n.ts
var messages = {};
var locale = "en";
var fallbackLocale = "en";
function select(requested) {
  const wanted = requested || fallbackLocale;
  locale = messages[wanted] ? wanted : fallbackLocale;
}
var subscribed = false;
function initI18n(catalogs, fallback = "en") {
  messages = catalogs;
  fallbackLocale = fallback;
  select(openingParams().get("locale"));
  if (subscribed)
    return;
  subscribed = true;
  onHostEventNamed("locale", (next) => select(next?.locale));
}
function getLocale() {
  return locale;
}
function t(key, fallback) {
  return messages[locale]?.[key] ?? messages.en?.[key] ?? fallback ?? key;
}

// ../../../.sdk/0.22.0/sdk/src/http.ts
var http = {
  fetch: (endpoint, path, opts = {}) => invoke("http", "fetch", {
    endpoint,
    path,
    method: opts.method,
    query: opts.query,
    body: opts.body,
    awsTarget: opts.awsTarget,
    account: opts.account,
    region: opts.region,
    role: opts.role
  })
};

// ../../../.sdk/0.22.0/sdk/src/mcp.ts
var mcp = {
  callTool: (server, tool, args = {}) => invoke("mcp", "callTool", { server, tool, args }),
  listServers: () => invoke("mcp", "listServers", {}),
  readResource: (server, uri) => invoke("mcp", "readResource", { server, uri }),
  listUiTools: () => invoke("mcp", "listUiTools", {})
};

// ../../../.sdk/0.22.0/sdk/src/platform.ts
var platform = {
  openUrl: (url, opts) => invoke("platform", "openUrl", { url, target: opts?.target ?? "external" }),
  openSettings: (tab) => invoke("platform", "openSettings", { tab }),
  whoami: () => invoke("platform", "whoami", {}).then((r) => r.alias)
};

// ../../../.sdk/0.22.0/sdk/src/signals.ts
var REQUIRED_DATA = {
  "thread.turnComplete": [],
  "thread.approvalPending": [],
  "thread.inputPending": [],
  "thread.waitingResolved": ["kind", "outcome"],
  "scheduled.fired": ["taskId", "taskName"],
  "scheduled.changed": ["taskId", "change"],
  "task.fired": ["taskId", "taskName"],
  "aki.updateReady": []
};
function asSignal(payload) {
  if (!payload || typeof payload !== "object")
    return null;
  const p = payload;
  if (typeof p.name !== "string" || typeof p.at !== "string")
    return null;
  const data = p.data && typeof p.data === "object" ? p.data : {};
  const required = REQUIRED_DATA[p.name];
  const missing = required?.filter((k) => typeof data[k] !== "string" || !data[k]);
  if (missing?.length) {
    complain(`[aki-sdk] dropped signal '${p.name}': missing ${missing.join(", ")}`, `malformed:${p.name}`);
    return null;
  }
  return { name: p.name, at: p.at, data };
}
function onSignal(names, cb) {
  const wanted = new Set(typeof names === "string" ? [names] : names);
  reportUngranted(wanted);
  return onHostEventNamed("signal", (payload) => {
    const signal = asSignal(payload);
    if (signal && wanted.has(signal.name))
      cb(signal);
  });
}
var scolded = new Set;
function complain(message, key) {
  if (scolded.has(key))
    return;
  scolded.add(key);
  console.error(message);
}
function reportUngranted(wanted) {
  hostReady().then((info) => {
    if (!info.contract)
      return;
    for (const name of wanted) {
      if (info.signals.includes(name))
        continue;
      complain(`[aki-sdk] subscribed to signal '${name}', which this app was not granted, so it will never fire. Add it to the manifest's "signals" list (and keep the "signals" capability), or check aki.host.signals() before subscribing.`, `ungranted:${name}`);
    }
  });
}
var signals = { on: onSignal };

// ../../../.sdk/0.22.0/sdk/src/storage.ts
var local = {
  get: (key) => invoke("storage.local", "getJson", { key }).then((r) => r.value),
  set: (key, value) => invoke("storage.local", "setJson", { key, value }),
  remove: (key) => invoke("storage.local", "remove", { key }),
  keys: () => invoke("storage.local", "keys").then((r) => r.keys)
};
var remote = {
  get: (key) => invoke("storage.remote", "get", { key }).then((r) => r.found ? r.value : undefined)
};
var storage = { local, remote };

// ../../../.sdk/0.22.0/sdk/src/thread.ts
var thread = () => invoke("thread", "get", {}).then((r) => r.thread);
var threadTargets = () => invoke("thread", "listTargets", {}).then((r) => r.targets);

// ../../../.sdk/0.22.0/sdk/src/window.ts
var window2 = {
  beginDrag: (opts) => invoke("window", "beginDrag", opts?.grip ? { grip: opts.grip } : {}),
  close: () => invoke("window", "close", {}),
  hide: () => invoke("window", "hide", {}),
  setAlwaysOnTop: (value) => invoke("window", "setAlwaysOnTop", { value }),
  settings: () => invoke("window", "settings", {}),
  setHitRegion: (region) => invoke("window", "setHitRegion", { region }),
  placement: () => invoke("window", "placement", {}),
  onPointer: (cb) => onHostEventNamed("pointer", (payload) => {
    if (typeof payload?.over === "boolean")
      cb(payload.over);
  })
};

// ../../../.sdk/0.22.0/sdk/src/activity.ts
function moodOf(overview) {
  const threads = overview.threads ?? [];
  if (overview.waiting.length > 0)
    return "needsYou";
  if (threads.some((t) => t.attention === "actionRequired"))
    return "stuck";
  if (overview.running.length > 0)
    return "busy";
  if (overview.done.some((d) => d.outcome === "ok"))
    return "justFinished";
  if (overview.paused.length > 0)
    return "paused";
  return "idle";
}
var activity = {
  overview: () => invoke("activity", "overview", {}),
  scheduled: () => invoke("activity", "scheduled", {}),
  focus: (threadId) => invoke("activity", "focus", threadId === undefined ? {} : { threadId })
};

// ../../../.sdk/0.22.0/sdk/src/typography.ts
var opening = openingParams();
var stack = opening.get("font") ?? "";
var lang = opening.get("lang") ?? "";
function getFontStack() {
  return stack;
}
function getFontLanguage() {
  return lang;
}
function reflect() {
  const root = document.documentElement;
  const primary = lang.toLowerCase().split(/[-_]/)[0];
  if (primary)
    root.lang = primary;
  if (stack)
    root.style.setProperty("--font-sans", stack);
}
var subscribed2 = false;
function applyTypography() {
  reflect();
  if (subscribed2)
    return;
  subscribed2 = true;
  onHostEventNamed("typography", (next) => {
    if (typeof next?.fontSans !== "string" || !next.fontSans)
      return;
    if (typeof next.lang !== "string" || !next.lang)
      return;
    stack = next.fontSans;
    lang = next.lang;
    reflect();
  });
}

// ../../../.sdk/0.22.0/sdk/src/theme.ts
var VALID_COLORS = new Set(["green", "blue", "violet", "rose", "orange", "teal"]);
var asMode = (value) => value === "light" ? "light" : "dark";
var asColor = (value) => value && VALID_COLORS.has(value) ? value : "green";
var opening2 = openingParams();
var mode = asMode(opening2.get("theme"));
var color = asColor(opening2.get("color"));
function getTheme() {
  return mode;
}
function getColor() {
  return color;
}
function reflect2() {
  document.documentElement.dataset.theme = mode;
  document.documentElement.dataset.color = color;
}
var subscribed3 = false;
function applyTheme() {
  applyTypography();
  reflect2();
  if (subscribed3)
    return;
  subscribed3 = true;
  onHostEventNamed("theme", (next) => {
    mode = asMode(next?.theme);
    color = asColor(next?.color);
    reflect2();
  });
}

// ../../../.sdk/0.22.0/sdk/src/transport.ts
function parentTransport() {
  if (typeof window === "undefined") {
    return {
      send() {
        throw new Error("aki: no host wire outside a browser");
      },
      onMessage: () => () => {}
    };
  }
  return {
    send(message) {
      window.parent.postMessage(message, "*");
    },
    onMessage(handler) {
      const listener = (event) => {
        if (event.source !== window.parent)
          return;
        handler(event.data);
      };
      window.addEventListener("message", listener);
      return () => window.removeEventListener("message", listener);
    }
  };
}
// ../../../.sdk/0.22.0/sdk/src/index.ts
setTransport(parentTransport());
globalThis.__akiAppSdk = AKI_APP_SDK_STAMP;
var aki = {
  sdk: AKI_APP_SDK_VERSION,
  host,
  invoke,
  transfer,
  ext,
  storage,
  agent,
  models,
  schedule,
  feedThread,
  setContext,
  http,
  mcp,
  platform,
  thread,
  threadTargets,
  signals,
  window: window2,
  activity: { ...activity, moodOf },
  ready: announceReady,
  serve,
  theme: { apply: applyTheme, get: getTheme, color: getColor },
  typography: { apply: applyTypography, stack: getFontStack, lang: getFontLanguage },
  i18n: { init: initI18n, t, locale: getLocale },
  onRefresh: (cb) => onHostEventNamed("refresh", () => cb()),
  onHostEvent
};
var src_default = aki;
export {
  AGENT_ABORTED,
  AKI_APP_SDK_VERSION,
  APP_FEATURES,
  APP_SIGNALS,
  AkiInvokeError,
  RETIRED_SIGNALS,
  THREAD_CANCELLED,
  TRANSFER_STATE_FEATURE,
  aki,
  announceReady,
  applyTheme,
  applyTypography,
  src_default as default,
  ext,
  getColor,
  getFontLanguage,
  getFontStack,
  getLocale,
  getTheme,
  host,
  initI18n,
  invoke,
  moodOf,
  onHostEvent,
  platform,
  serve,
  t,
  transfer
};
