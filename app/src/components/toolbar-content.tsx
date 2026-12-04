import type { Project } from "@/core/Project";
import { KeyBindsUI, type KeyBindIcon } from "@/core/service/controlService/shortcutKeysEngine/KeyBindsUI";
import { allKeyBinds } from "@/core/service/controlService/shortcutKeysEngine/shortcutKeysRegister";
import { ColorManager } from "@/core/service/feedbackService/ColorManager";
import { Settings } from "@/core/service/Settings";
import type { DiagramLayout } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import { TabWorkspace } from "@/core/TabWorkspace";
import { activeTabAtom, isClassroomModeAtom, store } from "@/state";
import { cn } from "@/utils/cn";
import { formatKeyBindSequenceToString } from "@/utils/keyDisplay";
import { isMac } from "@/utils/platform";
import { Color } from "@graphif/data-structures";
import i18next from "i18next";
import { useAtomValue } from "jotai";
import {
  AlignHorizontalJustifyCenter,
  ArrowDownToLine,
  ArrowRightLeft,
  ArrowRightToLine,
  Blend,
  Brush,
  ChevronDown,
  Command,
  createLucideIcon,
  DiamondMinus,
  DiamondPlus,
  Ellipsis,
  FishSymbol,
  Hand,
  LayoutGrid,
  ListTree,
  Minus,
  MousePointer,
  Network,
  Plus,
  Waypoints,
} from "lucide-react";
import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "./ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/collapsible";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Separator } from "./ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

const mouseModes = [
  { mode: "selectAndMove", Icon: MousePointer, keyBindId: undefined },
  { mode: "drag", Icon: Hand, keyBindId: "toggleMouseDragMode" },
  { mode: "draw", Icon: Brush, keyBindId: "checkoutLeftMouseToDrawing" },
] as const;

const verticalSeparator = "|";
const alignRows = [
  [
    "alignTop",
    "alignBottom",
    "alignLeft",
    "alignRight",
    "alignCenterHorizontal",
    "alignCenterVertical",
    verticalSeparator,
    "arrangeSelectedVertical",
    "arrangeSelectedHorizontal",
  ],
] as const;
const layoutRows = [["layoutToSquare", "layoutToSquareVertical", "rectangleLayout"]] as const;
const diagramRows = [
  ["fishboneLayout", "bilateralMindMapLayout"],
  ["organizationChartLayout", "logicChartRightLayout", "logicChartLeftLayout"],
] as const;
const diagramActions = new Map<string, { layout: DiagramLayout; Icon: KeyBindIcon; iconClass?: string }>([
  ["fishboneLayout", { layout: "fishbone", Icon: FishSymbol }],
  ["bilateralMindMapLayout", { layout: "bilateralMindMap", Icon: Waypoints }],
  ["organizationChartLayout", { layout: "organizationChart", Icon: Network }],
  ["logicChartRightLayout", { layout: "logicChartRight", Icon: ListTree }],
  ["logicChartLeftLayout", { layout: "logicChartLeft", Icon: ListTree, iconClass: "-scale-x-100" }],
]);

const modifierMenus = {
  Alt: { category: "align", modifier: "altKey", badge: isMac ? "⌥" : "Alt", rows: alignRows },
  Control: { category: "layout", modifier: "ctrlKey", badge: isMac ? "⌃" : "Ctrl", rows: layoutRows },
} as const;
const modifierMenuList = Object.values(modifierMenus).map((menu) => ({
  ...menu,
  actions: menu.rows[0].filter((id) => id !== verticalSeparator),
}));
const actionShortcuts = new Map<string, { badge: string; digit: string }>(
  modifierMenuList.flatMap(({ badge, actions }) =>
    actions.map((id, index) => [id, { badge, digit: String(index + 1) }] as const),
  ),
);

const pasteStructureRow = [
  "generateNodeTreeByText",
  "generateNodeTreeByMarkdown",
  "generateNodeMermaidByText",
  "generateNodeGraphByText",
] as const;
const categories = [
  {
    id: "create",
    Icon: Plus,
    rows: [
      ["createTextNodeFromCameraLocation", "openLogicNodePanel"],
      [
        "createTextNodeFromSelectedTop",
        "createTextNodeFromSelectedRight",
        "createTextNodeFromSelectedLeft",
        "createTextNodeFromSelectedDown",
      ],
      ["generateNodeTreeWithDeepMode", "generateNodeTreeWithBroadMode", "generateNodeTreeWithDeepModeEditEdge"],
      pasteStructureRow,
    ],
  },
  {
    id: "align",
    Icon: AlignHorizontalJustifyCenter,
    rows: [...alignRows, ["alignHorizontalSpaceBetween", "alignVerticalSpaceBetween"]],
  },
  {
    id: "layout",
    Icon: LayoutGrid,
    rows: [
      [...layoutRows[0], "weightedTreeLayout"],
      ["layoutToTightSquare", "layoutToTightSquareDeep", "tidyTreeLayout", "dagGraphAdjust"],
      ...diagramRows,
    ],
  },
  {
    id: "connect",
    Icon: Waypoints,
    rows: [
      [
        "connectAllSelectedEntities",
        "connectLeftToRight",
        "connectTopToBottom",
        "createUndirectedEdgeFromEntities",
        "createMTUEdgeConvex",
      ],
      ["reverseEdges", "setSelectedEdgesToSolid", "setSelectedEdgesToDashed", "setSelectedEdgesToDouble"],
      [
        "setSelectedEdgesArrowDefault",
        "setSelectedEdgesArrowHollowTriangle",
        "setSelectedEdgesArrowFilledTriangle",
        "setSelectedEdgesArrowHollowDiamond",
        "setSelectedEdgesArrowFilledDiamond",
      ],
    ],
  },
] as const;

const fontSizeRow = [
  "increaseFontSizeAndSpacing",
  "decreaseFontSizeAndSpacing",
  verticalSeparator,
  "increaseFontSize",
  "decreaseFontSize",
];
const actionsUsingActiveProject = new Set<string>(["toggleCommandPalette", "openLogicNodePanel", ...pasteStructureRow]);
const moreRows = [
  ["undo", "redo", "deleteSelectedStageObjects"],
  ["textNodeToSection", "unpackEntityFromSection", "folderSection", "toggleSectionLock", "createTwinTextNode"],
  fontSizeRow,
  ["adjustSelectedTextNodeWidthMin", "adjustSelectedTextNodeWidthAverage", "adjustSelectedTextNodeWidthMax"],
  ["splitTextNodes", "mergeTextNodes", "toggleCommandPalette"],
] as const;
const editSections = [...categories, { id: "more", Icon: Ellipsis, rows: moreRows }] as const;
const directActionRows = [["jumpToSelectedEntities", "packEntityToSection"]] as const;
const toolbarShortcutHints = {
  actionIds: new Set<string>([
    ...mouseModes.flatMap(({ keyBindId }) => (keyBindId ? [keyBindId] : [])),
    ...categories.flatMap(({ rows }) => rows.flat()),
    ...moreRows.flat(),
    ...directActionRows.flat(),
  ]),
  numberedKeys: new Set(
    modifierMenuList.flatMap(({ modifier, actions }) =>
      actions.map((_, index) => `${modifier === "altKey" ? "A" : "C"}-${index + 1}`),
    ),
  ),
};

/*!
 * 这两个图标来自 lucide-static v1.78.0，当前 lucide-react 版本尚未提供。
 * @license ISC License
 * Copyright (c) 2026 Lucide Icons and Contributors
 *
 * Permission to use, copy, modify, and/or distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
 * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
 * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
 * ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
 * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
 * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
 * OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 */
const LayoutArrowDown = createLucideIcon("LayoutArrowDown", [
  ["rect", { width: "7", height: "7", x: "3", y: "3", rx: "1", key: "upper-node" }],
  ["rect", { width: "7", height: "7", x: "3", y: "14", rx: "1", key: "lower-node" }],
  ["path", { d: "M18 3v18", key: "arrow-line" }],
  ["path", { d: "m21 18-3 3-3-3", key: "arrow-tip" }],
]);
const LayoutArrowRight = createLucideIcon("LayoutArrowRight", [
  ["rect", { width: "7", height: "7", x: "3", y: "3", rx: "1", key: "left-node" }],
  ["rect", { width: "7", height: "7", x: "14", y: "3", rx: "1", key: "right-node" }],
  ["path", { d: "M3 18h18", key: "arrow-line" }],
  ["path", { d: "m18 21 3-3-3-3", key: "arrow-tip" }],
]);

const toolbarIcons: Record<string, KeyBindIcon> = {
  weightedTreeLayout: ListTree,
  connectAllSelectedEntities: ArrowRightLeft,
  connectLeftToRight: ArrowRightToLine,
  connectTopToBottom: ArrowDownToLine,
  arrangeSelectedVertical: LayoutArrowDown,
  arrangeSelectedHorizontal: LayoutArrowRight,
  increaseFontSizeAndSpacing: DiamondPlus,
  decreaseFontSizeAndSpacing: DiamondMinus,
  increaseFontSize: Plus,
  decreaseFontSize: Minus,
};

type ActionRows = readonly (readonly string[])[];
const CanvasOverlay = createContext<HTMLDivElement | null>(null);
const cornerShortcutClassName =
  "bg-popover text-popover-foreground pointer-events-none absolute right-px bottom-0.5 max-w-[calc(100%-2px)] truncate rounded-xs px-0.5 font-mono text-[9px]/[12px]";

function stopCanvasKeys(event: ReactKeyboardEvent) {
  if (!event.altKey && !event.ctrlKey && !event.metaKey && [" ", "Enter", "Tab"].includes(event.key)) {
    event.stopPropagation();
  }
}

function runToolbarAction(id: string, project: Project) {
  if (actionsUsingActiveProject.has(id) && store.get(activeTabAtom) !== project) TabWorkspace.focus(project.id);
  project.controller.resetCountdownTimer();
  if (id === "weightedTreeLayout") {
    if (!project.layoutManager.layoutSelectedWeightedTree()) {
      toast.warning(i18next.t("canvasToolbar:layoutError.noWeightedTree"));
    }
    project.loop();
    return;
  }
  const diagram = diagramActions.get(id);
  if (diagram) {
    const { layout } = diagram;
    const active = project.layoutManager.isSelectedDiagram(layout);
    const applied = active
      ? project.layoutManager.cancelSelectedDiagram(layout)
      : project.layoutManager.layoutSelectedDiagram(layout);
    if (!applied) {
      toast.warning(
        i18next.t(
          layout === "fishbone" ? "canvasToolbar:layoutError.noFishbone" : "canvasToolbar:layoutError.noDirectedTree",
        ),
      );
    }
    project.loop();
    return;
  }
  project.loop();
  void KeyBindsUI.execute(id, project, "toolbar");
}

function formatToolbarActionShortcut(id: string, key: string) {
  const isFontSizeAction = fontSizeRow.includes(id);
  return formatKeyBindSequenceToString(
    isFontSizeAction ? key.replace(/=$/, "+") : key,
    isFontSizeAction && isMac ? "" : "+",
    ", ",
  );
}

export default function ToolbarContent({ project }: { project: Project }) {
  const isClassroomMode = useAtomValue(isClassroomModeAtom);
  const [viewerMode] = Settings.use("viewerMode");
  return isClassroomMode || viewerMode ? null : <CanvasTools project={project} />;
}

export function CanvasEditPanel({ project }: { project: Project }) {
  const { t } = useTranslation(["canvasToolbar", "canvasTabs"]);

  return (
    <div className="flex h-full min-h-0 flex-col" onKeyDown={stopCanvasKeys} onKeyUp={stopCanvasKeys}>
      <h2 className="border-border flex h-11 shrink-0 items-center border-b px-3.5 text-sm font-semibold">
        {t("canvasTabs:editCanvas")}
      </h2>
      <div
        className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-3 pb-3"
        onWheel={(event) => event.stopPropagation()}
      >
        {editSections.map(({ id, Icon, rows }) => (
          <Collapsible key={id} defaultOpen={id !== "more"} className="border-border border-b py-2 last:border-b-0">
            <CollapsibleTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="group/section h-8 w-full justify-start px-1.5 font-semibold"
                aria-label={t(id)}
              >
                <Icon data-icon="inline-start" className="text-muted-foreground" />
                <span className="flex-1 text-start">{t(id)}</span>
                <ChevronDown className="text-muted-foreground -rotate-90 transition-transform group-data-[state=open]/section:rotate-0" />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent
              animate={false}
              role="group"
              aria-label={t(id)}
              data-canvas-edit-section={id}
              className="pt-2 pb-1"
            >
              <ToolbarActions
                rows={rows}
                project={project}
                inPanel
                showActionDescription={id === "more"}
                onRun={(action) => runToolbarAction(action, project)}
              />
            </CollapsibleContent>
          </Collapsible>
        ))}
      </div>
    </div>
  );
}

function CanvasTools({ project }: { project: Project }) {
  const { t } = useTranslation("canvasToolbar");
  const activeTab = useAtomValue(activeTabAtom);
  const [mouseMode] = Settings.use("mouseLeftMode");
  const modeBindings = KeyBindsUI.use((binding) => mouseModes.some(({ keyBindId }) => keyBindId === binding.id));
  const areaRef = useRef<HTMLDivElement>(null);
  const [heldModifier, setHeldModifier] = useState<keyof typeof modifierMenus | null>(null);
  const [shortcutVersion, setShortcutVersion] = useState(0);
  const [tabBarHeight, setTabBarHeight] = useState(0);

  useLayoutEffect(() => {
    const area = areaRef.current!;
    const tabBar = area
      .closest("[data-pg-tab-group-id]")
      ?.querySelector<HTMLElement>(":scope > [data-pg-canvas-tab-bar]");
    const measure = () => setTabBarHeight(tabBar?.offsetHeight ?? 0);
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    observer.observe(area);
    if (tabBar) observer.observe(tabBar);
    measure();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => project.keyBindHintEngine?.registerToolbarShortcuts(toolbarShortcutHints), [project]);

  useEffect(() => {
    if (activeTab !== project) {
      setHeldModifier(null);
      return;
    }

    const openModifierMenu = (event: KeyboardEvent) => {
      if (
        (event.key !== "Alt" && event.key !== "Control") ||
        event.repeat ||
        event.isComposing ||
        (event.key === "Alt" ? event.ctrlKey : event.altKey) ||
        event.metaKey ||
        event.shiftKey ||
        !KeyBindsUI.shouldProcessKeyboardEvent()
      ) {
        return;
      }

      setHeldModifier(event.key);
    };
    const closeModifierMenu = () => setHeldModifier(null);
    const releaseModifier = (event: KeyboardEvent) => {
      if (event.key === "Alt" || event.key === "Control") {
        setHeldModifier((held) => (held === event.key && !event[modifierMenus[held].modifier] ? null : held));
      }
    };
    const unregister = KeyBindsUI.registerInputInterceptor({
      onInput: (event) => {
        if (
          !(event instanceof KeyboardEvent) ||
          event.altKey === event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          store.get(activeTabAtom) !== project
        ) {
          return false;
        }

        const menu = modifierMenuList.find(({ modifier }) => event[modifier]);
        // macOS 的 Option＋数字会产生符号，按数字键的物理位置匹配。
        const digit = /^(?:Digit|Numpad)([1-8])$/.exec(event.code)?.[1] ?? event.key;
        if (!menu || !/^[1-8]$/.test(digit)) return false;
        const id = menu.actions[Number(digit) - 1];
        if (!id) return false;
        event.preventDefault();
        if (!event.repeat) {
          runToolbarAction(id, project);
          if (menu.category === "layout") setShortcutVersion((version) => version + 1);
        }
        return true;
      },
    });

    window.addEventListener("keydown", openModifierMenu);
    window.addEventListener("keyup", releaseModifier);
    window.addEventListener("blur", closeModifierMenu);
    return () => {
      unregister();
      window.removeEventListener("keydown", openModifierMenu);
      window.removeEventListener("keyup", releaseModifier);
      window.removeEventListener("blur", closeModifierMenu);
    };
  }, [activeTab, project]);

  const preview = activeTab === project && heldModifier ? modifierMenus[heldModifier] : null;
  const previewCategory = preview && categories.find(({ id }) => id === preview.category);

  return (
    <CanvasOverlay.Provider value={areaRef.current}>
      <div
        className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center gap-1.5"
        style={{ paddingTop: Math.max(tabBarHeight + 8, 40) }}
        ref={areaRef}
        onKeyDown={stopCanvasKeys}
        onKeyUp={stopCanvasKeys}
      >
        <div
          role="toolbar"
          aria-label={t("title")}
          className="bg-popover text-popover-foreground border-border pointer-events-auto flex max-w-full items-center gap-0.5 rounded-lg border p-1 shadow-md"
        >
          {mouseModes.map(({ mode, Icon, keyBindId }) => {
            const label = t(mode);
            const binding = modeBindings.find(({ id }) => id === keyBindId);
            const shortcut =
              binding?.isEnabled && binding.key ? formatKeyBindSequenceToString(binding.key, "+", ", ") : "";
            const tooltip = (
              <>
                {label}
                {shortcut && (
                  <>
                    {" "}
                    <kbd className="opacity-80">{shortcut}</kbd>
                  </>
                )}
              </>
            );
            return (
              <CanvasTooltip key={mode} label={tooltip}>
                <Button
                  size="icon"
                  variant={mouseMode === mode ? "default" : "ghost"}
                  aria-label={label}
                  aria-pressed={mouseMode === mode}
                  className="relative size-8 min-w-0 shrink"
                  onClick={() => {
                    Settings.mouseLeftMode = mouseMode === mode ? "selectAndMove" : mode;
                  }}
                >
                  <Icon data-icon="inline-start" />
                  {shortcut && (
                    <kbd aria-hidden="true" className={cornerShortcutClassName}>
                      {shortcut}
                    </kbd>
                  )}
                </Button>
              </CanvasTooltip>
            );
          })}
          <ToolbarActions
            rows={directActionRows}
            project={project}
            showShortcutBadge
            onRun={(id) => runToolbarAction(id, project)}
          />
          {preview && previewCategory && (
            <>
              <Separator orientation="vertical" className="mx-0.5 data-[orientation=vertical]:h-5" />
              <ToolbarShortcutPreview
                key={preview.category}
                label={t(preview.category)}
                Icon={previewCategory.Icon}
                shortcut={preview.badge}
                rows={preview.rows}
                shortcutVersion={shortcutVersion}
                project={project}
                boundary={areaRef.current}
                onClose={() => setHeldModifier(null)}
              />
            </>
          )}
        </div>
        {mouseMode === "draw" && <DrawingColorLine />}
      </div>
    </CanvasOverlay.Provider>
  );
}

function ToolbarShortcutPreview({
  label,
  Icon,
  shortcut,
  rows,
  shortcutVersion,
  project,
  boundary,
  onClose,
}: {
  label: string;
  Icon: KeyBindIcon;
  shortcut: string;
  rows: ActionRows;
  shortcutVersion: number;
  project: Project;
  boundary: HTMLElement | null;
  onClose: () => void;
}) {
  return (
    <Popover open onOpenChange={onClose}>
      <CanvasTooltip label={label}>
        <PopoverTrigger asChild>
          <Button
            size="icon"
            variant="secondary"
            className="relative size-8 min-w-0 shrink"
            aria-label={label}
            onClick={(event) => event.preventDefault()}
          >
            <Icon data-icon="inline-start" />
            <kbd aria-hidden="true" className={cornerShortcutClassName}>
              {shortcut}
            </kbd>
          </Button>
        </PopoverTrigger>
      </CanvasTooltip>
      <PopoverContent
        aria-label={label}
        side="bottom"
        sideOffset={8}
        collisionPadding={4}
        collisionBoundary={boundary ?? undefined}
        portalContainer={boundary}
        className="pointer-events-auto z-30 max-h-(--radix-popover-content-available-height) w-max max-w-(--radix-popover-content-available-width) overflow-auto p-1"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <ToolbarActions
          rows={rows}
          project={project}
          shortcutVersion={shortcutVersion}
          onRun={(id) => runToolbarAction(id, project)}
        />
      </PopoverContent>
    </Popover>
  );
}

function ToolbarActions({
  rows,
  project,
  onRun,
  showActionDescription,
  showShortcutBadge,
  inPanel,
  shortcutVersion = 0,
}: {
  rows: ActionRows;
  project: Project;
  onRun: (id: string) => void;
  showActionDescription?: boolean;
  showShortcutBadge?: boolean;
  inPanel?: boolean;
  shortcutVersion?: number;
}) {
  const { t } = useTranslation(["keyBinds", "canvasToolbar"]);
  const [bindings, setBindings] = useState(() => KeyBindsUI.getAllUIKeyBinds());
  const [selectionVersion, setSelectionVersion] = useState(0);
  const [hoveredAction, setHoveredAction] = useState<string>();

  useEffect(() => KeyBindsUI.onKeyBindListChange(setBindings), []);

  useEffect(() => {
    const ids = rows.flat();
    const diagrams = ids.flatMap((id) => diagramActions.get(id)?.layout ?? []);
    const summarize = () =>
      [
        project.stageManager.getSelectionSummary(),
        project.rectangleSelect.getRectangle() !== null,
        ids.includes("undo") && project.historyManager.canUndo,
        ids.includes("redo") && project.historyManager.canRedo,
        ids.includes("jumpToSelectedEntities") && project.controller.layerMoving.canJump(),
        ids.includes("jumpToSelectedEntities") && project.controller.layerMoving.isActive,
        ids.includes("reverseEdges") && KeyBindsUI.canExecuteFromToolbar("reverseEdges", project) === true,
        ids.includes("setSelectedEdgesToSolid") &&
          KeyBindsUI.canExecuteFromToolbar("setSelectedEdgesToSolid", project) === true,
        ...diagrams.map((layout) => project.layoutManager.isSelectedDiagram(layout)),
      ].join("|");
    let previous = summarize();
    const timer = setInterval(() => {
      const current = summarize();
      if (current !== previous) {
        previous = current;
        setSelectionVersion((version) => version + 1);
      }
    }, 100);
    return () => clearInterval(timer);
  }, [project, rows]);

  const describedAction = hoveredAction && rows.some((row) => row.includes(hoveredAction)) ? hoveredAction : undefined;
  const descriptionBinding = bindings.find(({ id }) => id === describedAction);
  const numberedShortcut = descriptionBinding?.isEnabled ? actionShortcuts.get(descriptionBinding.id) : undefined;
  const descriptionShortcuts = [
    descriptionBinding?.isEnabled && descriptionBinding.key
      ? formatToolbarActionShortcut(descriptionBinding.id, descriptionBinding.key)
      : "",
    numberedShortcut ? `${numberedShortcut.badge}+${numberedShortcut.digit}` : "",
  ]
    .filter(Boolean)
    .join(" / ");

  return (
    <>
      {rows.map((row) => (
        <Fragment key={row[0]}>
          {row !== rows[0] && <Separator className={inPanel ? "my-2" : "my-0.5"} />}
          <div
            className={
              inPanel ? "grid grid-cols-2 gap-1.5" : cn("flex gap-0.5", !row.includes(verticalSeparator) && "flex-wrap")
            }
          >
            {row.map((id, index) => {
              const diagram = diagramActions.get(id);
              return id === verticalSeparator ? (
                inPanel ? null : (
                  <Separator
                    key={index}
                    orientation="vertical"
                    className="mx-0.5 self-center data-[orientation=vertical]:h-5"
                  />
                )
              ) : diagram ? (
                <Button
                  key={id}
                  variant="outline"
                  size="sm"
                  aria-pressed={project.layoutManager.isSelectedDiagram(diagram.layout)}
                  className="aria-pressed:bg-accent h-auto min-h-8 justify-start px-2 py-1 text-start whitespace-normal"
                  title={t("canvasToolbar:actions.toggleDiagramLayout")}
                  onClick={() => onRun(id)}
                >
                  <diagram.Icon className={diagram.iconClass} data-icon="inline-start" />
                  {t(`canvasToolbar:actions.${id}`)}
                </Button>
              ) : (
                <ToolbarAction
                  key={id}
                  id={id}
                  binding={bindings.find((binding) => binding.id === id)}
                  project={project}
                  selectionVersion={selectionVersion + shortcutVersion}
                  showShortcutBadge={showShortcutBadge}
                  inPanel={inPanel}
                  onHover={showActionDescription ? setHoveredAction : undefined}
                  onRun={(id) => {
                    onRun(id);
                    if (id === "jumpToSelectedEntities") {
                      setSelectionVersion((version) => version + 1);
                    }
                  }}
                />
              );
            })}
          </div>
        </Fragment>
      ))}
      {showActionDescription && (
        <div
          data-slot="toolbar-action-description"
          className="text-muted-foreground mt-1 flex h-6 w-0 min-w-full items-center gap-2 border-t px-1 text-xs"
        >
          {describedAction && <span className="min-w-0 flex-1 truncate">{t(`${describedAction}.title`)}</span>}
          {descriptionShortcuts && <kbd className="max-w-1/2 truncate font-mono">{descriptionShortcuts}</kbd>}
        </div>
      )}
    </>
  );
}

function ToolbarAction({
  id,
  binding,
  project,
  selectionVersion,
  showShortcutBadge,
  inPanel,
  onHover,
  onRun,
}: {
  id: string;
  binding: ReturnType<typeof KeyBindsUI.getUIKeyBind>;
  project: Project;
  selectionVersion: number;
  showShortcutBadge?: boolean;
  inPanel?: boolean;
  onHover?: (id: string | undefined) => void;
  onRun: (id: string) => void;
}) {
  const { t } = useTranslation(["canvasToolbar", "keyBinds"]);
  const [asyncResult, setAsyncResult] = useState<{ version: number; binding: typeof binding; allowed: boolean }>();
  const isWeightedLayout = id === "weightedTreeLayout";
  const available = useMemo(
    () => isWeightedLayout || KeyBindsUI.canExecuteFromToolbar(id, project),
    [id, isWeightedLayout, project, binding, binding?.isEnabled, selectionVersion],
  );
  useEffect(() => {
    if (typeof available === "boolean") return;
    let current = true;
    void available.then((allowed) => {
      if (current) setAsyncResult({ version: selectionVersion, binding, allowed });
    });
    return () => {
      current = false;
    };
  }, [available, selectionVersion, binding]);
  const disabled =
    typeof available === "boolean"
      ? !available
      : asyncResult?.version !== selectionVersion || asyncResult.binding !== binding || !asyncResult.allowed;
  const title = isWeightedLayout ? t("actions.weightedTreeLayout") : t(`keyBinds:${id}.title`);
  const tooltipLabel = t(`actions.${id}`, { defaultValue: title });
  const isDiscoveryAction = actionsUsingActiveProject.has(id) || id === "splitTextNodes" || id === "mergeTextNodes";
  const label = isDiscoveryAction ? tooltipLabel : title;
  const description = isDiscoveryAction ? t(`keyBinds:${id}.description`, { defaultValue: "" }).trim() : undefined;
  const isFontSizeAction = fontSizeRow.includes(id);
  const shortcut = binding?.key ? formatToolbarActionShortcut(id, binding.key) : "";
  const menuShortcut = actionShortcuts.get(id);
  const shortcutBadge =
    (!inPanel && menuShortcut?.digit) ||
    ((showShortcutBadge || isFontSizeAction) && binding?.isEnabled ? shortcut : "");
  const Icon = toolbarIcons[id] ?? binding?.icon ?? allKeyBinds.find((keyBind) => keyBind.id === id)?.icon ?? Command;
  const pressed = id === "jumpToSelectedEntities" ? project.controller.layerMoving.isActive : undefined;

  return (
    <CanvasTooltip
      side={inPanel ? "left" : "top"}
      label={
        <>
          {tooltipLabel}
          {shortcut && (
            <>
              {" "}
              <kbd className="opacity-80">{shortcut}</kbd>
            </>
          )}
          {menuShortcut && (
            <>
              {" "}
              <kbd className="opacity-80">
                {menuShortcut.badge}+{menuShortcut.digit}
              </kbd>
            </>
          )}
          {description && <span className="mt-1 block max-w-56 whitespace-normal">{description}</span>}
        </>
      }
    >
      <span
        className={cn(
          "focus-visible:ring-ring/50 inline-flex shrink-0 rounded-md focus-visible:ring-[3px]",
          inPanel && "min-w-0",
        )}
        role={disabled ? "group" : undefined}
        aria-label={disabled ? label : undefined}
        aria-description={disabled ? description : undefined}
        aria-disabled={disabled || undefined}
        tabIndex={disabled ? 0 : undefined}
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") onHover?.(id);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") onHover?.(undefined);
        }}
      >
        <Button
          size={inPanel ? "sm" : "icon"}
          variant={pressed ? "default" : inPanel ? "outline" : "ghost"}
          className={cn(
            "relative",
            inPanel ? "h-auto min-h-8 w-full min-w-0 justify-start px-2 py-1 text-start whitespace-normal" : "size-8",
          )}
          disabled={disabled}
          aria-label={label}
          aria-description={description}
          aria-pressed={pressed}
          onClick={() => onRun(id)}
        >
          <Icon data-icon="inline-start" />
          {inPanel && <span className="min-w-0 wrap-anywhere">{tooltipLabel}</span>}
          {shortcutBadge && (
            <kbd
              aria-hidden="true"
              className={
                isFontSizeAction ? "max-w-full shrink-0 truncate font-mono text-[9px]/[12px]" : cornerShortcutClassName
              }
            >
              {shortcutBadge}
            </kbd>
          )}
        </Button>
      </span>
    </CanvasTooltip>
  );
}

function CanvasTooltip({
  children,
  label,
  side = "top",
}: {
  children: React.ReactElement;
  label: React.ReactNode;
  side?: "top" | "left";
}) {
  const container = useContext(CanvasOverlay);
  return (
    <Tooltip delayDuration={800} disableHoverableContent>
      <TooltipTrigger>{children}</TooltipTrigger>
      <TooltipContent
        followCursor={false}
        side={side}
        sideOffset={6}
        portalContainer={container}
        className="z-40 border-neutral-700 bg-neutral-800 whitespace-nowrap text-neutral-100"
      >
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

function DrawingColorLine() {
  const { t } = useTranslation("canvasToolbar");
  const [colors, setColors] = useState<Color[]>([]);
  const [strokeColor] = Settings.use("autoFillPenStrokeColor");
  const [useStrokeColor] = Settings.use("autoFillPenStrokeColorEnable");
  const selectedColor = useStrokeColor ? new Color(...strokeColor) : Color.Transparent;

  useEffect(() => {
    let active = true;
    const update = async () => {
      const next = await ColorManager.getUserEntityFillColors();
      if (active) setColors(next);
    };
    const unsubscribe = ColorManager.subscribe(update);
    void update();
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return (
    <div
      role="group"
      aria-label={t("penColors")}
      className="bg-popover border-border pointer-events-auto flex max-w-full gap-0.5 overflow-x-auto rounded-md border p-1 shadow-sm"
    >
      {[Color.Transparent, ...colors.filter((color) => !color.equals(Color.Transparent))].map((color) => {
        const pressed = selectedColor.equals(color);
        const isDefault = color.equals(Color.Transparent);
        const label = isDefault ? t("defaultPenColor") : t("penColor", { color: color.toString() });
        return (
          <CanvasTooltip key={color.toString()} label={label}>
            <Button
              size="icon"
              variant="ghost"
              className={cn("size-6 border", pressed && "border-primary ring-primary/50 ring-1")}
              aria-label={label}
              aria-pressed={pressed}
              onClick={() => {
                Settings.autoFillPenStrokeColor = color.toArray();
                Settings.autoFillPenStrokeColorEnable = true;
              }}
            >
              {isDefault ? (
                <Blend data-icon="inline-start" />
              ) : (
                <span className="bg-background size-4 overflow-hidden rounded-sm border">
                  <span
                    className="block size-full"
                    style={{ backgroundColor: `rgba(${color.r}, ${color.g}, ${color.b}, ${color.a})` }}
                  />
                </span>
              )}
            </Button>
          </CanvasTooltip>
        );
      })}
    </div>
  );
}
