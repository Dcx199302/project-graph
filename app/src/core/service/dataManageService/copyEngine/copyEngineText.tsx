import type { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { UrlNode } from "@/core/stage/stageObject/entity/UrlNode";
import { DetailsManager } from "@/core/stage/stageObject/tools/entityDetailsManager";
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import {
  parseClipboardLink,
  normalizeMermaid,
  isGraphText,
  isSafeSvg,
  isStandaloneSvg,
  type StructureFormat,
} from "./stringValidTools";
import { parseMarkdownDocument } from "@/utils/markdownParse";
import { defaultLinkTitle } from "@/utils/linkTitle";

export type PasteTextFormat = "text" | "richText" | "link" | "svg" | StructureFormat;

export function detectTextFormat(text: string, allowRelativePath: boolean): PasteTextFormat {
  if (isStandaloneSvg(text)) return isSafeSvg(text) ? "svg" : "text";
  if (parseClipboardLink(text, allowRelativePath)) return "link";
  if (normalizeMermaid(text)) return "mermaid";
  if (/^\s*(?:#{1,6}(?=\s|$)|=+\s*$|-+\s*$)/m.test(text)) {
    const { headings } = parseMarkdownDocument(text);
    if (headings.some((heading) => heading.children.length)) return "markdown";
    if (headings.length) return "richText";
  }
  return "text";
}

export function textNodeFromPaste(project: Project, text: string, location: Vector, rich = false, scale = 1): TextNode {
  const fontScaleLevel = 2 * Math.log2(scale);
  if (rich || text.length > 3000) {
    return new TextNode(project, {
      text: text
        .trim()
        .split(/\r?\n/, 1)[0]
        .replace(/^#{1,6}\s+/, "")
        .slice(0, 80),
      collisionBox: new CollisionBox([new Rectangle(location, Vector.getZero())]),
      details: rich ? DetailsManager.markdownToDetails(text) : [{ type: "p", children: [{ text }] }],
      fontScaleLevel,
    });
  }
  const manual =
    Settings.textNodePasteSizeAdjustMode === "manual" ||
    (Settings.textNodePasteSizeAdjustMode === "autoByLength" &&
      text.length > Settings.textNodeBigContentThresholdWhenPaste);
  return new TextNode(project, {
    text,
    collisionBox: new CollisionBox([
      new Rectangle(location, manual ? new Vector(400, 100).multiply(scale) : Vector.getZero()),
    ]),
    sizeAdjust: manual ? "manual" : "auto",
    fontScaleLevel,
  });
}

export function linkNodeFromPaste(
  project: Project,
  text: string,
  location: Vector,
  sourceTitle?: string,
  cardScale = 1,
): UrlNode | undefined {
  const link = parseClipboardLink(text, !project.isDraft);
  if (!link) return;
  return new UrlNode(project, {
    title: sourceTitle || link.title?.trim() || defaultLinkTitle(link),
    customTitle: !!link.title?.trim() && link.title.trim() !== link.target,
    fontScaleLevel: 2 * Math.log2(cardScale),
    url: link.target,
    collisionBox: new CollisionBox([new Rectangle(location, Vector.getZero())]),
  });
}

export function importPasteStructure(project: Project, text: string, format: StructureFormat, location: Vector) {
  switch (format) {
    case "markdown":
      project.stageImport.addNodeByMarkdown(text, location);
      break;
    case "mermaid": {
      const source = normalizeMermaid(text);
      if (!source) return false;
      project.stageImport.addNodeMermaidByText(source, location);
      break;
    }
    case "tree": {
      const spaces = text.match(/^[ ]+(?=\S)/gm)?.map((indent) => indent.length);
      project.stageImport.addNodeTreeByText(
        text,
        spaces?.reduce((shortest, length) => Math.min(shortest, length)) ?? 4,
        location,
      );
      break;
    }
    case "graph":
      if (!isGraphText(text)) return false;
      project.stageImport.addNodeGraphByText(text, location);
      break;
  }
  return true;
}
