import { RecentFileManager } from "./RecentFileManager";
import { onOpenFile } from "../GlobalMenu";
import { URI } from "vscode-uri";
import { exists } from "@tauri-apps/plugin-fs";
import { toast } from "sonner";
import { Project } from "@/core/Project";
import { Camera } from "@/core/stage/Camera";
import { ConnectPoint } from "@/core/stage/stageObject/entity/ConnectPoint";
import { ExtensionEntity } from "@/core/stage/stageObject/entity/ExtensionEntity";
import { ImageNode } from "@/core/stage/stageObject/entity/ImageNode";
import { LatexNode } from "@/core/stage/stageObject/entity/LatexNode";
import { MediaNode } from "@/core/stage/stageObject/entity/MediaNode";
import { PenStroke } from "@/core/stage/stageObject/entity/PenStroke";
import { ReferenceBlockNode } from "@/core/stage/stageObject/entity/ReferenceBlockNode";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { SvgNode } from "@/core/stage/stageObject/entity/SvgNode";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { UrlNode } from "@/core/stage/stageObject/entity/UrlNode";
import type { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import i18next from "i18next";

interface DeepLinkParams {
  path: string;
  location?: { x: number; y: number };
  zoom?: number;
  target?: string;
  title?: string;
}

const handledUrls = new Set<string>();

export function isProjectGraphDeepLink(input: string) {
  return /^prg:(\/\/)?/i.test(input);
}

function buildProjectGraphUrl(params: DeepLinkParams) {
  const queryEntries: string[] = [];
  queryEntries.push(`path=${encodeReadableQueryValue(params.path)}`);
  if (params.target) {
    queryEntries.push(`target=${encodeReadableQueryValue(params.target)}`);
  }
  if (params.title) queryEntries.push(`title=${encodeURIComponent(params.title.toWellFormed())}`);
  if (params.location) {
    queryEntries.push(`location=${encodeReadableQueryValue(`${params.location.x},${params.location.y}`)}`);
  }
  if (params.zoom !== undefined) {
    queryEntries.push(`zoom=${encodeReadableQueryValue(String(params.zoom))}`);
  }
  return `prg://open?${queryEntries.join("&")}`;
}

function encodeReadableQueryValue(value: string) {
  let result = "";
  for (const char of value) {
    if (shouldEncodeQueryChar(char)) {
      result += encodeURIComponent(char);
    } else {
      result += char;
    }
  }
  return result;
}

function shouldEncodeQueryChar(char: string) {
  const charCode = char.charCodeAt(0);
  if (charCode <= 0x1f || charCode === 0x7f) return true;
  return /\s|[%&=+#?]/.test(char);
}

export function createCurrentFileDeepLink(project: Project) {
  return buildProjectGraphUrl({ path: project.uri.fsPath });
}

export function createCurrentViewDeepLink(project: Project) {
  return buildProjectGraphUrl({
    path: project.uri.fsPath,
    location: {
      x: project.camera.location.x,
      y: project.camera.location.y,
    },
    zoom: project.camera.currentScale,
  });
}

export function createSelectedEntityDeepLink(project: Project) {
  const selectedEntities = project.stageManager.getSelectedEntities();
  if (selectedEntities.length !== 1) return null;
  const [node] = selectedEntities;
  return buildProjectGraphUrl({
    path: project.uri.fsPath,
    target: node.uuid,
    title: getEntityLinkTitle(node).trim().split(/\r?\n/, 1)[0].slice(0, 256),
  });
}

function getEntityLinkTitle(node: Entity): string {
  const type = (key: string) => i18next.t(`clipboard:nodeLinkType.${key}`);
  if (node instanceof Section) return node.text.trim() || type("section");
  if (node instanceof TextNode) return node.text.trim() || type("text");
  if (node instanceof UrlNode) return node.title.trim() || type("link");
  if (node instanceof MediaNode) return node.title.trim() || type(node.mediaKind);
  if (node instanceof ReferenceBlockNode) return node.sectionName.trim() || node.fileName.trim() || type("reference");
  if (node instanceof ExtensionEntity) return node.typeName.trim() || type("node");
  if (node instanceof ConnectPoint) return type("point");
  if (node instanceof ImageNode) return type("image");
  if (node instanceof SvgNode) return type("svg");
  if (node instanceof LatexNode) return type("formula");
  if (node instanceof PenStroke) return type("stroke");
  return type("node");
}

async function normalizeFilePath(rawPath: string): Promise<string | null> {
  let path = rawPath;
  try {
    path = decodeURIComponent(path);
  } catch {
    // keep raw
  }

  path = path.replace(/[\\/]+$/, "");

  // Windows: /D:/path → D:/path
  if (/^\/[A-Za-z]:/.test(path)) {
    path = path.slice(1);
  }
  // Windows: missing colon D/path → D:/path
  const missingColon = /^([A-Za-z])\/(.*)$/;
  if (missingColon.test(path)) {
    const match = path.match(missingColon)!;
    path = match[1] + ":" + "/" + match[2];
  }

  if (!path) return null;

  // Absolute path: check existence
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) {
    if (await exists(path)) {
      return path;
    }
    return null;
  }

  // Relative/filename: search recent files
  const recentFiles = await RecentFileManager.getRecentFiles();
  const fileName = path.toLowerCase().endsWith(".prg") ? path : path + ".prg";
  for (const file of recentFiles) {
    const normalizedFsPath = file.uri.fsPath.toLowerCase().replaceAll("\\", "/");
    if (normalizedFsPath.endsWith("/" + fileName.toLowerCase())) {
      return file.uri.fsPath;
    }
  }
  return null;
}

function parseProjectGraphUrl(url: string): DeepLinkParams | null {
  if (!isProjectGraphDeepLink(url)) return null;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    const normalized = url.replace(/^prg:(?!\/\/)/i, "prg://");
    parsed = new URL(normalized);
  }

  const params = new URLSearchParams(parsed.search);
  const queryPath = params.get("path");
  const rawPath =
    queryPath ??
    (parsed.host
      ? parsed.pathname === "/" || parsed.pathname === ""
        ? parsed.host
        : parsed.host + parsed.pathname
      : parsed.pathname);
  const result: DeepLinkParams = { path: rawPath };

  const target = params.get("target");
  if (target) {
    result.target = target;
  }

  const locationStr = params.get("location");
  if (locationStr) {
    const parts = locationStr.split(",");
    if (parts.length === 2) {
      const x = parseFloat(parts[0]);
      const y = parseFloat(parts[1]);
      if (!isNaN(x) && !isNaN(y)) {
        result.location = { x, y };
      }
    }
  }

  const zoomStr = params.get("zoom");
  if (zoomStr) {
    const z = parseFloat(zoomStr);
    if (!isNaN(z)) {
      result.zoom = z;
    }
  }

  return result;
}

function applyCameraParams(project: Project, params: DeepLinkParams) {
  if (params.target) {
    const entity = project.stageManager.getEntities().find((e) => e.uuid === params.target);
    if (entity) {
      const rect = entity.collisionBox.getRectangle();
      project.camera.resetByRectangle(rect);
      return;
    }
    toast.warning("未找到 UUID 为 " + params.target + " 的实体");
    return;
  }

  if (params.location) {
    project.camera.location.x = params.location.x;
    project.camera.location.y = params.location.y;
    project.camera.targetLocationByScale.x = params.location.x;
    project.camera.targetLocationByScale.y = params.location.y;
  }

  if (params.zoom !== undefined) {
    const zoom = Camera.limitZoom(params.zoom, project.camera.currentScale);
    project.camera.currentScale = project.camera.targetScale = zoom;
  } else if (params.location && params.zoom === undefined) {
    project.camera.currentScale = 1;
    project.camera.targetScale = 1;
  }
}

export async function handleDeepLink(urls: string[], deduplicate = true) {
  for (const url of urls) {
    if (!isProjectGraphDeepLink(url)) continue;
    if (deduplicate && handledUrls.has(url)) continue;
    if (deduplicate) handledUrls.add(url);

    const params = parseProjectGraphUrl(url);
    if (!params) continue;

    if (!params.path) {
      // Just launch the app, no file to open
      continue;
    }

    const resolvedPath = await normalizeFilePath(params.path);
    if (!resolvedPath) {
      toast.error("文件不存在: " + params.path);
      continue;
    }

    const project = await onOpenFile(URI.file(resolvedPath), "DeepLink");
    if (project) {
      applyCameraParams(project, params);
    }
  }
}
