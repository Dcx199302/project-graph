import {
  ContextMenuContent as Content,
  ContextMenuGroup as Group,
  ContextMenuItem as Item,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub as Sub,
  ContextMenuSubContent as SubContent,
  ContextMenuSubTrigger as SubTrigger,
} from "@/components/ui/context-menu";
import type { Project } from "@/core/Project";
import { KeyBindsUI } from "@/core/service/controlService/shortcutKeysEngine/KeyBindsUI";
import { allKeyBinds } from "@/core/service/controlService/shortcutKeysEngine/shortcutKeysRegister";
import { ColorManager } from "@/core/service/feedbackService/ColorManager";
import { Settings } from "@/core/service/Settings";
import { Edge } from "@/core/stage/stageObject/association/Edge";
import { MultiTargetUndirectedEdge } from "@/core/stage/stageObject/association/MutiTargetUndirectedEdge";
import { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import type { StageObject } from "@/core/stage/stageObject/abstract/StageObject";
import { ImageNode } from "@/core/stage/stageObject/entity/ImageNode";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { SvgNode } from "@/core/stage/stageObject/entity/SvgNode";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { UrlNode } from "@/core/stage/stageObject/entity/UrlNode";
import { StageObjectColorManager } from "@/core/stage/stageManager/concreteMethods/StageObjectColorManager";
import { parseLink } from "@/core/service/dataManageService/copyEngine/stringValidTools";
import ColorPaletteWindow from "@/sub/ColorPaletteWindow";
import { Color, type Vector } from "@graphif/data-structures";
import type { LucideProps } from "lucide-react";
import * as LucideIcons from "lucide-react";
import { Fragment, type ComponentType, type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

// 简化色盘：红绿各有低饱和度行 + 高饱和度行，其余色系各4个 + 黑白灰
const SIMPLE_PALETTE: Color[] = [
  // 红（低饱和度，亮→暗）
  new Color(235, 205, 205),
  new Color(200, 145, 145),
  new Color(155, 85, 85),
  new Color(100, 45, 45),
  // 红（高饱和度，亮→暗）
  new Color(240, 160, 155),
  new Color(210, 80, 75),
  new Color(150, 35, 30),
  new Color(47, 14, 15),
  // 橙
  new Color(235, 215, 195),
  new Color(210, 170, 130),
  new Color(165, 120, 80),
  new Color(110, 75, 45),
  // 黄
  new Color(235, 230, 190),
  new Color(210, 200, 120),
  new Color(165, 150, 60),
  new Color(110, 95, 30),
  // 绿（低饱和度，亮→暗）
  new Color(200, 225, 200),
  new Color(135, 185, 135),
  new Color(80, 140, 80),
  new Color(40, 85, 40),
  // 绿（高饱和度，亮→暗）
  new Color(155, 220, 140),
  new Color(90, 165, 75),
  new Color(65, 101, 57),
  new Color(30, 55, 25),
  // 青
  new Color(195, 225, 225),
  new Color(120, 180, 180),
  new Color(65, 130, 130),
  new Color(30, 80, 80),
  // 蓝
  new Color(200, 210, 235),
  new Color(130, 150, 200),
  new Color(70, 95, 160),
  new Color(35, 50, 105),
  // 紫
  new Color(220, 205, 235),
  new Color(170, 140, 205),
  new Color(115, 80, 160),
  new Color(65, 40, 105),
  // 消色
  new Color(255, 255, 255),
  new Color(180, 180, 180),
  new Color(90, 90, 90),
  new Color(0, 0, 0),
];

type MenuItem = (typeof Settings)["contextMenuConfig"][number];
type MenuContext = {
  selected: StageObject[];
  editable: StageObject[];
  canPaste: boolean;
};

export function isContextActionVisible(id: string, { selected, editable, canPaste }: MenuContext): boolean {
  const single = selected.length === 1 ? selected[0] : undefined;
  const canEdit = canPaste && editable.length === selected.length;
  switch (id) {
    case "paste":
    case "pastePlainText":
    case "createTextNodeFromMouseLocation":
    case "createConnectPointFromMouseLocation":
      return canPaste && selected.length === 0;
    case "editCanvasText":
    case "convertCanvasText":
      return canEdit && single instanceof TextNode;
    case "editEntityDetails":
      return canEdit && single instanceof TextNode;
    case "openCanvasLink":
    case "copyCanvasLink":
      return single instanceof UrlNode;
    case "editUrlNodeLink":
      return canEdit && single instanceof UrlNode;
    case "exportSelectedEntityPrgDeepLink":
      return single instanceof Entity;
    case "copyCanvasAsset":
    case "saveCanvasAsset":
      return single instanceof ImageNode || single instanceof SvgNode;
    case "folderSection":
    case "toggleSectionLock":
      return canPaste && single instanceof Section && !single.nearestLockedAncestorSection;
    case "copy":
      return selected.some((object) => object instanceof Entity);
    case "cut":
      return canPaste && editable.some((object) => object instanceof Entity);
    case "deleteSelectedStageObjects":
      return canPaste && editable.length > 0;
    case "changeColor":
      return canEdit && selected.some(StageObjectColorManager.canSetColor);
    case "packEntityToSection":
      return canEdit && selected.length > 0 && selected.every((object) => object instanceof Entity);
    case "pen-stroke-color":
      return canPaste && selected.length === 0 && Settings.mouseLeftMode === "draw";
    default:
      if (id.startsWith("setSelectedEdge"))
        return canEdit && selected.length > 0 && selected.every((object) => object instanceof Edge);
      if (id.startsWith("setMTUEdgeArrow"))
        return (
          canEdit && selected.length > 0 && selected.every((object) => object instanceof MultiTargetUndirectedEdge)
        );
      return canEdit;
  }
}

function ColorSwatch({
  color,
  apply,
  preview,
}: {
  color: Color;
  apply: (color: Color) => void;
  preview?: (color: Color) => () => void;
}) {
  const restore = useRef<() => void>(undefined);
  useEffect(() => () => restore.current?.(), []);
  const clearPreview = () => {
    restore.current?.();
    restore.current = undefined;
  };

  return (
    <Item
      aria-label={color.toHexStringWithoutAlpha()}
      onPointerEnter={() => {
        if (preview && Settings.colorPanelMouseEnterPreview) restore.current = preview(color);
      }}
      onPointerLeave={clearPreview}
      onSelect={() => {
        clearPreview();
        apply(color);
      }}
      className="size-5 p-0 outline-offset-1 focus:outline-2"
      style={{ backgroundColor: color.toString() }}
    />
  );
}

function CustomColorItem({
  label,
  initialColor,
  apply,
}: {
  label: string;
  initialColor: Color;
  apply: (color: Color) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="relative">
      <Item
        onSelect={(event) => {
          event.preventDefault();
          input.current?.click();
        }}
      >
        <LucideIcons.Pipette />
        {label}
      </Item>
      <input
        ref={input}
        type="color"
        tabIndex={-1}
        aria-label={label}
        defaultValue={initialColor.toHexStringWithoutAlpha()}
        className="pointer-events-none absolute bottom-1 left-2 size-5 opacity-0"
        onChange={(event) => apply(Color.fromHex(event.currentTarget.value))}
      />
    </div>
  );
}

export default function MyContextMenuContent({ project, location }: { project: Project; location: Vector }) {
  const { t } = useTranslation(["contextMenu", "keyBinds", "clipboard"]);
  const [config] = Settings.use("contextMenuConfig");
  const [customColors, setCustomColors] = useState<Color[]>([]);
  useEffect(() => {
    const update = () => {
      void ColorManager.getUserEntityFillColors().then(setCustomColors);
    };
    update();
    return ColorManager.subscribe(update);
  }, []);

  const selected = project.stageManager.getSelectedStageObjects();
  const editable = selected.filter((object) => !project.sectionMethods.isObjectBeLockedBySection(object));
  const single = selected.length === 1 ? selected[0] : undefined;
  const context = { selected, editable, canPaste: project.copyEngine.canPaste };
  const bindingFor = (id: string) => KeyBindsUI.getUIKeyBind(id) ?? allKeyBinds.find((item) => item.id === id);
  const title = (id: string, label?: string) =>
    label || t(id, { defaultValue: t("keyBinds:" + id + ".title", { defaultValue: id }) });
  const icon = (id: string, name?: string) => {
    const Icon = name
      ? (LucideIcons as unknown as Record<string, ComponentType<LucideProps>>)[name]
      : bindingFor(id)?.icon;
    return Icon ? <Icon /> : undefined;
  };
  const run = (id: string) => {
    if (id === "paste" || id === "pastePlainText")
      project.copyEngine.paste(id === "paste" ? "smart" : "text", location);
    else if (id === "createTextNodeFromMouseLocation") {
      project.camera.stopImmediately();
      project.controllerUtils.addTextNodeByLocation(location, true, true);
    } else if (KeyBindsUI.getUIKeyBind(id)) void KeyBindsUI.execute(id, project, "menu");
    else void bindingFor(id)?.onPress(project, "toolbar");
  };

  const renderPalette = (item: MenuItem, pen: boolean) => {
    const setColor = (color: Color) => {
      if (pen) {
        Settings.autoFillPenStrokeColor = color.toArray();
        Settings.autoFillPenStrokeColorEnable = true;
      } else {
        project.stageObjectColorManager.setSelectedStageObjectColor(color);
      }
    };
    const preview = pen
      ? undefined
      : (color: Color) => project.stageObjectColorManager.previewSelectedStageObjectColor(color);
    const initialColor = pen
      ? new Color(...Settings.autoFillPenStrokeColor)
      : (selected.find(StageObjectColorManager.canSetColor)?.color ?? Color.Transparent);
    return (
      <Sub key={item.id}>
        <SubTrigger>
          {icon(item.id, item.icon)}
          {title(item.id, item.label)}
        </SubTrigger>
        <SubContent>
          <Item onSelect={() => setColor(Color.Transparent)}>{t("resetColor")}</Item>
          <div className="grid grid-cols-8 gap-1 p-1">
            {[...customColors, ...SIMPLE_PALETTE].map((color, index) => (
              <ColorSwatch key={index} color={color} apply={setColor} preview={preview} />
            ))}
          </div>
          <CustomColorItem label={t("customColor")} initialColor={initialColor} apply={setColor} />
          {!pen && (
            <Item onSelect={() => run("setSelectedStageObjectSpecialTransparentColor")}>
              {t("forceTransparentColor")}
            </Item>
          )}
          {!pen && <Item onSelect={() => ColorPaletteWindow.open()}>{t("clipboard:openFavorites")}</Item>}
        </SubContent>
      </Sub>
    );
  };

  const renderItem = (item: MenuItem, compact = false): ReactNode => {
    if (!item.visible && item.visible !== undefined) return null;
    if (item.type === "separator") return <ContextMenuSeparator key={item.id} />;
    if (item.children) {
      if (item.type === "group" && item.layout) {
        const grid = item.layout === "grid";
        const actions = item.children.map((child) => (child.type === "separator" ? null : renderItem(child, true)));
        if (!actions.some(Boolean)) return null;
        return (
          <Group
            key={item.id}
            className={grid ? "grid gap-1 p-1" : "flex gap-1 p-1"}
            style={grid ? { gridTemplateColumns: `repeat(${item.cols || 3}, minmax(0, 1fr))` } : undefined}
          >
            {item.children.map((child, index) =>
              grid && child.type === "separator" && child.visible !== false ? <span key={child.id} /> : actions[index],
            )}
          </Group>
        );
      }
      const children = renderItems(item.children);
      if (!children.length) return null;
      if (item.type === "group") return <Fragment key={item.id}>{children}</Fragment>;
      return (
        <Sub key={item.id}>
          <SubTrigger>
            {icon(item.id, item.icon)}
            {title(item.id, item.label)}
          </SubTrigger>
          <SubContent>{children}</SubContent>
        </Sub>
      );
    }
    if (!isContextActionVisible(item.id, context)) return null;
    if (item.type === "setColorForSelected" || item.type === "setPenStrokeColor") {
      return renderPalette(item, item.type === "setPenStrokeColor");
    }
    if (item.id === "convertCanvasText" && single instanceof TextNode) {
      const options = project.copyEngine.getConversions(single);
      if (!options.length) return null;
      return (
        <Sub key={item.id}>
          <SubTrigger>
            {icon(item.id, item.icon)}
            {title(item.id, item.label)}
          </SubTrigger>
          <SubContent>
            {options.map((format) => (
              <Item key={format} onSelect={() => project.copyEngine.convert(single, format)}>
                {t("clipboard:format." + format)}
              </Item>
            ))}
          </SubContent>
        </Sub>
      );
    }
    const binding = bindingFor(item.id);
    if (!binding?.onPress || (binding.toolbarWhen ?? binding.when)(project) === false) return null;
    let label = item.label;
    if (!label && single instanceof Section) {
      if (item.id === "folderSection") label = t(single.isCollapsed ? "clipboard:expand" : "clipboard:collapse");
      if (item.id === "toggleSectionLock") label = t(single.locked ? "clipboard:unlock" : "clipboard:lock");
      if (item.id === "packEntityToSection") label = t("ungroupSection");
    }
    if (!label && item.id === "copyCanvasAsset")
      label = t(single instanceof SvgNode ? "clipboard:copySvg" : "clipboard:copyImage");
    if (!label && item.id === "openCanvasLink" && single instanceof UrlNode) {
      const kind = parseLink(single.url, !project.isDraft)?.kind;
      label = t(kind === "file" ? "clipboard:openFile" : kind === "app" ? "clipboard:openApp" : "clipboard:openLink");
    }
    const shortcut = KeyBindsUI.getUIKeyBind(item.id);
    const itemIcon = icon(item.id, item.icon);
    const itemTitle = title(item.id, label);
    const iconOnly = compact && !!itemIcon;
    return (
      <Item
        key={item.id}
        onSelect={() => run(item.id)}
        aria-label={iconOnly ? itemTitle : undefined}
        title={iconOnly ? itemTitle : undefined}
        className={iconOnly ? "size-7 justify-center p-0" : undefined}
        variant={item.id === "deleteSelectedStageObjects" ? "destructive" : "default"}
      >
        {itemIcon}
        {!iconOnly && itemTitle}
        {!iconOnly && shortcut?.isEnabled && shortcut.key && <ContextMenuShortcut>{shortcut.key}</ContextMenuShortcut>}
      </Item>
    );
  };

  function renderItems(items: MenuItem[]) {
    const rendered: ReactNode[] = [];
    let separator: ReactNode = null;
    for (const item of items) {
      const node = renderItem(item);
      if (!node) continue;
      if (item.type === "separator") {
        if (rendered.length) separator = node;
      } else {
        if (separator) rendered.push(separator);
        separator = null;
        rendered.push(node);
      }
    }
    return rendered;
  }

  return <Content>{renderItems(config)}</Content>;
}
