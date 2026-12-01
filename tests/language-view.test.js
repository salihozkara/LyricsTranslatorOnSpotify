require("./i18n-fixture.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
global.AppCore = require("../src/shared/app-core.js");
const {
  createLanguageManager,
  getLanguageCounts,
  getLanguageView,
} = require("../src/settings/languages.js");

const builtIn = [{ name: "English", code: "en" }, { name: "Türkçe", code: "tr" }];
const custom = [{ name: "Klingon", code: "tlh" }];

test("counts enabled, disabled, and custom languages", () => {
  assert.deepEqual(getLanguageCounts(builtIn, custom, ["tr"]), {
    enabled: 2,
    disabled: 1,
    custom: 1,
  });
});

test("filters built-in and custom rows by one shared query", () => {
  const result = getLanguageView(builtIn, custom, ["tr"], "tlh");
  assert.deepEqual(result.builtIn, []);
  assert.deepEqual(result.custom, custom);
});

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
    this.attributes = new Map();
    this._textContent = "";
    this.value = "";
    this.hidden = false;
    this.disabled = false;
    this.className = "";
    this.type = "";
  }

  get textContent() {
    return this._textContent + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value) {
    this._textContent = String(value);
    this.replaceChildren();
  }

  append(...children) {
    children.forEach((child) => {
      child.parentNode = this;
      this.children.push(child);
    });
  }

  replaceChildren(...children) {
    this.children.forEach((child) => {
      child.parentNode = null;
    });
    this.children = [];
    this.append(...children);
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  async dispatch(type, details = {}) {
    const event = {
      type,
      target: this,
      currentTarget: this,
      relatedTarget: null,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      ...details,
    };
    for (const listener of this.listeners.get(type) || []) {
      await listener(event);
    }
    return event;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  contains(candidate) {
    return candidate === this ||
      this.children.some((child) => child.contains(candidate));
  }

  focus() {
    if (this.ownerDocument.contains(this)) {
      this.ownerDocument.activeElement = this;
    }
  }
}

class FakeDocument {
  constructor() {
    this.activeElement = null;
    this.elements = new Map();
    const elementTypes = {
      enabledCount: "strong",
      disabledCount: "strong",
      customCount: "strong",
      languageSearch: "input",
      customLanguageForm: "form",
      customLanguageName: "input",
      customLanguageCode: "input",
      customLanguageSubmit: "button",
      customLanguageError: "p",
      "custom-languages-list": "ul",
      "default-languages-list": "ul",
      customEmptyState: "p",
      searchEmptyState: "p",
      pageNotice: "p",
    };
    Object.entries(elementTypes).forEach(([id, tagName]) => {
      this.elements.set(id, new FakeElement(tagName, this));
    });
  }

  createElement(tagName) {
    return new FakeElement(tagName, this);
  }

  getElementById(id) {
    return this.elements.get(id) || null;
  }

  contains(candidate) {
    return [...this.elements.values()].some((element) =>
      element.contains(candidate)
    );
  }
}

function findElements(root, predicate) {
  const matches = [];
  for (const child of root.children) {
    if (predicate(child)) {
      matches.push(child);
    }
    matches.push(...findElements(child, predicate));
  }
  return matches;
}

function findButton(root, label) {
  return findElements(
    root,
    (element) => element.tagName === "BUTTON" && element.textContent === label
  )[0];
}

function findRow(root, text) {
  return root.children.find((row) => row.textContent.includes(text));
}

function createStorage(settings) {
  const stored = { ...settings };
  const writes = [];
  let reads = 0;
  return {
    stored,
    writes,
    platform: {
      async getSettings() {
        reads += 1;
        return stored;
      },
      async setSettings(values) {
        writes.push(values);
        Object.assign(stored, values);
      },
    },
    get reads() {
      return reads;
    },
  };
}

test("loads once, searches both lists, and preserves legacy objects while adding", async () => {
  const legacy = { name: "Legacy", code: "legacy_code", note: "keep me" };
  const document = new FakeDocument();
  const storage = createStorage({
    defaultTargetLanguage: "en",
    disabledLanguages: ["tr"],
    customLanguages: [legacy, { name: "Klingon", code: "tlh" }],
  });
  const manager = createLanguageManager({
    document,
    platform: storage.platform,
    builtIn,
    browserLanguage: "en-US",
  });

  const start = manager.start();
  assert.equal(document.getElementById("customLanguageName").disabled, true);
  assert.equal(document.getElementById("customLanguageCode").disabled, true);
  assert.equal(document.getElementById("customLanguageSubmit").disabled, true);
  await start;
  assert.equal(document.getElementById("customLanguageName").disabled, false);
  assert.equal(document.getElementById("customLanguageCode").disabled, false);
  assert.equal(document.getElementById("customLanguageSubmit").disabled, false);

  assert.equal(storage.reads, 1);
  assert.equal(document.getElementById("enabledCount").textContent, "3");
  assert.equal(document.getElementById("disabledCount").textContent, "1");
  assert.equal(document.getElementById("customCount").textContent, "2");
  assert.match(
    document.getElementById("custom-languages-list").textContent,
    /legacy_code/
  );

  const search = document.getElementById("languageSearch");
  search.value = "TLH";
  await search.dispatch("input");
  assert.equal(document.getElementById("default-languages-list").children.length, 0);
  assert.equal(document.getElementById("custom-languages-list").children.length, 1);

  search.value = "türk";
  await search.dispatch("input");
  assert.equal(document.getElementById("default-languages-list").children.length, 1);
  assert.equal(document.getElementById("custom-languages-list").children.length, 0);

  search.value = "missing";
  await search.dispatch("input");
  assert.equal(document.getElementById("searchEmptyState").hidden, false);

  const nameInput = document.getElementById("customLanguageName");
  const codeInput = document.getElementById("customLanguageCode");
  const form = document.getElementById("customLanguageForm");
  nameInput.value = "English copy";
  codeInput.value = "EN";
  await form.dispatch("submit");
  assert.equal(
    document.getElementById("customLanguageError").textContent,
    "That language code already exists."
  );
  assert.equal(storage.writes.length, 0);

  nameInput.value = "Dothraki";
  codeInput.value = " DOTH ";
  await form.dispatch("submit");
  assert.equal(storage.writes.length, 1);
  assert.equal(storage.writes[0].customLanguages[0], legacy);
  assert.deepEqual(storage.writes[0].customLanguages.at(-1), {
    name: "Dothraki",
    code: "doth",
  });
  assert.equal(document.getElementById("customCount").textContent, "3");
});

test("keeps mutation controls inert after settings initialization fails", async (t) => {
  const document = new FakeDocument();
  const writes = [];
  const originalConsoleError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalConsoleError;
  });
  const manager = createLanguageManager({
    document,
    platform: {
      async getSettings() {
        throw new Error("storage unavailable");
      },
      async setSettings(values) {
        writes.push(values);
      },
    },
    builtIn,
    browserLanguage: "en",
  });

  const start = manager.start();
  assert.equal(document.getElementById("customLanguageName").disabled, true);
  assert.equal(document.getElementById("customLanguageCode").disabled, true);
  assert.equal(document.getElementById("customLanguageSubmit").disabled, true);
  await start;
  document.getElementById("customLanguageName").value = "Dothraki";
  document.getElementById("customLanguageCode").value = "doth";
  const interaction = await Promise.allSettled([
    document.getElementById("customLanguageForm").dispatch("submit"),
    document.getElementById("languageSearch").dispatch("input"),
  ]);

  assert.deepEqual(
    interaction.map((result) => result.status),
    ["fulfilled", "fulfilled"]
  );
  assert.equal(document.getElementById("customLanguageName").disabled, true);
  assert.equal(document.getElementById("customLanguageCode").disabled, true);
  assert.equal(document.getElementById("customLanguageSubmit").disabled, true);
  assert.deepEqual(writes, []);
  assert.equal(
    document.getElementById("pageNotice").textContent,
    "Could not load language preferences. Try reopening this page."
  );
});

test("validates inline edits and cancels delete confirmation when focus leaves", async () => {
  const legacy = { name: "Legacy", code: "legacy_code", note: "keep me" };
  const document = new FakeDocument();
  const storage = createStorage({
    defaultTargetLanguage: "en",
    disabledLanguages: [],
    customLanguages: [legacy],
  });
  const manager = createLanguageManager({
    document,
    platform: storage.platform,
    builtIn,
    browserLanguage: "en",
  });
  await manager.start();

  const customList = document.getElementById("custom-languages-list");
  await findButton(customList, "Edit").dispatch("click");
  let editRow = customList.children[0];
  assert.equal(document.activeElement.tagName, "INPUT");
  assert.equal(findButton(editRow, "Save").type, "submit");
  let inputs = findElements(editRow, (element) => element.tagName === "INPUT");
  assert.deepEqual(inputs.map((input) => input.value), ["Legacy", "legacy_code"]);
  inputs[0].value = "Legacy updated";
  inputs[1].value = "TR";
  await findElements(editRow, (element) => element.tagName === "FORM")[0]
    .dispatch("submit");
  assert.equal(storage.writes.length, 0);
  assert.match(customList.textContent, /That language code already exists/);

  editRow = customList.children[0];
  inputs = findElements(editRow, (element) => element.tagName === "INPUT");
  inputs[0].value = "Legacy updated";
  inputs[1].value = "legacy-code";
  await findElements(editRow, (element) => element.tagName === "FORM")[0]
    .dispatch("submit");
  assert.equal(storage.writes.length, 1);
  assert.deepEqual(storage.writes[0].customLanguages[0], {
    name: "Legacy updated",
    code: "legacy-code",
  });
  assert.equal(storage.writes[0].customLanguages[0] === legacy, false);
  assert.deepEqual(legacy, {
    name: "Legacy",
    code: "legacy_code",
    note: "keep me",
  });

  await findButton(customList, "Delete").dispatch("click");
  const confirmingRow = customList.children[0];
  assert.ok(findButton(confirmingRow, "Confirm delete"));
  await confirmingRow.dispatch("focusout", {
    relatedTarget: document.getElementById("languageSearch"),
  });
  assert.equal(findButton(customList, "Confirm delete"), undefined);
});

test("deduplicates toggles and restores a disabled default language", async () => {
  const document = new FakeDocument();
  const storage = createStorage({
    defaultTargetLanguage: "tr",
    disabledLanguages: ["TR", "tr"],
    customLanguages: [{ name: "Klingon", code: "tlh" }],
  });
  const manager = createLanguageManager({
    document,
    platform: storage.platform,
    builtIn,
    browserLanguage: "en",
  });
  await manager.start();

  const defaultList = document.getElementById("default-languages-list");
  const turkishRow = findRow(defaultList, "Türkçe");
  await findButton(turkishRow, "Enable").dispatch("click");
  assert.deepEqual(storage.writes[0], { disabledLanguages: [] });

  const enabledTurkishRow = findRow(defaultList, "Türkçe");
  await findButton(enabledTurkishRow, "Disable").dispatch("click");
  assert.deepEqual(storage.writes[1], {
    disabledLanguages: ["tr"],
    defaultTargetLanguage: "en",
  });
  assert.equal(document.getElementById("enabledCount").textContent, "2");
  assert.equal(document.getElementById("disabledCount").textContent, "1");
});

test("requires inline delete confirmation and restores a deleted default", async () => {
  const scheduled = [];
  const document = new FakeDocument();
  const storage = createStorage({
    defaultTargetLanguage: "tlh",
    disabledLanguages: [],
    customLanguages: [{ name: "Klingon", code: "tlh" }],
  });
  const manager = createLanguageManager({
    document,
    platform: storage.platform,
    builtIn: [{ name: "Türkçe", code: "tr" }],
    browserLanguage: "en",
    setTimer(callback, delay) {
      scheduled.push({ callback, delay });
      return scheduled.length;
    },
    clearTimer() {},
  });
  await manager.start();

  const customList = document.getElementById("custom-languages-list");
  await findButton(customList, "Delete").dispatch("click");
  assert.equal(storage.writes.length, 0);
  assert.equal(scheduled[0].delay, 8000);
  assert.ok(findButton(customList, "Confirm delete"));
  assert.equal(document.activeElement.textContent, "Confirm delete");

  await findButton(customList, "Confirm delete").dispatch("click");
  assert.deepEqual(storage.writes[0], {
    customLanguages: [],
    defaultTargetLanguage: "tr",
  });
  assert.equal(document.getElementById("customEmptyState").hidden, false);
});

test("cancels delete confirmation after timeout and blocks the final removal", async () => {
  let timeoutCallback;
  const document = new FakeDocument();
  const storage = createStorage({
    defaultTargetLanguage: "tlh",
    disabledLanguages: ["en"],
    customLanguages: [{ name: "Klingon", code: "tlh" }],
  });
  const manager = createLanguageManager({
    document,
    platform: storage.platform,
    builtIn: [{ name: "English", code: "en" }],
    browserLanguage: "en",
    setTimer(callback) {
      timeoutCallback = callback;
      return 1;
    },
    clearTimer() {},
  });
  await manager.start();

  const customList = document.getElementById("custom-languages-list");
  await findButton(customList, "Delete").dispatch("click");
  timeoutCallback();
  assert.equal(findButton(customList, "Confirm delete"), undefined);

  await findButton(customList, "Delete").dispatch("click");
  await findButton(customList, "Confirm delete").dispatch("click");
  assert.equal(storage.writes.length, 0);
  assert.equal(
    document.getElementById("pageNotice").textContent,
    "Keep at least one language enabled."
  );
});

test("blocks disabling the only available built-in language", async () => {
  const document = new FakeDocument();
  const storage = createStorage({
    defaultTargetLanguage: "en",
    disabledLanguages: [],
    customLanguages: [],
  });
  const manager = createLanguageManager({
    document,
    platform: storage.platform,
    builtIn: [{ name: "English", code: "en" }],
    browserLanguage: "en",
  });
  await manager.start();

  await findButton(
    document.getElementById("default-languages-list"),
    "Disable"
  ).dispatch("click");
  assert.equal(storage.writes.length, 0);
  assert.equal(
    document.getElementById("pageNotice").textContent,
    "Keep at least one language enabled."
  );
});

test("blocks an edit that would leave zero selectable languages", async () => {
  const document = new FakeDocument();
  const storage = createStorage({
    defaultTargetLanguage: "tlh",
    disabledLanguages: ["en", "shadow"],
    customLanguages: [{ name: "Klingon", code: "tlh" }],
  });
  const manager = createLanguageManager({
    document,
    platform: storage.platform,
    builtIn: [{ name: "English", code: "en" }],
    browserLanguage: "en",
  });
  await manager.start();

  const customList = document.getElementById("custom-languages-list");
  await findButton(customList, "Edit").dispatch("click");
  const editRow = customList.children[0];
  const inputs = findElements(editRow, (element) => element.tagName === "INPUT");
  inputs[1].value = "shadow";
  await findElements(editRow, (element) => element.tagName === "FORM")[0]
    .dispatch("submit");

  assert.equal(storage.writes.length, 0);
  assert.equal(
    document.getElementById("pageNotice").textContent,
    "Keep at least one language enabled."
  );
});

test("rejects re-saving a legacy custom code that duplicates a built-in", async () => {
  const document = new FakeDocument();
  const storage = createStorage({
    defaultTargetLanguage: "en",
    disabledLanguages: [],
    customLanguages: [{ name: "Legacy English", code: "en" }],
  });
  const manager = createLanguageManager({
    document,
    platform: storage.platform,
    builtIn: [{ name: "English", code: "en" }],
    browserLanguage: "en",
  });
  await manager.start();

  const customList = document.getElementById("custom-languages-list");
  await findButton(customList, "Edit").dispatch("click");
  const editRow = customList.children[0];
  const inputs = findElements(editRow, (element) => element.tagName === "INPUT");
  inputs[0].value = "Legacy English updated";
  await findElements(editRow, (element) => element.tagName === "FORM")[0]
    .dispatch("submit");

  assert.equal(storage.writes.length, 0);
  assert.match(customList.textContent, /That language code already exists/);
});

test("does not repair an invalid legacy default after an unrelated edit", async () => {
  const document = new FakeDocument();
  const storage = createStorage({
    defaultTargetLanguage: "legacy-missing",
    disabledLanguages: [],
    customLanguages: [{ name: "Klingon", code: "tlh" }],
  });
  const manager = createLanguageManager({
    document,
    platform: storage.platform,
    builtIn: [{ name: "English", code: "en" }],
    browserLanguage: "en",
  });
  await manager.start();

  const customList = document.getElementById("custom-languages-list");
  await findButton(customList, "Edit").dispatch("click");
  const editRow = customList.children[0];
  const inputs = findElements(editRow, (element) => element.tagName === "INPUT");
  inputs[0].value = "Klingon updated";
  await findElements(editRow, (element) => element.tagName === "FORM")[0]
    .dispatch("submit");

  assert.deepEqual(storage.writes[0], {
    customLanguages: [{ name: "Klingon updated", code: "tlh" }],
  });
  assert.equal(storage.stored.defaultTargetLanguage, "legacy-missing");
});

test("does not repair an invalid legacy default after unrelated delete or disable", async () => {
  const deleteDocument = new FakeDocument();
  const deleteStorage = createStorage({
    defaultTargetLanguage: "legacy-missing",
    disabledLanguages: [],
    customLanguages: [
      { name: "Klingon", code: "tlh" },
      { name: "Dothraki", code: "doth" },
    ],
  });
  const deleteManager = createLanguageManager({
    document: deleteDocument,
    platform: deleteStorage.platform,
    builtIn: [{ name: "English", code: "en" }],
    browserLanguage: "en",
  });
  await deleteManager.start();

  const customList = deleteDocument.getElementById("custom-languages-list");
  const dothrakiRow = findRow(customList, "Dothraki");
  await findButton(dothrakiRow, "Delete").dispatch("click");
  await findButton(customList, "Confirm delete").dispatch("click");
  assert.equal(
    Object.hasOwn(deleteStorage.writes[0], "defaultTargetLanguage"),
    false
  );
  assert.equal(deleteStorage.stored.defaultTargetLanguage, "legacy-missing");

  const disableDocument = new FakeDocument();
  const disableStorage = createStorage({
    defaultTargetLanguage: "legacy-missing",
    disabledLanguages: [],
    customLanguages: [{ name: "Klingon", code: "tlh" }],
  });
  const disableManager = createLanguageManager({
    document: disableDocument,
    platform: disableStorage.platform,
    builtIn: [
      { name: "English", code: "en" },
      { name: "Türkçe", code: "tr" },
    ],
    browserLanguage: "en",
  });
  await disableManager.start();

  const defaultList = disableDocument.getElementById("default-languages-list");
  await findButton(findRow(defaultList, "Türkçe"), "Disable").dispatch("click");
  assert.equal(
    Object.hasOwn(disableStorage.writes[0], "defaultTargetLanguage"),
    false
  );
  assert.equal(disableStorage.stored.defaultTargetLanguage, "legacy-missing");
});

test("updates the default to the selected custom language's renamed code", async () => {
  const document = new FakeDocument();
  const storage = createStorage({
    defaultTargetLanguage: "tlh",
    disabledLanguages: [],
    customLanguages: [{ name: "Klingon", code: "tlh" }],
  });
  const manager = createLanguageManager({
    document,
    platform: storage.platform,
    builtIn: [{ name: "English", code: "en" }],
    browserLanguage: "en",
  });
  await manager.start();

  const customList = document.getElementById("custom-languages-list");
  await findButton(customList, "Edit").dispatch("click");
  const editRow = customList.children[0];
  const inputs = findElements(editRow, (element) => element.tagName === "INPUT");
  inputs[1].value = "qap";
  await findElements(editRow, (element) => element.tagName === "FORM")[0]
    .dispatch("submit");

  assert.deepEqual(storage.writes[0], {
    customLanguages: [{ name: "Klingon", code: "qap" }],
    defaultTargetLanguage: "qap",
  });
});

test("gives custom language actions language-specific accessible names", async () => {
  const document = new FakeDocument();
  const storage = createStorage({
    defaultTargetLanguage: "tlh",
    disabledLanguages: [],
    customLanguages: [{ name: "Klingon", code: "tlh" }],
  });
  const manager = createLanguageManager({
    document,
    platform: storage.platform,
    builtIn: [{ name: "English", code: "en" }],
    browserLanguage: "en",
  });
  await manager.start();

  const customList = document.getElementById("custom-languages-list");
  assert.equal(findButton(customList, "Edit").getAttribute("aria-label"), "Edit Klingon");
  assert.equal(findButton(customList, "Delete").getAttribute("aria-label"), "Delete Klingon");

  await findButton(customList, "Edit").dispatch("click");
  assert.equal(
    findButton(customList, "Save").getAttribute("aria-label"),
    "Save changes to Klingon"
  );
  assert.equal(
    findButton(customList, "Cancel").getAttribute("aria-label"),
    "Cancel editing Klingon"
  );
  await findButton(customList, "Cancel").dispatch("click");

  await findButton(customList, "Delete").dispatch("click");
  assert.equal(
    findButton(customList, "Confirm delete").getAttribute("aria-label"),
    "Confirm delete Klingon"
  );
  assert.equal(
    findButton(customList, "Cancel").getAttribute("aria-label"),
    "Cancel deleting Klingon"
  );
  await findButton(customList, "Cancel").dispatch("click");
});
