import { Vector } from "@graphif/data-structures";
import { cn } from "@/utils/cn";
import { File, FileImage, History, Palette, PanelTop, Plus, X } from "lucide-react";
import { memo, useEffect, useRef, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import TabContextMenu from "./components/tab-context-menu";
import { Button } from "./components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip";
import { Project, ProjectState } from "./core/Project";
import { SoundService } from "./core/service/feedbackService/SoundService";
import { Settings } from "./core/service/Settings";
import { ComponentTab, isWelcomeTab, Tab } from "./core/Tab";
import { FIXED_SIDE_GROUP_IDS } from "./core/TabGroup";
import { TabWorkspace } from "./core/TabWorkspace";
import { replaceTextWhenProtect } from "./utils/font";

const toolIcons = {
  ColorPaletteWindow: Palette,
  KeyboardRecentFilesWindow: History,
  RecentFilesWindow: History,
  NewExportPngWindow: FileImage,
  ExportPngWindow: FileImage,
};

export const ProjectTabs = memo(function ProjectTabs({
  groupId,
  tabs,
  draftPositions,
  hasResourceTabs,
  activeTab,
  onTabClick,
  onTabClose,
  onNewTab,
  isClassroomMode,
}: {
  groupId: string;
  tabs: Tab[];
  draftPositions: ReadonlyMap<string, number>;
  hasResourceTabs: boolean;
  activeTab: Tab | undefined;
  onTabClick: (tab: Tab) => void;
  onTabClose: (tab: Tab) => void | Promise<void>;
  onNewTab?: () => void;
  isClassroomMode: boolean;
}) {
  const { t } = useTranslation("canvasTabs");
  const [protectingPrivacy] = Settings.use("protectingPrivacy");
  const scroller = useRef<HTMLDivElement>(null);
  const activeCanvas = useRef<HTMLButtonElement>(null);
  const canvases = tabs.filter((tab) => tab instanceof Project || isWelcomeTab(tab));
  const tools = tabs.filter((tab) => !(tab instanceof Project) && !isWelcomeTab(tab));

  useEffect(() => {
    if (!activeCanvas.current || !scroller.current) return;
    const tab = activeCanvas.current.getBoundingClientRect();
    const bar = scroller.current.getBoundingClientRect();
    if (tab.right > bar.right) scroller.current.scrollLeft += tab.right - bar.right;
    else if (tab.left < bar.left) scroller.current.scrollLeft -= bar.left - tab.left;
  }, [activeTab, tabs.length, draftPositions]);

  const startTabDrag = (tab: Tab, event: MouseEvent, closable = tab.closable) => {
    if (event.button === 1 && closable) {
      event.preventDefault();
      void onTabClose(tab);
      return;
    }
    if (event.button !== 0) return;
    SoundService.play.mouseClickButton();
    onTabClick(tab);
    const start = new Vector(event.clientX, event.clientY);
    let dragged = false;
    const onMove = (move: globalThis.MouseEvent) => {
      if (new Vector(move.clientX, move.clientY).subtract(start).magnitude() < 8) return;
      dragged = true;
      TabWorkspace.previewDrop(move.clientX, move.clientY);
    };
    const onUp = (up: globalThis.MouseEvent) => {
      window.removeEventListener("mousemove", onMove);
      if (!dragged) return;
      const target = TabWorkspace.getDropTarget(up.clientX, up.clientY);
      TabWorkspace.clearDropPreview();
      if (target) TabWorkspace.moveTab(tab.id, target);
      else TabWorkspace.float(tab.id, new Vector(up.clientX - 80, up.clientY - 12));
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp, { once: true });
  };

  return (
    <div
      data-pg-tab-bar
      data-pg-tab-group-bar-id={groupId}
      className={cn(
        "border-border/65 pointer-events-auto flex h-8 w-full min-w-0 items-center gap-1.5 border-b px-1.5",
        isClassroomMode && "pointer-events-none opacity-0",
      )}
    >
      <div
        className={cn(
          "flex min-w-0 flex-1 items-center gap-1",
          groupId === FIXED_SIDE_GROUP_IDS.left && !canvases.length && !onNewTab && "hidden",
        )}
      >
        <div
          ref={scroller}
          role={canvases.length ? "tablist" : undefined}
          aria-label={canvases.length ? t("label") : undefined}
          className="scrollbar-hide flex min-w-0 shrink items-center gap-0.5 overflow-x-auto"
          onWheel={(event) => {
            if (!event.shiftKey && !event.ctrlKey && event.deltaX === 0) event.currentTarget.scrollLeft += event.deltaY;
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.stopPropagation();
              return;
            }
            if (
              !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key) ||
              event.altKey ||
              event.ctrlKey ||
              event.metaKey
            )
              return;
            const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
            const current = buttons.indexOf(event.target as HTMLButtonElement);
            if (current < 0) return;
            event.preventDefault();
            event.stopPropagation();
            const step = event.key === "ArrowLeft" ? -1 : 1;
            const index =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? canvases.length - 1
                  : (current + step + canvases.length) % canvases.length;
            buttons[index]?.focus();
            onTabClick(canvases[index]);
          }}
        >
          {canvases.map((tab) => {
            const selected = activeTab === tab;
            const welcome = isWelcomeTab(tab);
            const project = tab instanceof Project ? tab : undefined;
            const draftPosition = draftPositions.get(tab.id);
            let title = tab.title;
            if (welcome) title = t("welcome");
            else if (draftPosition !== undefined)
              title = draftPositions.size === 1 ? t("draft") : `${t("draft")} (${draftPosition})`;
            const name = protectingPrivacy ? replaceTextWhenProtect(title) : title;
            const Icon = tab.icon ?? File;
            const unsaved = project?.projectState === ProjectState.Unsaved;
            const closable = tab.closable && (!welcome || hasResourceTabs);
            return (
              <TabContextMenu key={tab.id} tab={tab} onClose={onTabClose} closable={closable}>
                <div
                  data-pg-docked-tab-id={tab.id}
                  data-pg-tab-order={tabs.indexOf(tab)}
                  className={cn(
                    "group flex h-7 max-w-48 min-w-0 shrink-0 items-center rounded-t-md border border-b-0 border-transparent pr-1",
                    selected
                      ? "bg-background text-foreground border-border/80 shadow-xs"
                      : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                  )}
                >
                  <button
                    ref={selected ? activeCanvas : undefined}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    tabIndex={
                      selected || (canvases[0] === tab && !canvases.some((canvas) => canvas === activeTab)) ? 0 : -1
                    }
                    title={name}
                    className="focus-visible:ring-ring flex h-full min-w-0 items-center gap-1.5 rounded-t-md px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset"
                    onMouseDown={(event) => startTabDrag(tab, event, closable)}
                    onClick={(event) => {
                      if (event.detail === 0) onTabClick(tab);
                    }}
                  >
                    <Icon className="size-3.5 shrink-0" />
                    <span className="truncate">{name}</span>
                  </button>
                  {closable && (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="group/close relative size-6 shrink-0"
                      title={t("close")}
                      aria-label={`${t("close")} ${name}`}
                      disabled={project?.isSaving}
                      onClick={() => {
                        void onTabClose(tab);
                      }}
                    >
                      {unsaved && (
                        <span className="absolute size-1.5 rounded-full bg-current group-hover/close:opacity-0 group-focus-visible/close:opacity-0" />
                      )}
                      <X
                        className={cn(
                          "size-3.5",
                          unsaved
                            ? "opacity-0 group-hover/close:opacity-100 group-focus-visible/close:opacity-100"
                            : !selected && "opacity-60 group-hover:opacity-100",
                        )}
                      />
                    </Button>
                  )}
                </div>
              </TabContextMenu>
            );
          })}
        </div>
        {onNewTab && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="text-muted-foreground size-7 shrink-0"
            aria-label={t("new")}
            title={t("new")}
            onClick={onNewTab}
          >
            <Plus />
          </Button>
        )}
      </div>
      {tools.length > 0 && (
        <div
          role="group"
          aria-label={t("tools")}
          className={cn(
            "scrollbar-hide flex min-w-0 shrink items-center gap-0.5 overflow-x-auto",
            canvases.length ? "max-w-[40%]" : "max-w-full",
          )}
        >
          {tools.map((tab) => {
            const kind = tab instanceof ComponentTab ? tab.reuseKey?.split(":")[0] : undefined;
            const Icon = tab.icon ?? toolIcons[kind as keyof typeof toolIcons] ?? PanelTop;
            const name = tab.title || t("tools");
            const selected = activeTab === tab;
            return (
              <TabContextMenu key={tab.id} tab={tab} onClose={onTabClose}>
                <div
                  className="flex shrink-0 items-center"
                  data-pg-docked-tab-id={tab.id}
                  data-pg-tab-order={tabs.indexOf(tab)}
                >
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        data-state={selected ? "on" : "off"}
                        className="text-muted-foreground data-[state=on]:bg-accent data-[state=on]:text-foreground size-8"
                        aria-label={name}
                        aria-pressed={selected}
                        onMouseDown={(event) => startTabDrag(tab, event)}
                        onClick={(event) => {
                          if (event.detail === 0) onTabClick(tab);
                        }}
                      >
                        <Icon />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" sideOffset={6} followCursor={false}>
                      {name}
                    </TooltipContent>
                  </Tooltip>
                  {selected && tab.closable && (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="text-muted-foreground size-6"
                      aria-label={`${t("close")} ${name}`}
                      title={t("close")}
                      onClick={() => {
                        void onTabClose(tab);
                      }}
                    >
                      <X />
                    </Button>
                  )}
                </div>
              </TabContextMenu>
            );
          })}
        </div>
      )}
    </div>
  );
});
