const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const provider = require("../src/ai/provider.js");

const config = { base: "https://model.example/v1/", model: "demo", key: "test-only", revision: "v1" };
const request = { action: "translate", lines: ["Home at last", "Under the stars"], target: "pt-BR" };

test("scopes provider access to the configured HTTPS host and never follows credential redirects", async () => {
  assert.deepEqual(provider.endpoint(config.base), {
    base: "https://model.example/v1", host: "model.example", loopback: false, permission: "https://model.example/*",
  });
  for (const url of ["http://model.example", "https://user:password@model.example", "https://model.example/?key=secret", "https://model.example/#token"]) {
    assert.throws(() => provider.endpoint(url), /aiInvalidEndpoint/);
  }
  const result = await provider.query(config, request, undefined, async (url, options) => {
    assert.equal(url, "https://model.example/v1/chat/completions");
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    assert.equal(options.referrerPolicy, "no-referrer");
    assert.equal(options.headers.Authorization, "Bearer test-only");
    const body = JSON.parse(options.body);
    assert.equal(body.model, "demo");
    assert.deepEqual(JSON.parse(body.messages[1].content), {
      targetLanguage: "pt-BR", lines: [{ id: 0, text: "Home at last" }, { id: 1, text: "Under the stars" }],
    });
    return Response.json({ choices: [{ message: { content: '{"lines":[{"id":1,"text":"B"},{"id":0,"text":"A"}]}' } }] });
  });
  assert.deepEqual(result, ["A", "B"]);
});

test("rejects incomplete, duplicated and malformed line translations", () => {
  for (const content of [
    "wrong", "{}", '{"lines":[{"id":0,"text":"A"}]}',
    '{"lines":[{"id":0,"text":"A"},{"id":0,"text":"B"}]}',
    '{"lines":[{"id":1,"text":"A"},{"id":2,"text":"B"}]}',
    '{"lines":[{"id":0,"text":" "},{"id":1,"text":"B"}]}',
  ]) assert.throws(() => provider.parseAnswer(content, request), /aiBadReply/);
});

test("accepts local HTTP proxies and sends discovery only to the selected base", async () => {
  for (const host of ["localhost", "127.0.0.1"]) {
    const base = "http://" + host + ":10100/v1";
    assert.equal(provider.endpoint(base).permission, "http://" + host + "/*");
    const models = await provider.listModels({ ...config, base }, undefined, (url, options) => {
      assert.equal(url, base + "/models");
      assert.equal(options.redirect, "error");
      assert.equal(options.body, undefined);
      assert.equal(options.headers.Authorization, "Bearer test-only");
      return Response.json({ data: [{ id: "b" }, {}, { id: "a" }, { id: "a" }] });
    });
    assert.deepEqual(models, ["a", "b"]);
  }
  for (const base of ["http://localhost.example/v1", "http://local.example/v1", "http://192.168.1.1", "http://localhost@outside.example"]) {
    assert.throws(() => provider.endpoint(base), /aiInvalidEndpoint/);
  }
  await assert.rejects(provider.listModels(config, undefined, () => Response.json({ data: [] })), /aiModelsUnavailable/);
});

test("model checks use a fixed prompt and only disable reasoning when requested", async () => {
  for (const fastMode of [false, true]) {
    await provider.testModel({ ...config, fastMode }, undefined, (url, options) => {
      assert.equal(url, "https://model.example/v1/chat/completions");
      const body = JSON.parse(options.body);
      assert.equal(body.model, config.model);
      assert.equal(body.reasoning_effort, fastMode ? "none" : undefined);
      assert.deepEqual(body.messages, [{ role: "user", content: "Reply with OK." }]);
      return Response.json({ choices: [{ message: { content: "OK" } }] });
    });
  }
});

test("keyless loopback discovery, model checks and translations omit the authorization header", async () => {
  const local = { base: "http://localhost:12121/v1", model: "demo", key: "" };
  const fetch = async (url, options) => {
    assert.equal(new Headers(options.headers).has("Authorization"), false);
    if (url.endsWith("/models")) return Response.json({ data: [{ id: "demo" }] });
    assert.equal(url, local.base + "/chat/completions");
    return Response.json({ choices: [{ message: { content: '{"lines":[{"id":0,"text":"A"},{"id":1,"text":"B"}]}' } }] });
  };
  assert.deepEqual(await provider.listModels(local, undefined, fetch), ["demo"]);
  await provider.testModel(local, undefined, fetch);
  assert.deepEqual(await provider.query(local, request, undefined, fetch), ["A", "B"]);
  await assert.rejects(provider.listModels({ ...config, key: "" }, undefined, () => assert.fail("unexpected network request")), /aiSetupNeeded/);
});

test("bounds lyric context and identifies the selected line in an explanation", () => {
  const explain = { ...request, action: "explain", index: 1 };
  assert.equal(JSON.parse(provider.buildMessages(explain)[1].content).selectedId, 1);
  assert.equal(provider.parseAnswer('{"explanation":" A metaphor. "}', explain), "A metaphor.");
  assert.throws(() => provider.parseAnswer('{"explanation":""}', explain), /aiBadReply/);
  for (const input of [
    { ...explain, index: -1 }, { ...explain, index: 2 }, { ...explain, lines: Array(6).fill("line") },
    { ...request, lines: Array(351).fill("line") }, { ...request, lines: ["a".repeat(2001)] },
    { ...request, lines: Array(20).fill("a".repeat(1500)) }, { ...request, target: "en extra" },
  ]) assert.throws(() => provider.buildMessages(input), /aiInputError/);
});

test("reports authentication, quota and invalid provider responses without echoing remote content", async () => {
  const blocked = () => Response.json({ error: { code: "origin_rejected", message: "untrusted server text" } }, { status: 403 });
  for (const run of [() => provider.listModels(config, undefined, blocked), () => provider.testModel(config, undefined, blocked),
    () => provider.query(config, request, undefined, blocked)]) {
    await assert.rejects(run(), { message: "aiOriginDenied" });
  }
  for (const [status, error] of [[401, /aiAuthError/], [403, /aiAuthError/], [429, /aiLimitError/], [502, /aiRequestError/], [200, /aiBadReply/]]) {
    await assert.rejects(provider.query(config, request, undefined, () => new Response("provider details", { status })), error);
  }
});

function background({ metadata, credential, dataCollection, granted = true, query, listModels, setAccessLevel, worker } = {}) {
  const calls = [], notices = [], areas = {}, origins = new Set(granted ? ["https://model.example/*"] : []);
  let listener, changed, installed, nextRevision = 0;
  function area(name, data) {
    areas[name] = data;
    async function write(key, value) {
      const oldValue = data[key];
      if (value === undefined) delete data[key]; else data[key] = value;
      if (oldValue !== value) changed?.({ [key]: { oldValue, newValue: value } }, name);
    }
    return {
      async get(key) { return { [key]: data[key] }; },
      async set(values) { for (const [key, value] of Object.entries(values)) await write(key, value); },
      async remove(key) { await write(key, undefined); },
    };
  }
  const root = "moz-extension://unit/";
  const event = { addListener() {} };
  const api = {
    runtime: { id: "extension", getURL: path => root + path,
      onInstalled: { addListener(fn) { installed = fn; } }, onMessage: { addListener(fn) { listener = fn; } } },
    storage: { sync: area("sync", {}), local: area("local", { aiProvider: metadata }), session: area("session", { aiCredential: credential }),
      onChanged: { addListener(fn) { changed = fn; } } },
    tabs: { onRemoved: event, async query() { return [{ id: 1 }, { id: 2, url: "https://open.spotify.com/lyrics" }]; },
      async sendMessage(id, msg) { notices.push([id, msg]); } },
    permissions: {
      async getAll() { return dataCollection ? { data_collection: dataCollection } : {}; },
      async contains({ origins: names }) { return names.every(name => origins.has(name)); },
      async remove({ origins: names }) { names.forEach(name => origins.delete(name)); return true; },
    },
  };
  if (setAccessLevel) {
    for (const name of ["local", "session"]) {
      api.storage[name].setAccessLevel = options => setAccessLevel(name, options.accessLevel);
    }
  }
  vm.runInNewContext(fs.readFileSync("src/ai/session-background.js", "utf8"), {
    ...(worker && { self: worker, importScripts() {} }),
    browser: api, crypto: { randomUUID: () => "revision-" + ++nextRevision }, AbortController, setTimeout, clearTimeout,
    LyricsAIProvider: { ...provider, ...(listModels && { listModels }), async query(cfg, msg, signal) {
      calls.push({ base: cfg.base, key: cfg.key });
      return query ? query(signal) : ["A", "B"];
    } },
  });
  const spotify = { id: api.runtime.id, frameId: 0, tab: { id: 1 }, url: "https://open.spotify.com/lyrics" };
  const settings = { id: api.runtime.id, url: root + "aiSettings.html" };
  const send = (msg, sender = spotify) => new Promise(resolve => {
    if (listener(msg, sender, resolve) !== true) resolve(undefined);
  });
  return { api, send, spotify, settings, installed, areas, calls, notices, origins };
}

const oldConfig = { ...config, base: "https://model.example/v1" };
const { key: fakeKey, ...metadata } = oldConfig;
const credential = { base: metadata.base, revision: metadata.revision, key: fakeKey };

test("a keyless local connection needs a live session and host access, without Firefox authentication data consent", async () => {
  const base = "http://127.0.0.1:12121/v1", origin = "http://127.0.0.1/*";
  const bg = background({ granted: false, dataCollection: [], listModels: async cfg => {
    assert.equal(cfg.key, "");
    return ["demo"];
  } });
  const settings = { base, model: "demo", key: "", revision: null };
  const send = (type, changes = {}) => bg.send({ ...settings, type, ...changes }, bg.settings);
  assert.equal((await send("ai-settings:models")).error, "aiPermission");
  bg.origins.add(origin);
  assert.deepEqual((await send("ai-settings:models")).value, ["demo"]);
  assert.equal(bg.origins.has(origin), false);
  bg.origins.add(origin);
  assert.equal((await send("ai-settings:save", { key: fakeKey })).error, "aiPermission");
  const saved = (await send("ai-settings:save")).value;
  assert.equal(saved.hasKey, false);
  assert.equal(saved.connected, true);
  settings.revision = saved.revision;
  assert.equal((await send("ai-settings:models")).ok, true);
  assert.equal(bg.origins.has(origin), true);
  const info = (await bg.send({ type: "ai:info" })).value;
  assert.deepEqual({ ...info }, { host: "127.0.0.1:12121", revision: saved.revision });
  assert.equal((await bg.send({ ...request, type: "ai:request", id: "1", revision: saved.revision })).ok, true);
  assert.equal(bg.calls[0].key, "");
  const restarted = background({ metadata: bg.areas.local.aiProvider });
  restarted.origins.add(origin);
  assert.equal((await restarted.send({ type: "ai:info" })).value, null);
  assert.equal((await send("ai-settings:disconnect")).value.connected, false);
  assert.equal(bg.origins.has(origin), false);
  assert.equal(bg.areas.session.aiCredential, undefined);
});

test("discovery releases temporary access and never persists draft credentials", async () => {
  const bg = background({ listModels: async cfg => {
    assert.equal(cfg.key, fakeKey);
    return ["demo"];
  } });
  const msg = { type: "ai-settings:models", base: metadata.base, key: fakeKey, revision: null };
  assert.deepEqual((await bg.send(msg, bg.settings)).value, ["demo"]);
  assert.equal(bg.origins.size, 0);
  assert.equal(bg.areas.local.aiProvider, undefined);
  assert.equal(bg.areas.session.aiCredential, undefined);
  assert.equal((await bg.send(msg, bg.settings)).error, "aiPermission");
  const remembered = background({ metadata, listModels: async () => ["demo"] });
  assert.equal((await remembered.send({ ...msg, revision: metadata.revision }, remembered.settings)).ok, true);
  assert.equal(remembered.origins.size, 0);
  const connected = background({ metadata, credential, listModels: async () => ["demo"] });
  assert.equal((await connected.send({ ...msg, key: "", revision: metadata.revision }, connected.settings)).ok, true);
  assert.equal(connected.origins.size, 1);
  assert.equal((await connected.send({ ...msg, key: "", base: "https://other.example/v1", revision: metadata.revision }, connected.settings)).error, "aiSetupNeeded");
});

test("an updated Chrome worker activates without waiting for pages using the old worker to close", async () => {
  let install, pending;
  const activation = Promise.resolve();
  background({ worker: {
    addEventListener(type, handler) { if (type === "install") install = handler; },
    skipWaiting() { return activation; },
  } });
  install({ waitUntil(task) { pending = task; } });
  assert.equal(pending, activation);
  await pending;
});

test("scrubs a previous candidate key on background startup before any page opens, without enabling AI", async () => {
  const bg = background({ metadata: oldConfig });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(Object.keys(bg.areas.local.aiProvider).sort(), ["base", "model", "revision"]);
  assert.equal(bg.areas.local.aiProvider.base, metadata.base);
  assert.equal(bg.areas.local.aiProvider.model, metadata.model);
  assert.equal(bg.areas.session.aiCredential, undefined);
  assert.equal((await bg.send({ type: "ai:info" })).value, null);
  const result = await bg.send({ type: "ai-settings:get" }, bg.settings);
  assert.equal(result.value.hasKey, false);
  assert.ok(!JSON.stringify([result, bg.notices]).includes(fakeKey));
  assert.equal(bg.calls.length, 0);
});

test("cleans the old key and refuses to save when trusted session access cannot be established", async () => {
  const locks = [];
  const bg = background({ metadata: oldConfig, setAccessLevel(area, access) {
    locks.push([area, access]);
    if (area === "session") throw new Error("storage unavailable");
  } });
  const response = await bg.send({ ...oldConfig, type: "ai-settings:save" }, bg.settings);
  assert.equal(response.ok, false);
  assert.deepEqual(locks.slice(0, 2), [["local", "TRUSTED_CONTEXTS"], ["session", "TRUSTED_CONTEXTS"]]);
  assert.equal(bg.areas.local.aiProvider.base, oldConfig.base);
  assert.equal(bg.areas.local.aiProvider.model, oldConfig.model);
  assert.equal(Object.hasOwn(bg.areas.local.aiProvider, "key"), false);
  assert.equal(bg.areas.session.aiCredential, undefined);
  assert.equal(bg.calls.length, 0);
});

test("stores a new key only in the trusted session and keeps the remembered endpoint after disconnect or restart", async () => {
  const bg = background();
  const save = { type: "ai-settings:save", ...oldConfig, revision: null };
  const result = await bg.send(save, bg.settings);
  assert.equal(result.value.hasKey, true);
  const revision = result.value.revision;
  assert.deepEqual(Object.keys(bg.areas.local.aiProvider).sort(), ["base", "model", "revision"]);
  assert.equal(bg.areas.session.aiCredential.key, fakeKey);
  const info = await bg.send({ type: "ai:info" });
  assert.deepEqual({ ...info.value }, { host: "model.example", revision });
  const translate = { ...request, type: "ai:request", id: "1", revision };
  assert.deepEqual((await bg.send(translate)).value, ["A", "B"]);
  assert.equal(bg.calls[0].key, fakeKey);
  const restarted = background({ metadata: bg.areas.local.aiProvider });
  assert.equal((await restarted.send({ type: "ai:info" })).value, null);
  assert.equal((await restarted.send(translate)).error, "aiSetupNeeded");
  const result2 = await bg.send({ type: "ai-settings:disconnect", revision }, bg.settings);
  assert.equal(result2.value.hasKey, false);
  assert.equal(bg.areas.local.aiProvider.model, save.model);
  assert.equal(bg.areas.session.aiCredential, undefined);
  assert.equal(bg.origins.size, 0);
  assert.ok(bg.notices.some(([id, msg]) => id === 2 && msg.type === "ai:changed"));
  assert.ok(!JSON.stringify([result, result2, info, bg.notices, bg.areas.local]).includes(fakeKey));
});

test("only the settings page can change credentials, and Spotify receives public state for a permitted active provider", async () => {
  const bg = background({ metadata, credential });
  const controls = ["ai-settings:get", "ai-settings:save", "ai-settings:disconnect", "ai-settings:models", "ai-settings:test"];
  for (const type of controls) {
    for (const sender of [bg.spotify, { ...bg.settings, id: "other" }, { ...bg.settings, url: bg.settings.url + ".html" }]) {
      assert.equal(await bg.send({ type, ...oldConfig }, sender), undefined);
    }
  }
  for (const sender of [{ ...bg.spotify, id: "other" }, { ...bg.spotify, frameId: 1 }, { ...bg.spotify, url: "https://open.spotify.com.example/" }]) {
    assert.equal(await bg.send({ type: "ai:info" }, sender), undefined);
  }
  for (const options of [{ granted: false }, { dataCollection: [] }, { credential: { ...credential, revision: "stale" } }]) {
    const blocked = background({ metadata, credential, ...options });
    assert.equal((await blocked.send({ type: "ai:info" })).value, null);
    assert.equal((await blocked.send({ type: "ai:request", id: "1", revision: metadata.revision })).error, "aiSetupNeeded");
    assert.equal(blocked.calls.length, 0);
  }
  const job = { ...request, type: "ai:request", id: "1", revision: metadata.revision };
  assert.equal((await bg.send({ ...job, revision: "old" })).error, "aiSetupNeeded");
  const cancelled = bg.send(job);
  await bg.send({ type: "ai:cancel", id: "1" });
  assert.equal((await cancelled).error, "aiTimeout");
  assert.equal(bg.calls.length, 0);
  const switched = await bg.send({ type: "ai-settings:save", model: "next", key: "", base: "https://other.example/v1", revision: metadata.revision }, bg.settings);
  assert.equal(switched.error, "aiSetupNeeded");
});

test("disconnect aborts an active provider request and forwards only a refresh signal to Spotify", async () => {
  let started;
  const pending = new Promise(resolve => { started = resolve; });
  const bg = background({ metadata, credential, query: signal => new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(new Error("cancelled")));
    started();
  }) });
  const job = bg.send({ ...request, type: "ai:request", id: "1", revision: metadata.revision });
  await pending;
  await bg.send({ type: "ai-settings:disconnect", revision: metadata.revision }, bg.settings);
  assert.equal((await job).error, "aiTimeout");
  assert.deepEqual(bg.notices.map(([id, msg]) => [id, { ...msg }]), [[1, { type: "ai:changed" }], [2, { type: "ai:changed" }]]);
  await bg.api.storage.local.set({ googleLyricsConsent: false });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual({ ...bg.notices.at(-1)[1] }, { type: "lyrics:google-consent-changed", allowed: false });
});

test("settings after session loss show the saved URL and model and explicitly require a new key", async () => {
  const bg = background({ metadata });
  const elements = new Map();
  function element(selector) {
    if (!elements.has(selector)) elements.set(selector, {
      value: "", disabled: true, querySelector: element, addEventListener() {},
    });
    return elements.get(selector);
  }
  bg.api.runtime.sendMessage = msg => bg.send(msg, bg.settings);
  vm.runInNewContext(fs.readFileSync("src/settings/ai.js", "utf8"), {
    browser: bg.api, document: { querySelector: element, getElementById: element }, AppCore: { message: id => id }, LyricsAIProvider: provider,
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(element("#endpoint").value, metadata.base);
  assert.equal(element("#model").value, metadata.model);
  assert.equal(element("#apiKey").value, "");
  assert.equal(element("#apiKey").required, true);
  assert.equal(element("#notice").textContent, "aiReenterKey");
  assert.equal(element("fieldset").disabled, false);
});
