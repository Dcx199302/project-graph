import { remark } from "remark";
import { PathString } from "@/utils/pathString";

export type LinkKind = "web" | "file" | "project" | "app";
export type StructureFormat = "markdown" | "mermaid" | "tree" | "graph";

export function parseLink(text: string, allowRelativePath: boolean): { kind: LinkKind; target: string } | undefined {
  const input = text.trim();
  if (!input) return;
  for (const character of input) {
    const code = character.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) return;
  }
  const path = input.replace(/^("|')(.*)\1$/, "$2");
  if (
    path === "/" ||
    /^(?:[a-z]:[\\/]|\/[^/]|\\\\[^\\])/i.test(path) ||
    (allowRelativePath && /^\.\.?[\\/]/.test(path))
  ) {
    return { kind: "file", target: path };
  }
  if (/^prg:\/\//i.test(input) && URL.canParse(input)) return { kind: "project", target: input };
  if (/^file:\/\//i.test(input) && URL.canParse(input)) return { kind: "file", target: input };
  if (/\s/.test(input)) return;
  if (/^https?:\/\//i.test(input) && URL.canParse(input)) return { kind: "web", target: input };
  if (/^(?:mailto|tel|sms|ms-settings):[^/]/i.test(input) && URL.canParse(input)) return { kind: "app", target: input };
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(input)?.[1].toLowerCase();
  if (scheme) {
    if (
      !["javascript", "vbscript", "data", "about", "blob", "http", "https", "file", "prg"].includes(scheme) &&
      URL.canParse(input)
    ) {
      return { kind: "app", target: input };
    }
    return;
  }
  if (
    /^(?:localhost(?::\d+)?|[\w\p{L}-]+\.[\w\p{L}-]+)(?::\d+)?(?:[/?#]|$)/iu.test(input) &&
    PathString.isValidURL(input)
  ) {
    if (
      !/^www\./i.test(input) &&
      /^[^/?#]+\.(?:md|txt|png|jpe?g|gif|webp|svg|pdf|prg|json|ya?ml|tsx?|jsx?|css|html|zip)$/i.test(input)
    )
      return;
    return { kind: "web", target: `https://${input}` };
  }
}

export function parseClipboardLink(text: string, allowRelativePath: boolean) {
  const direct = parseLink(text, allowRelativePath);
  if (direct) return { ...direct, title: undefined };
  if (!text.trim().startsWith("[")) return;
  const { children } = remark().parse(text.trim());
  if (children.length !== 1 || children[0].type !== "paragraph" || children[0].children.length !== 1) return;
  const [link] = children[0].children;
  if (link.type !== "link") return;
  const parsed = parseLink(link.url, allowRelativePath);
  if (parsed) return { ...parsed, title: link.children.map((part) => ("value" in part ? part.value : "")).join("") };
}

export function isStandaloneSvg(source: string): boolean {
  return /^\s*(?:<\?xml[^>]*\?>\s*)?<svg(?=[\s/>])/i.test(source) && /(?:<\/svg>|\/>)\s*$/i.test(source);
}

export function isSafeSvg(source: string): boolean {
  if (!isStandaloneSvg(source) || /<!DOCTYPE|<!ENTITY/i.test(source)) return false;
  const document = new DOMParser().parseFromString(source, "image/svg+xml");
  if (document.documentElement.localName !== "svg" || document.querySelector("parsererror")) return false;
  if (document.documentElement.namespaceURI && document.documentElement.namespaceURI !== "http://www.w3.org/2000/svg")
    return false;
  for (const element of document.querySelectorAll("*")) {
    if (element.namespaceURI && element.namespaceURI !== "http://www.w3.org/2000/svg") return false;
    if (
      ["script", "style", "foreignobject", "a", "animate", "animatemotion", "animatetransform", "set"].includes(
        element.localName.toLowerCase(),
      )
    )
      return false;
    for (const { localName, value } of element.attributes) {
      const name = localName.toLowerCase();
      if (name.startsWith("on") || name === "base" || name === "src") return false;
      if (name === "href" && !/^#[\w.-]+$/.test(value.trim())) return false;
      if (/\\|@import/i.test(value) || /url\s*\(\s*(?!["']?#[\w.-]+["']?\s*\))/i.test(value)) return false;
    }
  }
  return true;
}

export function normalizeMermaid(source: string): string | undefined {
  const input = source.trim();
  const fenced = /^(`{3,}|~{3,})mermaid[ \t]*\r?\n([\s\S]*?)\r?\n\1[ \t]*$/i.exec(input);
  const lines = (fenced?.[2] ?? input)
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/;$/, ""))
    .filter((line) => line && !/^%%(?!\{)/.test(line));
  const header = /^(?:graph|flowchart)\s+(TD|TB|BT|LR|RL)$/i.exec(lines.shift() ?? "");
  if (!header || !lines.length) return;
  const label = String.raw`(?:"[^"\r\n]*"|[^\[\]{}();"'\r\n]+)`;
  const shape = String.raw`[\w-]+(?:\[${label}\]|\(\(${label}\)\)|\(${label}\)|\{${label}\})?`;
  const edge = new RegExp(`^(${shape})(?:\\s*--\\s+([^;]+?)\\s+)?\\s*-->\\s*(?:\\|([^|;]+)\\|\\s*)?(${shape})$`, "u");
  const node = new RegExp(`^${shape}$`, "u");
  const normalized = [`graph ${header[1].toUpperCase()}`];
  let depth = 0;
  let hasNodes = false;
  for (const line of lines) {
    if (/^(?:direction|class|classDef|style|linkStyle|click)\b/i.test(line)) return;
    if (line === "end") {
      if (--depth < 0) return;
    } else if (line.startsWith("subgraph ") && node.test(line.slice(9).trim())) {
      depth++;
    } else {
      const link = edge.exec(line);
      if (
        link &&
        !(link[2] && link[3]) &&
        !link.slice(1).some((part) => part?.includes("-->") || part?.includes("|"))
      ) {
        const label = link[2] ?? link[3];
        normalized.push(label ? `${link[1]} -->|${label}| ${link[4]}` : `${link[1]} --> ${link[4]}`);
        hasNodes = true;
        continue;
      }
      if (!node.test(line) || line.includes("-->") || /^(?:subgraph|end)\b/i.test(line)) return;
      hasNodes = true;
    }
    normalized.push(line);
  }
  if (depth === 0 && hasNodes) return normalized.join("\n");
}

export function markdownHeadings(source: string) {
  return remark()
    .parse(source)
    .children.filter((node) => node.type === "heading" && node.position);
}

export function isGraphText(source: string): boolean {
  return source.split(/\r?\n/).every((value) => {
    const line = value.trim();
    const parts = line.includes("-->") ? line.split("-->") : line.split("->");
    if (parts.length === 1) return true;
    if (parts.length !== 2 || !parts.every((part) => part.trim())) return false;
    return (
      line.includes("-->") ||
      (/^[^-]+-[^-]+$/.test(parts[0].trim()) && parts[0].split("-").every((part) => part.trim()))
    );
  });
}

export function structureFormats(source: string): StructureFormat[] {
  if (normalizeMermaid(source)) return ["mermaid"];
  if (
    isStandaloneSvg(source) ||
    /^\s*(?:(?:\x60{3,}|~{3,})mermaid\b|(?:flowchart|graph)\s+(?:TD|TB|BT|LR|RL)\b)/i.test(source)
  )
    return [];
  const lines = source.split(/\r?\n/).filter((line) => line.trim());
  const formats: StructureFormat[] = [];
  if (markdownHeadings(source).length > 0) formats.push("markdown");
  if (lines.length > 1 && lines.some((line) => /^\s/.test(line))) formats.push("tree");
  if (lines.some((line) => /(?:-->|-[^-]+->)/.test(line)) && isGraphText(source)) formats.push("graph");
  return formats;
}
