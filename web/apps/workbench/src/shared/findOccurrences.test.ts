import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { JSDOM } from "jsdom";
import { findOccurrences } from "./findOccurrences.ts";

describe("findOccurrences", () => {
  const found = (html: string, term: string) => {
    const { window } = new JSDOM(`<div id="root">${html}</div>`);
    const previous = globalThis.document;
    Object.assign(globalThis, { document: window.document });
    try {
      return findOccurrences(window.document.getElementById("root")!, term).map(String);
    } finally {
      Object.assign(globalThis, { document: previous });
    }
  };

  it("reads a line across emphasis, code, and links", () => {
    assert.deepEqual(found("<p>先看<strong>未读</strong>回复，再看<a href='#'>未<em>读回</em></a>复</p>", "未读回复"), ["未读回复", "未读回复"]);
    assert.deepEqual(found("<p>Run <code>make verify</code> first</p>", "MAKE VERIFY FIRST"), ["make verify first"]);
  });

  it("does not join text from different lines", () => {
    assert.deepEqual(found("<p>foo</p><p>bar</p><ul><li>foo<ul><li>bar</li></ul></li></ul>foo<br>bar", "foobar"), []);
  });

  it("leaves out buttons, the message footer, and marked text", () => {
    assert.deepEqual(found('<p>copy</p><button>copy</button><footer class="chat-message-footer">copy</footer><span data-search-match-exclude="true">copy</span>', "copy"), ["copy"]);
  });
});
