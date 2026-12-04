// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { parseMarkdownDocument } from "@/utils/markdownParse";
import { isSafeSvg, normalizeMermaid, parseClipboardLink, parseLink, structureFormats } from "./stringValidTools";

describe("clipboard format recognition", () => {
  it("distinguishes web, file, project and app links", () => {
    expect(parseClipboardLink("[Project](https://project-graph.top/guide?q=1)", false)).toMatchObject({
      kind: "web",
      title: "Project",
    });
    expect(parseLink('"C:\\My Files\\image.png"', false)).toEqual({ kind: "file", target: "C:\\My Files\\image.png" });
    expect(parseLink("file:///tmp/Example%20File.prg", false)?.kind).toBe("file");
    expect(parseLink("prg://open?path=/tmp/a.prg&target=test", false)?.kind).toBe("project");
    expect(parseLink("obsidian://open?vault=Test", false)?.kind).toBe("app");
    expect(parseLink("../README.md", false)).toBeUndefined();
    expect(parseLink("../README.md", true)?.kind).toBe("file");
    expect(parseLink("README.md", true)).toBeUndefined();
    expect(parseLink("javascript://somewhere", true)).toBeUndefined();
    expect(parseLink("https://a.com\nhttps://b.com", true)).toBeUndefined();
    expect(parseLink("/tmp/a\u0000.prg", true)).toBeUndefined();
    expect(parseLink("/tmp/a\u007f.prg", true)).toBeUndefined();
  });

  it("preserves the Markdown preamble and body while ignoring headings inside code", () => {
    const source = "Intro\n\n# Title\nBody\n\n```sh\n## comment\n```\n\n## Child\nOne\n\nTwo";
    const { headings, preamble } = parseMarkdownDocument(source);
    expect(preamble).toBe("Intro");
    expect(headings).toEqual([
      {
        title: "Title",
        content: "Body\n\n```sh\n## comment\n```",
        children: [{ title: "Child", content: "One\n\nTwo", children: [] }],
      },
    ]);
    expect(structureFormats("```\n# Title\n## Child\n```")).not.toContain("markdown");
  });

  it("normalizes a complete flowchart and rejects unsupported syntax without partial conversion", () => {
    expect(normalizeMermaid("```mermaid\nflowchart LR\nA(One) -->|next| B{Two}\n```")).toBe(
      "graph LR\nA(One) -->|next| B{Two}",
    );
    expect(normalizeMermaid("graph TD;\nA -- next --> B;")).toBe("graph TD\nA -->|next| B");
    for (const source of [
      "graph TD\nA --> B --> C",
      'graph TD\nA --> B\nclick B "https://example.org"',
      "graph TD\nsubgraph S\nA --> B",
      "sequenceDiagram\nA->>B: Hi",
      'graph TD\nA["x --> y"] --> B',
    ]) {
      expect(normalizeMermaid(source)).toBeUndefined();
    }
  });

  it("accepts a complete static SVG and refuses active content and external references", () => {
    expect(
      isSafeSvg(
        '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" style="fill: url(#paint)"/></svg>',
      ),
    ).toBe(true);
    expect(isSafeSvg('<svg><image href="https://example.net/image.png"/></svg>')).toBe(false);
    expect(isSafeSvg('<svg onload="example()"/>')).toBe(false);
    expect(isSafeSvg("<svg><foreignObject/></svg>")).toBe(false);
    expect(isSafeSvg("<svg><g></svg>")).toBe(false);
    expect(isSafeSvg("Intro\n<svg/>")).toBe(false);
  });
});
