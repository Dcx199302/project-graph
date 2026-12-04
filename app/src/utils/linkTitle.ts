import type { LinkKind } from "@/core/service/dataManageService/copyEngine/stringValidTools";
import { fetch } from "@tauri-apps/plugin-http";
import i18next from "i18next";
import { PathString } from "./pathString";

type Link = { kind: LinkKind; target: string };

export function defaultLinkTitle(link: Link): string {
  if (link.kind === "file") {
    return PathString.getFileNameFromPath(link.target.replace(/[\\/]+$/, "")) || i18next.t("clipboard:openFile");
  }
  const url = new URL(link.target);
  if (link.kind === "web") return url.hostname.replace(/^www\./i, "");
  if (link.kind === "app") return url.protocol.slice(0, -1);
  return (
    url.searchParams.get("title")?.trim() ||
    PathString.getFileNameFromPath(url.searchParams.get("path") ?? "") ||
    i18next.t("clipboard:openLink")
  );
}

export async function resolveLinkTitle(link: Link, title?: string): Promise<string> {
  const label = title?.trim();
  if (label && label !== link.target) return label;
  if (link.kind === "web") {
    const url = new URL(link.target);
    url.hash = "";
    if (!url.username && !url.password) {
      // 标题缺失、超时或网页拒绝访问都用域名作为卡片标题。
      const pageTitle = await getWebPageTitle(url).catch(() => undefined);
      if (pageTitle) return pageTitle;
    }
  }
  return defaultLinkTitle(link);
}

async function getWebPageTitle(url: URL): Promise<string | undefined> {
  const response = await fetch(url, {
    credentials: "omit",
    headers: { Accept: "text/html,application/xhtml+xml" },
    signal: AbortSignal.timeout(4000),
    connectTimeout: 3000,
    maxRedirections: 5,
  });
  const type = response.headers.get("content-type") ?? "";
  if (!response.ok || (type && !/^(?:text\/html|application\/xhtml\+xml)\b/i.test(type))) {
    await response.body?.cancel();
    return;
  }
  const reader = response.body?.getReader();
  if (!reader) return;
  const charset = /charset\s*=\s*['"]?([\w-]+)/i.exec(type)?.[1];
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charset);
  } catch {
    decoder = new TextDecoder();
  }
  let html = "";
  try {
    let remaining = 128 * 1024;
    while (remaining > 0) {
      const { done, value } = await reader.read();
      if (done) break;
      html += decoder.decode(value.subarray(0, remaining), { stream: true });
      remaining -= value.byteLength;
      if (/<\/head\s*>/i.test(html)) break;
    }
    html += decoder.decode();
  } finally {
    await reader.cancel();
  }
  const template = document.createElement("template");
  template.innerHTML = html;
  const title =
    template.content.querySelector("title")?.textContent?.trim() ||
    template.content.querySelector('meta[property="og:title"]')?.getAttribute("content");
  return title?.replace(/\s+/g, " ").trim().slice(0, 512);
}
