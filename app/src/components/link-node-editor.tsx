import { Input } from "@/components/ui/input";
import type { Project } from "@/core/Project";
import { parseLink } from "@/core/service/dataManageService/copyEngine/stringValidTools";
import { UrlNode } from "@/core/stage/stageObject/entity/UrlNode";
import { resolveFontFamily } from "@/utils/font";
import { defaultLinkTitle, resolveLinkTitle } from "@/utils/linkTitle";
import { colorInvert } from "@graphif/data-structures";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

const pendingTitles = new WeakMap<UrlNode, symbol>();

export function LinkNodeEditor({ project }: { project: Project }) {
  const [edit, setEdit] = useState<{ node: UrlNode; focusAddress: boolean; id: number }>();
  const serial = useRef(0);
  const close = useCallback(() => setEdit(undefined), []);
  useEffect(() => {
    const open = (node: UrlNode, focusAddress: boolean) => {
      setEdit({ node, focusAddress, id: ++serial.current });
    };
    project.on("edit-link-node", open);
    project.on("stage-restored", close);
    return () => {
      project.off("edit-link-node", open);
      project.off("stage-restored", close);
    };
  }, [close, project]);

  if (!edit) return null;
  return (
    <LinkNodeEdit key={edit.id} project={project} node={edit.node} focusAddress={edit.focusAddress} close={close} />
  );
}

function LinkNodeEdit({
  project,
  node,
  focusAddress,
  close,
}: {
  project: Project;
  node: UrlNode;
  focusAddress: boolean;
  close: () => void;
}) {
  const [initialTitle] = useState(() => node.displayTitle);
  const [title, setTitle] = useState(initialTitle);
  const [address, setAddress] = useState(node.url);
  const [invalidAddress, setInvalidAddress] = useState(false);
  const addressErrorId = useId();
  const editor = useRef<HTMLDivElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const addressInput = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  const { t } = useTranslation("contextMenu");

  useLayoutEffect(() => {
    node.isEditingTitle = true;
    project.loop();
    let frame: number;
    const position = () => {
      if (!project.stage.includes(node) || node.isHiddenBySectionCollapse) {
        close();
        return;
      }
      const { renderer, canvas, camera } = project;
      const toClient = (point: typeof node.rectangle.location) =>
        canvas.viewToClient(renderer.transformWorld2View(point));
      const topLeft = toClient(node.rectangle.leftTop);
      const bottomRight = toClient(node.rectangle.rightBottom);
      const scale = camera.currentScale * canvas.viewToClientScale().x;
      const bounds = canvas.element.getBoundingClientRect();
      const root = editor.current;
      if (root) {
        root.style.left = `${topLeft.x}px`;
        root.style.top = `${topLeft.y}px`;
        root.style.width = `${bottomRight.x - topLeft.x}px`;
        root.style.height = `${bottomRight.y - topLeft.y}px`;
        root.style.setProperty("--link-node-padding", `${node.padding * scale}px`);
        root.style.setProperty("--link-node-icon", `${node.iconRectangle.width * scale}px`);
        root.style.setProperty("--link-node-font", `${node.titleSize * scale}px`);
      }
      const panel = addressInput.current;
      if (panel) {
        const width = Math.max(0, Math.min(Math.max(bottomRight.x - topLeft.x, 300), 480, bounds.width - 16));
        const left = Math.max(bounds.left + 8, Math.min(topLeft.x, bounds.right - width - 8));
        const below = bottomRight.y + 8;
        const top =
          below + panel.offsetHeight <= bounds.bottom
            ? below
            : Math.max(bounds.top + 8, topLeft.y - panel.offsetHeight - 8);
        panel.style.width = `${width}px`;
        panel.style.left = `${left}px`;
        panel.style.top = `${top}px`;
      }
      frame = requestAnimationFrame(position);
    };
    position();
    const focusFrame = requestAnimationFrame(() => {
      const input = focusAddress ? addressInput.current : titleInput.current;
      input?.focus({ preventScroll: true });
      if (!focusAddress) input?.select();
    });
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(focusFrame);
      node.isEditingTitle = false;
      project.loop();
    };
  }, [focusAddress, close, node, project]);

  const save = useCallback(async () => {
    if (finished.current) return;
    const link = parseLink(address, !project.isDraft);
    if (address.trim() !== node.url.trim() && !link) {
      setInvalidAddress(true);
      return;
    }
    finished.current = true;
    close();
    if (project.closing || !project.stage.includes(node)) return;
    const originalTitle = node.title;
    const nextInput = title.trim();
    const changedTitle = nextInput !== initialTitle.trim();
    const oldLink = parseLink(node.url, !project.isDraft);
    const changedAddress = !!link && link.target !== oldLink?.target;
    const custom = changedTitle
      ? !!nextInput
      : (node.customTitle ??
        (!!oldLink &&
          !!originalTitle &&
          originalTitle !== defaultLinkTitle(oldLink) &&
          (oldLink.kind !== "web" || originalTitle !== new URL(oldLink.target).hostname)));
    const retryTitle =
      focusAddress &&
      !custom &&
      link?.kind === "web" &&
      !pendingTitles.has(node) &&
      (node.displayTitle === defaultLinkTitle(link) || node.displayTitle === new URL(link.target).hostname);
    if (!changedTitle && !changedAddress && !retryTitle) return;

    pendingTitles.delete(node);
    if (changedTitle || changedAddress) {
      if (changedAddress) node.url = link.target;
      node.customTitle = custom;
      const nextTitle = custom ? (changedTitle ? nextInput : originalTitle) : link ? defaultLinkTitle(link) : nextInput;
      node.rename(nextTitle);
      project.historyManager.recordStep();
      project.loop();
    }
    if (custom || link?.kind !== "web") return;

    const request = Symbol();
    pendingTitles.set(node, request);
    const savedAddress = node.url;
    const savedTitle = node.title;
    try {
      const resolvedTitle = await resolveLinkTitle(link);
      if (
        pendingTitles.get(node) !== request ||
        project.closing ||
        !project.stage.includes(node) ||
        node.url !== savedAddress ||
        node.title !== savedTitle ||
        node.customTitle ||
        resolvedTitle === node.displayTitle
      ) {
        return;
      }
      node.customTitle = false;
      node.rename(resolvedTitle);
      project.historyManager.recordStep();
      project.loop();
    } finally {
      if (pendingTitles.get(node) === request) pendingTitles.delete(node);
    }
  }, [address, close, focusAddress, initialTitle, node, project, title]);

  useEffect(() => {
    const handleOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !editor.current?.contains(event.target)) void save();
    };
    document.addEventListener("pointerdown", handleOutside, { capture: true });
    return () => document.removeEventListener("pointerdown", handleOutside, { capture: true });
  }, [save]);

  const style = project.stageStyleManager.currentStyle;
  const textColor = colorInvert(node.color.a === 1 ? node.color : style.Background);
  return (
    <div
      ref={editor}
      data-link-node-editor=""
      className="pointer-events-none fixed z-40"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) void save();
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || (event.key !== "Escape" && event.key !== "Enter")) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Escape") {
          finished.current = true;
          close();
        } else {
          void save();
        }
      }}
    >
      <div
        className="pointer-events-auto absolute inset-y-0 flex min-w-0 items-center"
        style={{
          left: "var(--link-node-padding)",
          right: "calc(var(--link-node-padding) * 2 + var(--link-node-icon))",
        }}
      >
        <input
          ref={titleInput}
          aria-label={t("linkNodeTitle")}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          className="min-w-0 flex-1 appearance-none border-0 bg-transparent p-0 outline-none"
          style={{
            color: textColor.toString(),
            fontFamily: resolveFontFamily(undefined, UrlNode.titleWeight),
            fontSize: "var(--link-node-font)",
            fontWeight: UrlNode.titleWeight,
          }}
        />
      </div>
      <Input
        ref={addressInput}
        aria-label={t("linkNodeAddress")}
        aria-invalid={invalidAddress || undefined}
        aria-describedby={invalidAddress ? addressErrorId : undefined}
        placeholder={t("linkNodeAddress")}
        title={invalidAddress ? t("invalidLinkNodeAddress") : undefined}
        value={address}
        className="bg-popover text-popover-foreground pointer-events-auto fixed shadow-md"
        onChange={(event) => {
          setAddress(event.target.value);
          setInvalidAddress(false);
        }}
      />
      {invalidAddress && (
        <span id={addressErrorId} className="sr-only" role="alert">
          {t("invalidLinkNodeAddress")}
        </span>
      )}
    </div>
  );
}
