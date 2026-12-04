import { remark } from "remark";

export interface MarkdownNode {
  title: string;
  content: string;
  children: MarkdownNode[];
}

export function parseMarkdownDocument(markdown: string): { headings: MarkdownNode[]; preamble: string } {
  const headings = remark()
    .parse(markdown)
    .children.filter((node) => node.type === "heading");
  const root: MarkdownNode[] = [];
  const stack: { node: MarkdownNode; level: number }[] = [];
  for (const [index, heading] of headings.entries()) {
    const start = heading.position!.start.offset!;
    const end = heading.position!.end.offset!;
    const next = headings[index + 1]?.position?.start.offset ?? markdown.length;
    const title = markdown
      .slice(start, end)
      .trim()
      .replace(/^#{1,6}\s*/, "")
      .replace(/\s+#+$/, "")
      .replace(/\r?\n[=-]+\s*$/, "")
      .trim();
    const node: MarkdownNode = { title, content: markdown.slice(end, next).trim(), children: [] };
    while (stack.length > 0 && stack.at(-1)!.level >= heading.depth) stack.pop();
    (stack.at(-1)?.node.children ?? root).push(node);
    stack.push({ node, level: heading.depth });
  }
  return { headings: root, preamble: markdown.slice(0, headings[0]?.position?.start.offset ?? markdown.length).trim() };
}
