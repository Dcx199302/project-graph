import { Project, service } from "@/core/Project";
import { Renderer } from "@/core/render/canvas2d/renderer";
import { MouseLocation } from "@/core/service/controlService/MouseLocation";
import { Settings } from "@/core/service/Settings";
import { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import { ConnectableEntity } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import type { StageObject } from "@/core/stage/stageObject/abstract/StageObject";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { ImageNode } from "@/core/stage/stageObject/entity/ImageNode";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { SvgNode } from "@/core/stage/stageObject/entity/SvgNode";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { UrlNode } from "@/core/stage/stageObject/entity/UrlNode";
import { DetailsManager } from "@/core/stage/stageObject/tools/entityDetailsManager";
import { activeResourceTabAtom, activeTabAtom, store } from "@/state";
import { Serialized } from "@/types/node";
import { Direction } from "@/types/directions";
import { resolveLinkTitle } from "@/utils/linkTitle";
import { Color, ProgressNumber, Vector } from "@graphif/data-structures";
import { deserialize, serialize } from "@graphif/serializer";
import { Rectangle } from "@graphif/shapes";
import { readFile } from "@tauri-apps/plugin-fs";
import i18next from "i18next";
import { isEqual } from "lodash";
import mime from "mime";
import { toast } from "sonner";
import { RectangleNoteReversedEffect } from "../../feedbackService/effectEngine/concrete/RectangleNoteReversedEffect";
import type { PreparedImageBlob } from "../imageUtils";
import { imageAsClipboardPng, prepareClipboardImage, prepareClipboardSvg } from "./copyEngineImage";
import {
  detectTextFormat,
  importPasteStructure,
  linkNodeFromPaste,
  textNodeFromPaste,
  type PasteTextFormat,
} from "./copyEngineText";
import { CopyEngineUtils } from "./copyEngineUtils";
import { isSafeSvg, parseClipboardLink, structureFormats, type StructureFormat } from "./stringValidTools";
import { readStageClipboard, writeStageClipboard, type ExternalClipboard } from "./systemClipboard";
import { finishCut, VirtualClipboard, type StageClipboardCopy } from "./VirtualClipboard";

type PasteMode = "smart" | "text" | "origin" | StructureFormat;
type PreparedPaste = {
  format: PasteTextFormat | "image";
  text?: string;
  originalText?: string;
  title?: string;
  customLinkTitle?: boolean;
  image?: PreparedImageBlob & { scale?: number };
  warning?: string;
};

export type PasteAdjustment = {
  location: Vector;
  choices: PasteTextFormat[];
  apply: (format: PasteTextFormat) => void;
};
type PastePlacement = { location: Vector; section?: Section };
type PasteContext = { source?: ConnectableEntity; scale: number };

let clipboardWrites = Promise.resolve();
let cutCancellation = 0;

@service("copyEngine")
export class CopyEngine {
  private disposed = false;
  private operations = Promise.resolve();
  private previous?: { location: Vector; section?: Section; key: string; offset: number };
  private adjustmentTimer?: ReturnType<typeof setTimeout>;

  constructor(private readonly project: Project) {
    project.on("stage-commit", this.onStageCommit);
    project.on("stage-restored", this.onStageRestored);
  }

  dispose() {
    this.disposed = true;
    this.cancelOwnCut();
    this.project.off("stage-commit", this.onStageCommit);
    this.project.off("stage-restored", this.onStageRestored);
    clearTimeout(this.adjustmentTimer);
  }

  private dismissAdjustment = () => {
    clearTimeout(this.adjustmentTimer);
    this.project.emit("paste-adjustment", undefined);
  };

  private onStageCommit = () => {
    this.dismissAdjustment();
    const roots = this.pendingCutRoots;
    if (!roots.length) return;
    const stage = new Set(this.project.stage);
    if (!roots.every((entity) => stage.has(entity))) this.cancelOwnCut();
  };

  private onStageRestored = () => {
    this.cancelOwnCut();
    this.dismissAdjustment();
  };

  get canPaste() {
    return !this.disposed && !this.project.closing && !Settings.viewerMode && !Settings.isClassroomMode;
  }

  pointerLocation(): Vector {
    const { element } = this.project.canvas;
    const rect = element.getBoundingClientRect();
    const { clientX, clientY } = MouseLocation;
    if (rect.width && rect.height && document.elementFromPoint(clientX, clientY) === element) {
      return this.project.renderer.transformView2World(this.project.canvas.clientToView(clientX, clientY));
    }
    return this.project.camera.location.clone();
  }

  get canCut() {
    return this.canPaste && this.cutSelection().length > 0;
  }

  copy() {
    return this.copySelection(false);
  }

  cut() {
    return this.copySelection(true);
  }

  cancelCut() {
    cutCancellation++;
    if (VirtualClipboard.copy) finishCut(VirtualClipboard.copy);
  }

  private cancelOwnCut() {
    const copy = VirtualClipboard.copy;
    if (copy?.cut && copy.cut !== "finished" && copy.cut.source === this.project) finishCut(copy);
  }

  get pendingCutRoots(): readonly Entity[] {
    const cut = VirtualClipboard.copy?.cut;
    return cut && cut !== "finished" && cut.source === this.project ? cut.roots : [];
  }

  private canCutEntity(entity: Entity) {
    return (
      !this.project.sectionMethods.isObjectBeLockedBySection(entity) &&
      !(entity instanceof ImageNode && entity.isBackground)
    );
  }

  private cutSelection() {
    const { stageManager, sectionMethods } = this.project;
    return stageManager
      .getSelectedEntities()
      .filter(
        (entity) =>
          this.canCutEntity(entity) &&
          (!(entity instanceof Section) ||
            sectionMethods
              .getAllEntitiesInSelectedSectionsOrEntities([entity])
              .every((child) => this.canCutEntity(child))),
      );
  }

  private async copySelection(cut: boolean) {
    if (cut && !this.canPaste) return;
    const entities = cut ? this.cutSelection() : this.project.stageManager.getSelectedEntities();
    if (!entities.length) return;
    const objects = CopyEngineUtils.getAllStageObjectFromEntities(this.project, entities);
    const content: StageClipboardCopy = {
      id: crypto.randomUUID(),
      stageObjects: structuredClone(serialize(objects)),
      attachments: CopyEngineUtils.collectAttachmentFromStageObjects(this.project, objects),
      cut: cut ? "finished" : undefined,
    };
    const cutEntities = cut ? objects.filter((object): object is Entity => object instanceof Entity) : [];
    const cutRoots = cut ? this.rootEntities(cutEntities) : [];
    const cancellation = cutCancellation;
    const bounds = cut ? undefined : this.bounds(entities);
    const labels = entities
      .map((entity) =>
        entity instanceof TextNode || entity instanceof Section
          ? entity.text
          : entity instanceof UrlNode
            ? entity.url
            : "",
      )
      .filter(Boolean);
    const image =
      entities.length === 1 && entities[0] instanceof ImageNode
        ? this.project.attachments.get(entities[0].attachmentId)
        : undefined;
    const copy = clipboardWrites.then(async () => {
      await writeStageClipboard(
        content,
        labels.join("\n\n") || i18next.t("clipboard:graphObjects", { count: entities.length }),
        image ? await imageAsClipboardPng(image) : undefined,
      );
      if (cut && this.canPaste && cancellation === cutCancellation) {
        if (this.canMoveCut(content, cutEntities)) {
          content.cut = { source: this.project, entities: cutEntities, roots: cutRoots };
          this.project.loop();
        } else {
          this.report("cutChanged");
        }
      }
    });
    clipboardWrites = copy.catch(() => undefined);
    try {
      await copy;
    } catch (error) {
      this.report(cut ? "cutFailed" : "copyFailed", error);
      return;
    }
    if (bounds && !this.disposed)
      this.project.effects.addEffect(new RectangleNoteReversedEffect(new ProgressNumber(0, 100), bounds, Color.Green));
  }

  private canMoveCut(copy: StageClipboardCopy, entities: Entity[]) {
    if (!this.canPaste) return false;
    const stage = new Set(this.project.stage);
    if (!entities.every((entity) => stage.has(entity) && this.canCutEntity(entity))) return false;
    const objects = CopyEngineUtils.getAllStageObjectFromEntities(this.project, entities);
    return (
      isEqual(serialize(objects), copy.stageObjects) &&
      [...copy.attachments].every(([id, blob]) => this.project.attachments.get(id) === blob)
    );
  }

  private removeCutObjects(entities: Entity[]) {
    // 分组和后代一同剪切，避免删除展开的分组时把子节点重新挂到画布上。
    for (const entity of entities) {
      if (entity instanceof Section) entity.children = [];
    }
    this.project.stageManager.deleteEntities(entities);
  }

  private pasteGraph(copy: StageClipboardCopy, location?: Vector) {
    const cut = copy.cut;
    if (cut === "finished") return;
    if (cut) {
      const source = cut.source.copyEngine;
      if (!source.canMoveCut(copy, cut.entities)) {
        finishCut(copy);
        this.report("cutChanged");
        return;
      }
      if (source === this) {
        this.moveCutInPlace(cut.roots, location, new Set(cut.entities));
        finishCut(copy);
        return;
      }
      const missingAttachment = cut.entities.some((entity) => {
        const id = CopyEngineUtils.attachmentIdOf(entity);
        return !!id && !copy.attachments.has(id);
      });
      if (missingAttachment) {
        this.report("cutMissingAttachment");
        return;
      }
    }

    const placement =
      location && (cut ? { location, section: this.pasteSection(location) } : this.repeatPlacement(location, copy.id));
    const pasted = this.commit(() => this.restore(copy), placement);
    if (cut && pasted.length) {
      finishCut(copy);
      cut.source.copyEngine.removeCutObjects(cut.entities);
    }
  }

  private moveCutInPlace(roots: Entity[], location: Vector | undefined, moving: ReadonlySet<Entity>) {
    const { stageManager, sectionInOutManager, historyManager } = this.project;
    stageManager.clearSelectAll();
    if (location) {
      const target = this.pasteSection(location, moving);
      this.moveRoots(roots, location);
      for (const entity of roots) {
        if (target) sectionInOutManager.attachEntityToSection(entity, target);
        else if (entity.parentSection) sectionInOutManager.entityDropParent(entity);
      }
      stageManager.updateReferences();
      historyManager.recordStep();
    }
    for (const entity of roots) entity.isSelected = true;
  }

  paste(mode: PasteMode = "smart", location = this.pointerLocation(), event?: ExternalClipboard) {
    if (!this.canPaste) return;
    this.dismissAdjustment();
    const selected = this.project.stageManager.getSelectedEntities();
    const source = selected.length === 1 && selected[0] instanceof ConnectableEntity ? selected[0] : undefined;
    const scale = 1 / Math.max(0.01, this.project.camera.currentScale);
    // 立即发起读取，保留系统剪贴板权限与触发粘贴时的内容。舞台提交仍按触发顺序执行。
    const clipboard = clipboardWrites.then(() => readStageClipboard(mode !== "smart" && mode !== "origin", event));
    const read = clipboard.then(
      (content) => ({ content }),
      (error: unknown) => ({ error }),
    );
    this.operations = this.operations
      .then(async () => {
        const result = await read;
        if ("error" in result) throw result.error;
        if (!this.isActive()) return;
        const { content } = result;
        if ("stageObjects" in content) {
          if (mode === "smart" || mode === "origin") {
            this.pasteGraph(content, mode === "origin" ? undefined : location);
          }
          return;
        }
        if (mode === "origin") {
          this.report("originRequiresGraph");
          return;
        }
        const entries = await this.prepare(content, mode);
        if (!this.isActive()) return;
        if (entries.length === 0) {
          this.report(mode !== "smart" ? "noText" : (content.warning ?? "empty"));
          return;
        }
        const anchor = this.canConnectPasteTo(source) ? source : undefined;
        const context = { source: anchor, scale };
        const placement = this.repeatPlacement(
          location,
          JSON.stringify([
            anchor?.uuid,
            entries.map(({ format, text, originalText, image }) => [
              format,
              text,
              originalText,
              image?.width,
              image?.height,
              image?.blob.size,
            ]),
          ]),
        );
        const targets: ConnectableEntity[] = [];
        const pasted = this.commit(
          () => this.addEntries(entries, placement.location, context, targets),
          placement,
          [],
          { source: anchor, targets, scale },
        );
        const warning = entries.find((entry) => entry.warning)?.warning ?? content.warning;
        if (warning) this.report(warning);
        if (mode === "smart" && entries.length === 1 && entries[0].text && pasted.length)
          this.offerAdjustment(entries[0], pasted, placement, context);
      })
      .catch((error: unknown) => this.report("pasteFailed", error));
    return this.operations;
  }

  getConversions(node: TextNode): StructureFormat[] {
    return structureFormats(this.nodeSource(node));
  }

  convert(node: TextNode, format: StructureFormat) {
    if (!this.canPaste || !this.project.stage.includes(node)) return;
    const text = this.nodeSource(node);
    if (!structureFormats(text).includes(format)) return;
    const rect = node.rectangle;
    const anchor = new Vector(rect.right + 40, rect.top);
    try {
      this.commit(() => this.addEntries([{ format, text }], anchor), {
        location: anchor,
        section: this.pasteSection(anchor),
      });
    } catch (error) {
      this.report("pasteFailed", error);
    }
  }

  private nodeSource(node: TextNode) {
    if (!node.details.length) return node.text;
    const first = node.details[0];
    if (node.details.length === 1 && first.type === "p" && first.children.length === 1) {
      const raw = first.children[0].text;
      if (typeof raw === "string" && raw.length > 3000 && raw.trimStart().startsWith(node.text)) return raw;
    }
    const details = DetailsManager.detailsToMarkdown(node.details).trim();
    return details.startsWith(node.text) || detectTextFormat(details, !this.project.isDraft) === "mermaid"
      ? details
      : [node.text, details].filter(Boolean).join("\n\n");
  }

  private isActive() {
    return (
      this.canPaste &&
      store.get(activeResourceTabAtom) === this.project &&
      (store.get(activeTabAtom) === this.project || this.project.keyboardOnlyEngine.isOpenning())
    );
  }

  private canConnectPasteTo(node?: ConnectableEntity): node is ConnectableEntity {
    return (
      !!node &&
      this.project.stage.includes(node) &&
      !node.isHiddenBySectionCollapse &&
      !this.project.sectionMethods.isObjectBeLockedBySection(node)
    );
  }

  private report(key: string, error?: unknown) {
    const message = i18next.t("clipboard:" + key);
    if (error !== undefined) toast.error(message, { description: String(error) });
    else toast.warning(message);
  }

  private repeatPlacement(location: Vector, key: string): PastePlacement {
    const previous = this.previous;
    const repeated = previous?.key === key && previous.location.distance(location) < 1;
    const offset = repeated ? previous.offset + 1 : 0;
    const section = repeated ? previous.section : this.pasteSection(location);
    this.previous = { key, location, section, offset };
    return {
      location: location.add(Vector.same((offset * 24) / Math.max(0.01, this.project.camera.currentScale))),
      section,
    };
  }

  private pasteSection(location: Vector, excluded?: ReadonlySet<Entity>): Section | undefined {
    for (const section of this.project.sectionMethods.getSectionsByInnerLocation(location)) {
      for (let target: Section | null = section; target; target = target.parentSection) {
        if (
          !excluded?.has(target) &&
          !target.locked &&
          !target.nearestLockedAncestorSection &&
          !target.isCollapsed &&
          !target.isHiddenBySectionCollapse
        )
          return target;
      }
    }
  }

  private async prepare(content: ExternalClipboard, mode: Exclude<PasteMode, "origin">): Promise<PreparedPaste[]> {
    if (mode === "smart" && content.files.length) {
      const files = await Promise.all(content.files.map((file) => this.prepareFile(file)));
      if (files.some((file) => file.format !== "text" || file.text)) return files;
    }
    const entries: PreparedPaste[] = [];
    for (const item of content.items) {
      const metadata = item.html ? this.htmlContent(item.html) : undefined;
      const source = item.text?.trim()
        ? item.text
        : (item.uri?.split(/\r?\n/).find((line) => line.trim() && !line.startsWith("#")) ?? metadata?.text);
      if (mode !== "smart") {
        if (!source?.trim()) continue;
        if (mode === "text" || mode === "tree" || mode === "graph" || structureFormats(source).includes(mode)) {
          return [{ format: mode, text: source }];
        }
        return [{ format: "text", text: source, warning: "unsupportedStructure" }];
      }
      const before = entries.length;
      let warning: string | undefined;
      let imageSource: string | undefined;
      for (const image of [item.image, ...(item.alternateImages ?? [])]) {
        if (!image) continue;
        if (image.type === "image/svg+xml") {
          imageSource = await image.text();
          if (!isSafeSvg(imageSource)) {
            warning = "svgFallback";
            continue;
          }
        }
        try {
          entries.push(
            imageSource && image.type === "image/svg+xml"
              ? { format: "svg", image: await prepareClipboardSvg(imageSource), text: imageSource }
              : {
                  format: "image",
                  image: await prepareClipboardImage(image),
                  text: source,
                  warning: image.type === "image/gif" ? "firstFrame" : undefined,
                },
          );
          warning = undefined;
          break;
        } catch {
          warning = image.type === "image/svg+xml" ? "svgFallback" : "imageFallback";
        }
      }
      if (entries.length !== before) continue;
      const text =
        metadata?.link && (!source || source.trim() === metadata.text.trim() || source.trim() === metadata.link)
          ? metadata.link
          : source || imageSource;
      if (!text?.trim()) {
        if (warning) content.warning = warning;
        continue;
      }
      const format = detectTextFormat(text, !this.project.isDraft);
      if (format === "svg") {
        try {
          entries.push({ format, text, image: await prepareClipboardSvg(text) });
        } catch {
          entries.push({ format: "text", text, warning: "svgFallback" });
        }
      } else {
        const link = format === "link" ? parseClipboardLink(text, !this.project.isDraft) : undefined;
        const suppliedTitle = (link?.title || (metadata?.link === text ? metadata.title : undefined))?.trim();
        entries.push({
          format,
          text,
          originalText: item.text || undefined,
          title: link ? await resolveLinkTitle(link, suppliedTitle) : undefined,
          customLinkTitle: link && !!suppliedTitle && suppliedTitle !== link.target,
          warning: warning ?? (/^\s*(?:<\?xml[^>]*\?>\s*)?<svg[\s/>]/i.test(text) ? "svgFallback" : undefined),
        });
      }
    }
    return entries;
  }

  private htmlContent(html: string) {
    const template = document.createElement("template");
    template.innerHTML = html;
    const root = template.content.querySelector("body") ?? template.content;
    root.querySelectorAll("script, style, title").forEach((node) => node.remove());
    root.querySelectorAll("br").forEach((node) => node.replaceWith("\n"));
    root.querySelectorAll("p, div, li, pre, h1, h2, h3, h4, h5, h6").forEach((node) => node.after("\n"));
    const text = root.textContent?.trim() ?? "";
    const links = root.querySelectorAll("a[href]");
    const title = links[0]?.textContent?.trim();
    const link = links.length === 1 && text === title ? (links[0].getAttribute("href") ?? undefined) : undefined;
    return { text, title, link };
  }

  private async prepareFile(file: File | string): Promise<PreparedPaste> {
    const name = typeof file === "string" ? file : file.name;
    const type = (typeof file === "string" ? undefined : file.type) || mime.getType(name) || "";
    if (!type.startsWith("image/")) {
      return typeof file === "string"
        ? { format: "link", text: file }
        : { format: "text", text: name, warning: "unsupportedFile" };
    }
    try {
      const blob =
        typeof file === "string"
          ? new Blob([new Uint8Array(await readFile(file))], { type })
          : new Blob([file], { type });
      if (type === "image/svg+xml") {
        const text = await blob.text();
        if (!isSafeSvg(text)) return { format: "text", text, warning: "svgFallback" };
        try {
          return { format: "svg", text, image: await prepareClipboardSvg(text) };
        } catch {
          return { format: "text", text, warning: "svgFallback" };
        }
      }
      return {
        format: "image",
        image: await prepareClipboardImage(blob),
        title: name,
        warning: type === "image/gif" ? "firstFrame" : undefined,
      };
    } catch {
      return {
        format: typeof file === "string" ? "link" : "text",
        text: name,
        warning: type === "image/svg+xml" ? "svgFallback" : "imageFallback",
      };
    }
  }

  private restore(copy: StageClipboardCopy) {
    const data = JSON.stringify(copy.stageObjects);
    const ids = new Map([...copy.attachments.keys()].map((id) => [id, crypto.randomUUID()]));
    for (const [oldId, attachment] of copy.attachments) {
      this.project.addAttachment(attachment, ids.get(oldId));
    }
    // 反序列化时图片节点立即加载附件，先改附件 ID 再构造节点。
    const snapshot: unknown = JSON.parse(data, (key, value) =>
      key === "attachmentId" ? (ids.get(value) ?? value) : value,
    );
    const objects: StageObject[] = deserialize(snapshot, this.project);
    for (const object of objects) object.uuid = crypto.randomUUID();
    this.project.stage.push(...objects);
  }

  private addEntries(
    entries: PreparedPaste[],
    location: Vector,
    context?: PasteContext,
    targets?: ConnectableEntity[],
  ) {
    const source = context?.source;
    const sourceBounds = source?.collisionBox.getRectangle();
    const scale =
      source instanceof TextNode
        ? source.getFontSize() / Renderer.FONT_SIZE
        : source instanceof UrlNode
          ? source.cardScale
          : (context?.scale ?? 1);
    let y = location.y;
    for (const entry of entries) {
      const origin = new Vector(location.x, y);
      const { format, text = "", image } = entry;
      if (image) {
        const attachmentId = this.project.addAttachment(image.blob);
        const dimensions = new Vector(image.width, image.height);
        const nativeScale = image.scale ?? 1;
        const sourceExtent = sourceBounds && Math.max(sourceBounds.width, sourceBounds.height);
        const factor = sourceExtent ? sourceExtent / Math.max(image.width, image.height) : scale;
        const imageScale = format === "svg" ? nativeScale * factor : Math.min(10, Math.max(0.1, factor));
        const size = dimensions.multiply(imageScale / nativeScale);
        const collisionBox = new CollisionBox([new Rectangle(origin, size)]);
        const node =
          format === "svg"
            ? new SvgNode(this.project, { attachmentId, collisionBox, scale: imageScale })
            : new ImageNode(this.project, { attachmentId, collisionBox, scale: imageScale });
        this.project.stageManager.add(node, true);
        targets?.push(node);
        if (node instanceof ImageNode && Settings.wrapImageInGroup) {
          const section = Section.fromEntities(this.project, [node]);
          section.text = "";
          this.project.stageManager.add(section, true);
        }
        y += size.y + 24 * scale;
      } else if (format === "text" || format === "richText" || format === "link") {
        const node =
          (format === "link" && linkNodeFromPaste(this.project, text, origin, entry.title, scale)) ||
          textNodeFromPaste(this.project, text, origin, format === "richText", scale);
        if (node instanceof UrlNode && entry.customLinkTitle !== undefined) node.customTitle = entry.customLinkTitle;
        this.project.stageManager.add(node, true);
        targets?.push(node);
        y += node.collisionBox.getRectangle().height + 24 * scale;
      } else if (format !== "svg" && format !== "image") {
        const before = this.project.stage.length;
        if (!importPasteStructure(this.project, text, format, origin)) this.report("unsupportedStructure");
        if (this.project.stage.length === before) {
          this.project.stageManager.add(textNodeFromPaste(this.project, text, origin), true);
        }
        const entities = this.project.stage
          .slice(before)
          .filter((object): object is Entity => object instanceof Entity);
        y = this.bounds(entities).bottom + 24;
      }
    }
  }

  private bounds(entities: Entity[]) {
    return Rectangle.getBoundingRectangle(entities.map((entity) => entity.collisionBox.getRectangle()));
  }

  private rootEntities(entities: Entity[]) {
    const members = new Set(entities);
    return entities.filter((entity) => !entity.parentSection || !members.has(entity.parentSection));
  }

  private moveRoots(roots: Entity[], location: Vector) {
    const delta = location.subtract(this.bounds(roots).leftTop);
    this.project.sectionMoveDepth++;
    try {
      for (const entity of roots) entity.move(delta);
    } finally {
      this.project.sectionMoveDepth--;
    }
  }

  private commit(
    add: () => void,
    placement?: PastePlacement,
    replace: StageObject[] = [],
    connect?: PasteContext & { targets: ConnectableEntity[] },
  ): StageObject[] {
    const stage = this.project.stage;
    const before = stage.length;
    const attachments = new Set(this.project.attachments.keys());
    let pasted: StageObject[] = [];
    this.project.historyManager.batch(() => {
      try {
        add();
      } catch (error) {
        for (const object of stage.splice(before)) this.disposeObject(object);
        for (const id of this.project.attachments.keys()) {
          if (!attachments.has(id)) this.project.attachments.delete(id);
        }
        this.project.stageManager.updateReferences();
        throw error;
      }
      pasted = stage.slice(before);
      if (!pasted.length) return;
      if (replace.length) {
        const removed = new Set(replace);
        for (const object of replace) {
          if (object instanceof Entity && object.parentSection && !removed.has(object.parentSection)) {
            this.project.sectionInOutManager.entityDropParent(object, false);
          }
          this.disposeObject(object);
        }
        for (let index = before - 1; index >= 0; index--) {
          if (removed.has(stage[index])) stage.splice(index, 1);
        }
      }
      this.project.stageManager.clearSelectAll();
      this.project.stageManager.updateReferences();
      const entities = pasted.filter((object): object is Entity => object instanceof Entity);
      const roots = this.rootEntities(entities);
      const source = connect?.source;
      if (placement && roots.length) {
        let location = placement.location;
        if (source && connect.targets.length) {
          const bounds = this.bounds(roots);
          if (source.collisionBox.getRectangle().isCollideWith(new Rectangle(location, bounds.size))) {
            location = this.project.nodeAdder.findDirectionalNodeLocation(
              source,
              Direction.Right,
              bounds.size,
              48 * connect.scale,
              this.project.graphMethods.getOutgoingEdges(source),
            );
          }
        }
        this.moveRoots(roots, location);
        const target = placement.section;
        if (
          target &&
          stage.includes(target) &&
          !target.locked &&
          !target.nearestLockedAncestorSection &&
          !target.isCollapsed &&
          !target.isHiddenBySectionCollapse
        ) {
          this.project.sectionInOutManager.goInSection(roots, target);
        }
      }
      if (source) {
        const beforeConnections = stage.length;
        for (const target of connect.targets) this.project.nodeConnector.connectConnectableEntity(source, target);
        pasted.push(...stage.slice(beforeConnections));
      }
      for (const entity of roots) entity.isSelected = true;
      this.project.historyManager.recordStep();
    });
    if (pasted.length) this.project.loop();
    return pasted;
  }

  private disposeObject(object: StageObject) {
    void Promise.resolve(object.dispose?.()).catch((error) => this.report("pasteFailed", error));
  }

  private offerAdjustment(
    entry: PreparedPaste,
    pasted: StageObject[],
    placement: PastePlacement,
    context: PasteContext,
  ) {
    if (entry.format === "link") return;
    const text = entry.originalText ?? entry.text!;
    const format = detectTextFormat(text, !this.project.isDraft);
    const choices = new Set<PasteTextFormat>(["text", format, ...structureFormats(text)]);
    if (choices.has("svg") && !entry.image) choices.delete("svg");
    if (entry.format !== "image") choices.delete(entry.format);
    if (!choices.size) return;

    const revision = this.project.historyManager.commitRevision;
    const adjustment: PasteAdjustment = {
      location: placement.location,
      choices: [...choices],
      apply: async (next) => {
        const canApply = () =>
          this.isActive() &&
          revision === this.project.historyManager.commitRevision &&
          pasted.every((object) => this.project.stage.includes(object));
        if (!canApply()) return;
        this.dismissAdjustment();
        try {
          const link = next === "link" ? parseClipboardLink(text, !this.project.isDraft) : undefined;
          const title = link ? await resolveLinkTitle(link, link.title) : undefined;
          if (!canApply()) return;
          const targets: ConnectableEntity[] = [];
          this.commit(
            () =>
              this.addEntries(
                [{ format: next, text, title, image: next === "svg" ? entry.image : undefined }],
                placement.location,
                context,
                targets,
              ),
            placement,
            pasted,
            { ...context, targets },
          );
        } catch (error) {
          this.report("pasteFailed", error);
        }
      },
    };
    this.project.emit("paste-adjustment", adjustment);
    this.adjustmentTimer = setTimeout(this.dismissAdjustment, 8000);
  }
}

export function getRectangleFromSerializedEntities(serializedEntities: Serialized.Entity[]): Rectangle {
  const rectangles = [];
  for (const node of serializedEntities) {
    if (
      Serialized.isTextNode(node) ||
      Serialized.isSection(node) ||
      Serialized.isImageNode(node) ||
      Serialized.isUrlNode(node) ||
      Serialized.isPortalNode(node) ||
      Serialized.isSvgNode(node)
    ) {
      // 比较常规的矩形
      rectangles.push(new Rectangle(new Vector(...node.location), new Vector(...node.size)));
    }
    if (node.type === "core:connect_point") {
      rectangles.push(new Rectangle(new Vector(...node.location), new Vector(1, 1)));
    } else if (node.type === "core:pen_stroke") {
      // rectangles.push(new Rectangle(new Vector(...node.location), new Vector(1, 1)));
      // TODO: 画笔粘贴板矩形暂时不考虑
    }
  }
  return Rectangle.getBoundingRectangle(rectangles);
}
