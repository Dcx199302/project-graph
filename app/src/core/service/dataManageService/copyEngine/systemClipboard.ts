import { Settings } from "@/core/service/Settings";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { VirtualClipboard, type StageClipboardCopy } from "./VirtualClipboard";

const WEB_COPY_ID = "web application/x-project-graph-copy-id";

type ClipboardRepresentations = { text?: string; html?: string; uri?: string; image?: Blob; alternateImages?: Blob[] };
export type ExternalClipboard = { items: ClipboardRepresentations[]; files: (File | string)[]; warning?: string };

export async function writeStageClipboard(copy: StageClipboardCopy, text: string, png?: Blob) {
  if (isTauri()) {
    await invoke("write_stage_clipboard", png ? await png.arrayBuffer() : new TextEncoder().encode(text), {
      headers: { "x-project-graph-copy-id": copy.id, "x-project-graph-format": png ? "png" : "text" },
    });
  } else {
    const fallback: Record<string, Blob> = png
      ? { "image/png": png }
      : { "text/plain": new Blob([text], { type: "text/plain" }) };
    const marker = new Blob([copy.id], { type: "application/x-project-graph-copy-id" });
    await navigator.clipboard.write([new ClipboardItem({ ...fallback, [WEB_COPY_ID]: marker })]);
  }
  VirtualClipboard.replace(copy);
}

async function readWebClipboard(plain = false): Promise<ExternalClipboard & { copyId?: string }> {
  const clipboard = navigator.clipboard;
  if (!clipboard) throw new Error("Clipboard API unavailable");
  if (typeof clipboard.read !== "function") {
    return { items: [{ text: await clipboard.readText() }], files: [] };
  }
  try {
    const entries = await clipboard.read();
    const items: ClipboardRepresentations[] = [];
    let copyId: string | undefined;
    for (const entry of entries) {
      const read = async (type: string) =>
        entry.types.includes(type) ? (await entry.getType(type)).text() : undefined;
      const images = plain ? [] : entry.types.filter((type) => type.startsWith("image/"));
      images.sort((a, b) => Number(b === "image/svg+xml") - Number(a === "image/svg+xml"));
      const [image, ...alternateImages] = await Promise.all(images.map((type) => entry.getType(type)));
      items.push({
        text: await read("text/plain"),
        html: await read("text/html"),
        uri: await read("text/uri-list"),
        image,
        alternateImages,
      });
      copyId ??= await read(WEB_COPY_ID);
    }
    return { items, files: [], copyId };
  } catch (error) {
    if (!(error instanceof DOMException) || !["NotSupportedError", "NotFoundError"].includes(error.name)) throw error;
    return { items: [{ text: await clipboard.readText() }], files: [] };
  }
}

function selectClipboardCopy(
  id: string | null | undefined,
  copy = VirtualClipboard.copy,
): StageClipboardCopy | undefined {
  if (copy && id === copy.id) return copy;
  if (VirtualClipboard.copy === copy) VirtualClipboard.replace();
}

export function readPasteEvent(data: DataTransfer): ExternalClipboard {
  return {
    items: [{ text: data.getData("text/plain"), html: data.getData("text/html"), uri: data.getData("text/uri-list") }],
    files: Array.from(data.files),
  };
}

async function readNativeClipboard(plain: boolean, event?: ExternalClipboard): Promise<ExternalClipboard> {
  if (plain && event?.items[0]?.text) return { items: [{ text: event.items[0].text }], files: [] };
  const { text, html, uri, files } = await invoke<{
    text: string | null;
    html: string | null;
    uri: string | null;
    files: string[];
  }>("read_stage_clipboard");
  const item: ClipboardRepresentations = {
    text: text ?? event?.items[0]?.text,
    html: html ?? event?.items[0]?.html,
    uri: uri ?? event?.items[0]?.uri,
  };
  if (plain) return { items: [item], files: [] };
  if (files.length || event?.files.length) return { items: [item], files: files.length ? files : event!.files };
  try {
    const rgba = await invoke<ArrayBuffer>("read_stage_clipboard_image");
    if (rgba.byteLength > 8) {
      const dimensions = new DataView(rgba);
      const width = dimensions.getUint32(0, true);
      const height = dimensions.getUint32(4, true);
      if (width * height * 4 !== rgba.byteLength - 8) throw new Error("Invalid image data");
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas unavailable");
      context.putImageData(new ImageData(new Uint8ClampedArray(rgba, 8), width, height), 0, 0);
      item.image = await canvasToPng(canvas);
    }
  } catch (error) {
    if (!item.text && !item.uri && !item.html) throw error;
    return { items: [item], files, warning: "imageFallback" };
  }
  return { items: [item], files };
}

export async function readStageClipboard(
  plain: boolean,
  event?: ExternalClipboard,
): Promise<ExternalClipboard | StageClipboardCopy> {
  const native = isTauri();
  if (native && !plain && VirtualClipboard.copy) {
    const copy = VirtualClipboard.copy;
    const matching = selectClipboardCopy(await invoke<string | null>("read_stage_copy_id"), copy);
    if (matching) return matching;
  }
  const webPreferred = !native || Settings.clipboardPasteMode === "webview";
  if (webPreferred) {
    try {
      const formats = await readWebClipboard(plain);
      const matching = !plain && selectClipboardCopy(formats.copyId);
      if (matching) return matching;
      if (event?.files.length) return event;
      if (native && !plain && !formats.items.some((item) => item.image)) {
        const system = await readNativeClipboard(false, event).catch(() => undefined);
        if (system && (system.files.length || system.items.some((item) => item.image))) return system;
      }
      if (!native || formats.items.some((item) => item.image || item.text || item.html || item.uri)) return formats;
    } catch (error) {
      if (event) return event;
      if (!native) throw error;
    }
  }
  return readNativeClipboard(plain, event).catch((error: unknown) => {
    if (event && (event.files.length || event.items.some((item) => item.text || item.html || item.uri))) return event;
    throw error;
  });
}

export async function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("PNG encoding failed"))), "image/png");
  });
}
