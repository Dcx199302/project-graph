import { Settings } from "@/core/service/Settings";
import { prepareImageBlobForImport, type PreparedImageBlob } from "../imageUtils";
import { canvasToPng } from "./systemClipboard";

export async function imageAsClipboardPng(blob: Blob): Promise<Blob> {
  if (blob.type === "image/png") return blob;
  const image = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.drawImage(image, 0, 0);
    return await canvasToPng(canvas);
  } finally {
    image.close();
  }
}

export async function prepareClipboardImage(blob: Blob): Promise<PreparedImageBlob> {
  const prepared = await prepareImageBlobForImport(blob);
  if (prepared.blob.type === "image/gif") {
    return { ...prepared, blob: await imageAsClipboardPng(prepared.blob) };
  }
  return prepared;
}

export async function prepareClipboardSvg(source: string): Promise<PreparedImageBlob & { scale: number }> {
  const doc = new DOMParser().parseFromString(source, "image/svg+xml");
  if (!doc.documentElement.namespaceURI) doc.documentElement.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  const blob = new Blob([new XMLSerializer().serializeToString(doc.documentElement)], { type: "image/svg+xml" });
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height) throw new Error("SVG dimensions unavailable");
    const max = Settings.resizePastedImages ? Settings.maxPastedImageSize : Number.POSITIVE_INFINITY;
    const scale = Math.min(1, max / Math.max(width, height));
    return { blob, width: width * scale, height: height * scale, scale };
  } finally {
    URL.revokeObjectURL(url);
  }
}
