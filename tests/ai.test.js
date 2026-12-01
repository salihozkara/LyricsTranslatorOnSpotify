const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const provider = require("../src/ai/provider.js");

const config = { base: "https://model.example/v1/", model: "demo", key: "test-only", revision: "v1" };
const request = { action: "translate", lines: ["Home at last", "Under the stars"], target: "pt-BR" };

test("scopes provider access to the configured HTTPS host and never follows credential redirects", async () => {
  assert.deepEqual(provider.endpoint(config.base), {
    base: "https://model.example/v1", host: "model.example", permission: "https://model.example/*",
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
  for (const [status, error] of [[401, /aiAuthError/], [403, /aiAuthError/], [429, /aiLimitError/], [502, /aiRequestError/], [200, /aiBadReply/]]) {
    await assert.rejects(provider.query(config, request, undefined, () => new Response("provider details", { status })), error);
  }
});

test("background accepts Spotify top frames, checks optional permissions and returns only public settings", async () => {
  let listener, grants = {}, allowed = false, queries = 0;
  const event = { addListener() {} };
  const chrome = {
    runtime: { id: "extension", onMessage: { addListener(fn) { listener = fn; } } },
    storage: { local: { async get() { return { aiProvider: config }; } }, onChanged: event },
    tabs: { onRemoved: event },
    permissions: { async getAll() { return grants; }, async contains() { return allowed; } },
  };
  vm.runInNewContext(fs.readFileSync("src/ai/background.js", "utf8"), {
    chrome, AbortController, setTimeout, clearTimeout,
    LyricsAIProvider: { ...provider, async query() { queries++; return ["A", "B"]; } },
  });
  const sender = { id: "extension", tab: { id: 1 }, frameId: 0, url: "https://open.spotify.com/lyrics" };
  for (const bad of [{ ...sender, frameId: 1 }, { ...sender, id: "other" }, { ...sender, url: "https://open.spotify.com.example/" }]) {
    assert.equal(listener({ type: "ai:info" }, bad, () => assert.fail("untrusted sender")), false);
  }
  const send = msg => new Promise(resolve => assert.equal(listener(msg, sender, resolve), true));
  const job = { ...request, id: "1", type: "ai:request", revision: "v1" };
  assert.equal((await send(job)).error, "aiSetupNeeded");
  allowed = true;
  grants = { data_collection: [] };
  assert.equal((await send(job)).error, "aiSetupNeeded");
  grants.data_collection.push("authenticationInfo");
  const info = await send({ type: "ai:info" });
  assert.deepEqual({ ...info.value }, { host: "model.example", revision: "v1" });
  assert.equal((await send({ ...job, revision: "old" })).error, "aiSetupNeeded");
  assert.equal(queries, 0);
  const cancelled = send(job);
  await send({ type: "ai:cancel", id: job.id });
  assert.equal((await cancelled).error, "aiTimeout");
  assert.equal(queries, 0);
  assert.deepEqual((await send(job)).value, ["A", "B"]);
  assert.equal(queries, 1);
});
