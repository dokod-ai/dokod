import "../../../../scripts/resolveTestModules.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultUrlTransform } from "react-markdown";

const { buildMarkdownRenderSegments, parseStandaloneImageLine } = await import("./gallerySegments.ts");

const links = {
  transformUrl: defaultUrlTransform,
  parseArtifact: () => null,
};
const first = "![First](first.png)";
const second = "![Second](second.png)";
const images = [
  { src: "first.png", alt: "First" },
  { src: "second.png", alt: "Second" },
];

test("parses a standalone image line with multiple images, escaped alt text, and a title", () => {
  const line = String.raw`  ![a \[label\]](<picture 1.png> "title") ![second](picture(2).png)  `;
  assert.deepEqual(parseStandaloneImageLine(line, links), [
    { src: "picture 1.png", alt: "a [label]" },
    { src: "picture(2).png", alt: "second" },
  ]);
  assert.equal(parseStandaloneImageLine(`Text before ${first}`, links), null);
});

test("groups consecutive standalone images across lines and blank blocks", () => {
  for (const content of [`${first} ${second}`, `${first}\n${second}`, `${first}\n\n${second}`]) {
    assert.deepEqual(buildMarkdownRenderSegments(content, links), [{ kind: "gallery", images }]);
  }
  assert.deepEqual(buildMarkdownRenderSegments(first, links), [{ kind: "markdown", text: first }]);
});

test("keeps inline images with their text and separates galleries at intervening text", () => {
  const inline = `Text before ${first} and after`;
  assert.deepEqual(
    buildMarkdownRenderSegments(`${first}\n${second}\n${inline}\n${first}\n${second}`, links),
    [{ kind: "gallery", images }, { kind: "markdown", text: inline }, { kind: "gallery", images }],
  );
});

test("preserves Markdown image syntax inside fenced code blocks", () => {
  const fenced = ["~~~markdown", first, second, "~~~"].join("\n");
  assert.deepEqual(
    buildMarkdownRenderSegments(`${fenced}\n\n${first}\n${second}`, links),
    [{ kind: "markdown", text: fenced }, { kind: "gallery", images }],
  );
});

test("leaves badges, audio, video, and disallowed URL schemes out of galleries", () => {
  for (const src of ["https://img.shields.io/badge/status-ok.svg", "clip.mp3", "clip.mp4", "javascript:alert(1)"]) {
    const line = `![Other](${src})`;
    assert.equal(parseStandaloneImageLine(line, links), null);
    assert.deepEqual(buildMarkdownRenderSegments(`${first}\n${line}\n${second}`, links), [
      { kind: "markdown", text: first },
      { kind: "markdown", text: line },
      { kind: "markdown", text: second },
    ]);
  }
});
