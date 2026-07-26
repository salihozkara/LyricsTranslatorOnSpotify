const trackedObservers = new Set();

class TestNode {
  static ELEMENT_NODE = 1;
  static TEXT_NODE = 3;
  static DOCUMENT_NODE = 9;

  constructor(nodeType, ownerDocument) {
    this.nodeType = nodeType;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
  }

  get parentElement() {
    return this.parentNode?.nodeType === TestNode.ELEMENT_NODE
      ? this.parentNode
      : null;
  }

  get isConnected() {
    let current = this;
    while (current) {
      if (current.nodeType === TestNode.DOCUMENT_NODE) {
        return true;
      }
      current = current.parentNode;
    }
    return false;
  }

  contains(candidate) {
    if (candidate === this) {
      return true;
    }
    return (this.childNodes || []).some((child) => child.contains(candidate));
  }

  remove() {
    this.parentNode?._removeChild(this);
  }
}

class TestText extends TestNode {
  constructor(value, ownerDocument) {
    super(TestNode.TEXT_NODE, ownerDocument);
    this._data = String(value);
  }

  get data() {
    return this._data;
  }

  set data(value) {
    const nextValue = String(value);
    if (nextValue === this._data) {
      return;
    }
    this._data = nextValue;
    this.ownerDocument._recordMutation({
      type: "characterData",
      target: this,
      addedNodes: [],
      removedNodes: [],
    });
  }

  get textContent() {
    return this.data;
  }

  set textContent(value) {
    this.data = value;
  }
}

class TestElement extends TestNode {
  constructor(tagName, ownerDocument) {
    super(TestNode.ELEMENT_NODE, ownerDocument);
    this.tagName = String(tagName).toUpperCase();
    this.childNodes = [];
    this.attributes = new Map();
    this.className = "";
    this.style = {};
    this.classList = {
      contains: (className) =>
        this.className.split(/\s+/).filter(Boolean).includes(className),
    };
  }

  get children() {
    return this.childNodes.filter(
      (child) => child.nodeType === TestNode.ELEMENT_NODE
    );
  }

  get textContent() {
    return this.childNodes.map((child) => child.textContent).join("");
  }

  set textContent(value) {
    const removedNodes = [...this.childNodes];
    removedNodes.forEach((child) => {
      child.parentNode = null;
    });
    this.childNodes = [];

    const text = String(value);
    const addedNodes = [];
    if (text) {
      const textNode = this.ownerDocument.createTextNode(text);
      textNode.parentNode = this;
      this.childNodes.push(textNode);
      addedNodes.push(textNode);
    }

    if (removedNodes.length || addedNodes.length) {
      this.ownerDocument._recordMutation({
        type: "childList",
        target: this,
        addedNodes,
        removedNodes,
      });
    }
  }

  get innerText() {
    return this.textContent;
  }

  set innerText(value) {
    this.textContent = value;
  }

  append(...nodes) {
    const addedNodes = nodes.map((node) =>
      node instanceof TestNode
        ? node
        : this.ownerDocument.createTextNode(String(node))
    );
    for (const node of addedNodes) {
      node.parentNode?._removeChild(node);
      node.parentNode = this;
      this.childNodes.push(node);
    }
    if (addedNodes.length) {
      this.ownerDocument._recordMutation({
        type: "childList",
        target: this,
        addedNodes,
        removedNodes: [],
      });
    }
  }

  replaceChildren(...nodes) {
    const removedNodes = [...this.childNodes];
    removedNodes.forEach((child) => {
      child.parentNode = null;
    });
    this.childNodes = [];

    const addedNodes = nodes.map((node) =>
      node instanceof TestNode
        ? node
        : this.ownerDocument.createTextNode(String(node))
    );
    for (const node of addedNodes) {
      node.parentNode?._removeChild(node);
      node.parentNode = this;
      this.childNodes.push(node);
    }

    if (removedNodes.length || addedNodes.length) {
      this.ownerDocument._recordMutation({
        type: "childList",
        target: this,
        addedNodes,
        removedNodes,
      });
    }
  }

  _removeChild(node) {
    const index = this.childNodes.indexOf(node);
    if (index === -1) {
      return;
    }
    this.childNodes.splice(index, 1);
    node.parentNode = null;
    this.ownerDocument._recordMutation({
      type: "childList",
      target: this,
      addedNodes: [],
      removedNodes: [node],
    });
  }

  setAttribute(name, value) {
    this.attributes.set(String(name), String(value));
  }

  getAttribute(name) {
    return this.attributes.get(String(name)) ?? null;
  }

  hasAttribute(name) {
    return this.attributes.has(String(name));
  }

  removeAttribute(name) {
    this.attributes.delete(String(name));
  }

  matches(selector) {
    if (selector === ".lyrics-translator-line") {
      return this.classList.contains("lyrics-translator-line");
    }
    if (selector === '[data-testid="lyrics-line"] div') {
      if (this.tagName !== "DIV") {
        return false;
      }
      let ancestor = this.parentElement;
      while (ancestor) {
        if (ancestor.getAttribute("data-testid") === "lyrics-line") {
          return true;
        }
        ancestor = ancestor.parentElement;
      }
      return false;
    }
    throw new Error(`Unsupported test selector: ${selector}`);
  }

  closest(selector) {
    let current = this;
    while (current) {
      if (current.matches(selector)) {
        return current;
      }
      current = current.parentElement;
    }
    return null;
  }

  querySelectorAll(selector) {
    const matches = [];
    for (const child of this.children) {
      if (child.matches(selector)) {
        matches.push(child);
      }
      matches.push(...child.querySelectorAll(selector));
    }
    return matches;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  getElementsByClassName(className) {
    return this.querySelectorAll(`.${className}`);
  }
}

class TestDocument extends TestNode {
  constructor() {
    super(TestNode.DOCUMENT_NODE, null);
    this.ownerDocument = this;
    this.childNodes = [];
    this._observers = new Set();
    this.documentElement = new TestElement("html", this);
    this.body = new TestElement("body", this);
    this.documentElement.parentNode = this;
    this.body.parentNode = this.documentElement;
    this.documentElement.childNodes.push(this.body);
    this.childNodes.push(this.documentElement);
  }

  createElement(tagName) {
    return new TestElement(tagName, this);
  }

  createTextNode(value) {
    return new TestText(value, this);
  }

  querySelectorAll(selector) {
    const matches = [];
    if (this.documentElement.matches(selector)) {
      matches.push(this.documentElement);
    }
    matches.push(...this.documentElement.querySelectorAll(selector));
    return matches;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  _recordMutation(record) {
    for (const observer of this._observers) {
      observer._enqueue(record);
    }
  }
}

class TestMutationObserver {
  constructor(callback) {
    this.callback = callback;
    this.records = [];
    this.target = null;
    this.options = null;
    this.document = null;
    this.scheduled = false;
    trackedObservers.add(this);
  }

  observe(target, options) {
    this.disconnect();
    this.target = target;
    this.options = { ...options };
    this.document =
      target.nodeType === TestNode.DOCUMENT_NODE
        ? target
        : target.ownerDocument;
    this.document._observers.add(this);
  }

  disconnect() {
    this.document?._observers.delete(this);
    this.records = [];
    this.target = null;
    this.options = null;
    this.document = null;
    this.scheduled = false;
  }

  takeRecords() {
    const records = this.records;
    this.records = [];
    return records;
  }

  _enqueue(record) {
    if (!this.target || !this.options) {
      return;
    }
    const observesType =
      (record.type === "childList" && this.options.childList) ||
      (record.type === "characterData" && this.options.characterData);
    const observesTarget =
      record.target === this.target ||
      (this.options.subtree && this.target.contains(record.target));
    if (!observesType || !observesTarget) {
      return;
    }

    this.records.push({
      ...record,
      addedNodes: [...record.addedNodes],
      removedNodes: [...record.removedNodes],
    });
    if (!this.scheduled) {
      this.scheduled = true;
      queueMicrotask(() => {
        this.scheduled = false;
        const records = this.takeRecords();
        if (records.length && this.target) {
          this.callback(records, this);
        }
      });
    }
  }
}

function createLyricsLine(document, text) {
  const row = document.createElement("div");
  row.setAttribute("data-testid", "lyrics-line");
  const lyrics = document.createElement("div");
  const textNode = document.createTextNode(text);
  lyrics.append(textNode);
  row.append(lyrics);
  return { row, lyrics, textNode };
}

function installDomGlobals() {
  const document = new TestDocument();
  const originals = new Map();
  const values = {
    document,
    Element: TestElement,
    Node: TestNode,
    MutationObserver: TestMutationObserver,
  };

  for (const [key, value] of Object.entries(values)) {
    originals.set(key, {
      exists: Object.hasOwn(globalThis, key),
      value: globalThis[key],
    });
    globalThis[key] = value;
  }

  return {
    document,
    cleanup() {
      for (const observer of trackedObservers) {
        observer.disconnect();
      }
      trackedObservers.clear();
      for (const [key, original] of originals) {
        if (original.exists) {
          globalThis[key] = original.value;
        } else {
          delete globalThis[key];
        }
      }
    },
  };
}

async function flushAsyncWork(turns = 6) {
  for (let turn = 0; turn < turns; turn += 1) {
    await Promise.resolve();
    await new Promise((resolve) => setImmediate(resolve));
  }
}

module.exports = {
  createLyricsLine,
  flushAsyncWork,
  installDomGlobals,
};
