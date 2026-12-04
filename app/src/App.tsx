import MyContextMenuContent from "@/components/context-menu-content";
import { LinkNodeEditor } from "@/components/link-node-editor";
import FloatingTabs from "@/components/floating-tabs";
import PieMenu from "@/components/pie-menu";
import { ProjectSidebarToggle } from "@/components/project-sidebar";
import ThemeModeSwitch from "@/components/theme-mode-switch";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Dialog } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Project, ProjectState } from "@/core/Project";
import { isResourceTab, isWelcomeTab, Tab } from "@/core/Tab";
import { TabWorkspace } from "@/core/TabWorkspace";
import { GlobalMenu, onOpenFile } from "@/core/service/GlobalMenu";
import { flushSettingsLoadErrors, Settings } from "@/core/service/Settings";
import { Telemetry } from "@/core/service/Telemetry";
import { Themes } from "@/core/service/Themes";
import { globalShortcutManager } from "@/core/service/controlService/shortcutKeysEngine/GlobalShortcutManager";
import { readPasteEvent } from "@/core/service/dataManageService/copyEngine/systemClipboard";
import { PasteAdjustmentButton } from "@/components/paste-adjustment";
import {
  activeDockedTabAtom,
  activeResourceTabAtom,
  activeTabAtom,
  aiPanelOpenAtom,
  isClassroomModeAtom,
  isClickThroughEnabledAtom,
  isWindowMaxsizedAtom,
  store,
  tabsAtom,
} from "@/state";
import SettingsWindow from "@/sub/SettingsWindow";
import WelcomeWindow from "@/sub/WelcomeWindow";
import { getVersion } from "@tauri-apps/api/app";
import type { Vector } from "@graphif/data-structures";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { arch, platform, version } from "@tauri-apps/plugin-os";
import { saveWindowState } from "@tauri-apps/plugin-window-state";
import { useAtom, useAtomValue } from "jotai";
import { Copy, FolderOpen, Minus, PanelRight, Settings as SettingsIcon, Square, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { cpuInfo } from "tauri-plugin-system-info-api";
import CommandPalette from "./CommandPalette";
import { DropWindowCover } from "./DropWindowCover";
import DockedArea from "./components/docked-area";
import RenderOverlays from "./components/overlay-host";
import { KeyBindsUI } from "./core/service/controlService/shortcutKeysEngine/KeyBindsUI";
import { checkAndFixShortcutStorage } from "./core/service/controlService/shortcutKeysEngine/ShortcutKeyFixer";
import { cn } from "./utils/cn";
import { isLinux, isMac, isWindows } from "./utils/platform";
import { WINDOW_GEOMETRY_FLAGS } from "./utils/windowGeometry";

const AIWindow = React.lazy(() => import("@/sub/AIWindow"));

export default function App() {
  const { t } = useTranslation("canvasTabs");
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [_, _setMaximized] = useAtom(isWindowMaxsizedAtom);

  const [tabs, setTabs] = useAtom(tabsAtom);
  const [, setActiveTab] = useAtom(activeTabAtom);
  const [activeResourceTab] = useAtom(activeResourceTabAtom);
  const activeDockedTab = useAtomValue(activeDockedTabAtom);
  const [aiPanelOpen, setAIPanelOpen] = useAtom(aiPanelOpenAtom);
  // const [isWide, setIsWide] = useState(false);
  const [telemetryEventSent, setTelemetryEventSent] = useState(false);
  const [isClassroomMode, setIsClassroomMode] = useAtom(isClassroomModeAtom);
  const [uiScalePercent, setUiScalePercent] = useState(Settings.uiScalePercent);

  const contextMenuTriggerRef = useRef<HTMLDivElement>(null);
  const [canvasContext, setCanvasContext] = useState<{ project: Project; location: Vector }>();

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const project = store.get(activeTabAtom);
      if (
        event.defaultPrevented ||
        !(project instanceof Project) ||
        !project.copyEngine.canPaste ||
        !project.keyboardOnlyEngine.isOpenning() ||
        !KeyBindsUI.shouldProcessKeyboardEvent() ||
        (event.target instanceof Element &&
          event.target.closest("input, textarea, [contenteditable]:not([contenteditable=false])"))
      )
        return;
      event.preventDefault();
      project.copyEngine.paste(
        "smart",
        undefined,
        event.clipboardData ? readPasteEvent(event.clipboardData) : undefined,
      );
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);

  const handleTitleBarMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if ((event.target as Element).closest('[role="tablist"]')) return;
    if (event.buttons !== 1) return;

    if (event.detail === 2) {
      void getCurrentWindow().toggleMaximize();
      return;
    }

    void getCurrentWindow().startDragging();
  };

  useEffect(() => {
    // 设置兼容性提示依赖 Dialog UI，必须在应用挂载后再触发。
    void flushSettingsLoadErrors();

    // 先修复老用户的快捷键缓存问题（F11快捷键）
    (async () => {
      await checkAndFixShortcutStorage();
    })();
    // 注册UI级别快捷键
    KeyBindsUI.registerAllUIKeyBinds();
    KeyBindsUI.uiStartListen();

    // 在捕获阶段禁止浏览器/WebView 原生右键菜单，但允许 Radix ContextMenu 处理自己的触发区域。
    window.addEventListener(
      "contextmenu",
      (event) => {
        if (event.target instanceof Element && event.target.closest('[data-slot="context-menu-trigger"]')) return;
        event.preventDefault();
      },
      true,
    );

    // 全局错误处理
    window.addEventListener("error", (event) => {
      Telemetry.event("未知错误", String(event.error));
    });

    // 监听主题样式切换
    Settings.watch("theme", (value) => {
      const theme = Themes.applyThemeById(value);
      if (!theme) return;
      if (theme.metadata.type === "light") {
        Settings.lightTheme = value;
      } else if (theme.metadata.type === "dark") {
        Settings.darkTheme = value;
      }
    });

    // 监听主题模式切换
    Settings.watch("themeMode", (value) => {
      const targetTheme = value === "light" ? Settings.lightTheme : Settings.darkTheme;
      if (Settings.theme !== targetTheme) {
        Settings.theme = targetTheme;
      }
    });
    Settings.watch("lightTheme", (value) => {
      if (Settings.themeMode === "light" && Settings.theme !== value) {
        Settings.theme = value;
      }
    });
    Settings.watch("darkTheme", (value) => {
      if (Settings.themeMode === "dark" && Settings.theme !== value) {
        Settings.theme = value;
      }
    });

    // 初始化 UI 缩放（只缩放 UI 组件层，不缩放 Canvas 画布）
    setUiScalePercent(Settings.uiScalePercent);
    const unwatchUiScale = Settings.watch("uiScalePercent", (value) => {
      setUiScalePercent(value);
    });

    const unlisten1 = getCurrentWindow().onResized(() => {
      if (!isOnResizedDisabled.current) {
        isMaximizedWorkaround();
      }
      // setIsWide(window.innerWidth / window.innerHeight > 1.8);
    });

    if (!telemetryEventSent) {
      setTelemetryEventSent(true);
      (async () => {
        const cpu = await cpuInfo();
        await Telemetry.event("启动应用", {
          version: await getVersion(),
          os: platform(),
          arch: arch(),
          osVersion: isLinux ? `${await invoke("get_distribution")} ${version()}` : version(),
          cpu: cpu.cpus[0].brand,
          cpuCount: cpu.cpu_count,
        });
      })();
    }

    // 加载完成了，显示窗口
    if (!window.ipc_bridge) {
      getCurrentWindow().show();
    }

    // 初始化全局快捷键管理
    globalShortcutManager.init();

    return () => {
      unlisten1?.then((f) => f());
      KeyBindsUI.uiStopListen();
      // 清理全局快捷键资源
      unwatchUiScale();
      globalShortcutManager.dispose();
    };
  }, []);

  useEffect(() => {
    setIsClassroomMode(Settings.isClassroomMode);
  }, [Settings.isClassroomMode]);

  // https://github.com/tauri-apps/tauri/issues/5812
  const isOnResizedDisabled = useRef(false);
  function isMaximizedWorkaround() {
    isOnResizedDisabled.current = true;
    getCurrentWindow()
      .isMaximized()
      .then((isMaximized) => {
        isOnResizedDisabled.current = false;
        // your stuff
        _setMaximized(isMaximized);
      });
  }

  useEffect(() => {
    const updateTabRenderLoops = () => {
      if (!activeResourceTab) return;
      if (Settings.pauseRenderWhenTabUnfocused) {
        activeResourceTab.loop();
        tabs.filter((tab) => tab !== activeResourceTab).forEach((tab) => tab.pause());
      } else {
        tabs.filter((tab) => isResourceTab(tab) && !tab.closing).forEach((tab) => tab.loop());
      }
    };
    return Settings.watch("pauseRenderWhenTabUnfocused", updateTabRenderLoops);
  }, [activeResourceTab, tabs]);

  useEffect(() => {
    TabWorkspace.synchronizeGroups();
  }, [tabs]);

  const hasEditorTab = tabs.some((tab) => !tab.closing && (isResourceTab(tab) || isWelcomeTab(tab)));
  const previouslyHadEditorTab = useRef(hasEditorTab);
  useEffect(() => {
    if (previouslyHadEditorTab.current && !hasEditorTab) WelcomeWindow.open();
    previouslyHadEditorTab.current = hasEditorTab;
  }, [hasEditorTab]);

  useEffect(() => {
    let unlisten1: () => void;
    /**
     * 关闭窗口时的事件监听
     */
    getCurrentWindow()
      .onCloseRequested(async (e) => {
        e.preventDefault();

        // 检查是否有未保存的项目
        const unsavedTabs = tabs.filter(
          (tab): tab is Project =>
            tab instanceof Project &&
            (tab.projectState === ProjectState.Unsaved || tab.projectState === ProjectState.Stashed),
        );

        if (unsavedTabs.length > 0) {
          // 弹出警告对话框
          const response = await Dialog.buttons(
            "检测到未保存文件",
            `当前有 ${unsavedTabs.length} 个未保存的文件。直接关闭可能有文件被清空的风险，建议先手动保存文件。`,
            [
              { id: "cancel", label: "取消", variant: "ghost" },
              { id: "continue", label: "继续关闭", variant: "destructive" },
            ],
          );

          if (response === "cancel") {
            // 用户选择取消关闭，返回
            return;
          }
          // 用户选择继续关闭，执行原有关闭流程
        }

        try {
          for (const tab of tabs) {
            console.log("尝试关闭", tab);
            await closeTab(tab);
          }
        } catch {
          Telemetry.event("关闭应用提示是否保存文件选择了取消");
          return;
        }
        Telemetry.event("关闭应用");
        // 保存窗口位置
        await saveWindowState(WINDOW_GEOMETRY_FLAGS);
        await getCurrentWindow().destroy();
      })
      .then((it) => {
        unlisten1 = it;
      });

    for (const tab of tabs) {
      tab.on("state-change", () => {
        // 强制重新渲染一次
        setTabs([...tabs]);
      });
    }

    return () => {
      unlisten1?.();
      for (const tab of tabs) {
        tab.removeAllListeners("state-change");
      }
    };
  }, [tabs.length]);

  useEffect(() => {
    const cleanups = tabs.flatMap((tab) => {
      if (!(tab instanceof Project)) return [];
      const openMenu = ({ x, y }: Vector, location: Vector) => {
        flushSync(() => setCanvasContext({ project: tab, location }));
        contextMenuTriggerRef.current?.dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, clientX: x, clientY: y }),
        );
      };
      tab.on("contextmenu", openMenu);
      return [() => tab.off("contextmenu", openMenu)];
    });
    return () => cleanups.forEach((cleanup) => cleanup());
  }, [tabs]);

  const closeTab = async (tab: Tab) => {
    if (tab instanceof Project) {
      if (tab.projectState === ProjectState.Stashed) {
        toast("文件还没有保存，但已经暂存，在“最近打开的文件”中可恢复文件");
      } else if (tab.projectState === ProjectState.Unsaved) {
        // 切换到这个文件
        setActiveTab(tab);
        const response = await Dialog.buttons("是否保存更改？", decodeURI(tab.uri.toString()), [
          { id: "cancel", label: "取消", variant: "ghost" },
          { id: "discard", label: "不保存", variant: "destructive" },
          { id: "save", label: "保存" },
        ]);
        if (response === "save") {
          await tab.save();
        } else if (response === "cancel") {
          throw new Error("取消操作");
        }
      }
    }
    await TabWorkspace.close(tab.id);
  };

  const handleTabClick = useCallback((tab: Tab) => {
    TabWorkspace.focus(tab.id);
  }, []);

  const handleTabClose = useCallback(
    async (tab: Tab) => {
      await closeTab(tab);
    },
    [closeTab],
  );

  const zoomStyle = uiScalePercent !== 100 ? ({ zoom: `${uiScalePercent / 100}` } as React.CSSProperties) : undefined;
  const sidebarProject = activeDockedTab instanceof Project && !activeDockedTab.closing ? activeDockedTab : undefined;
  const aiProject = activeResourceTab instanceof Project && !activeResourceTab.closing ? activeResourceTab : undefined;
  const showAIPanel = Boolean(aiProject && aiPanelOpen && !isClassroomMode);

  return (
    <>
      <div
        className={cn("relative flex h-full w-full flex-col overflow-clip sm:gap-2", !isMac && "rounded-lg")}
        style={
          {
            "--pg-ui-scale": uiScalePercent / 100,
            "--pg-ai-panel-width": "min(45vw, clamp(17rem, 28vw, 28rem))",
          } as React.CSSProperties
        }
        onContextMenu={(event) => {
          if ((event.target as Element).closest('[data-slot="context-menu-trigger"]')) return;
          event.preventDefault();
        }}
      >
        {/* Canvas content - NOT zoomed */}
        <DockedArea
          onTabClick={handleTabClick}
          onTabClose={handleTabClose}
          onNewTab={() => {
            WelcomeWindow.open();
          }}
          onTitleBarMouseDown={handleTitleBarMouseDown}
          isClassroomMode={isClassroomMode}
          rightPanel={
            aiProject &&
            aiPanelOpen !== null && (
              <aside
                id="workspace-ai-panel"
                data-pg-ai-panel
                aria-label={t("ai")}
                hidden={!showAIPanel}
                className="bg-card border-border relative w-(--pg-ai-panel-width) shrink-0 overflow-hidden border-l pt-[calc(2.5rem*var(--pg-ui-scale,1))] before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-[calc(2.5rem*var(--pg-ui-scale,1))] before:border-b"
              >
                <React.Suspense>
                  <AIWindow key={aiProject.id} project={aiProject} visible={showAIPanel} />
                </React.Suspense>
              </aside>
            )
          }
        />

        {isMac && (
          <>
            <div
              aria-hidden="true"
              className="absolute top-0 right-3 left-[100px] z-20 h-1 cursor-grab active:cursor-grabbing"
              onMouseDown={handleTitleBarMouseDown}
            />
            <div className="absolute top-[2px] left-[71px] z-20 h-7">
              <WindowButtons />
            </div>
          </>
        )}

        {/* Zoomed UI layer - 缩放所有 DOM UI 元素，不缩放 Canvas 画布 */}
        <div style={zoomStyle} className="pointer-events-none relative z-10 flex h-full w-full flex-col">
          <div
            data-pg-titlebar
            inert={isClassroomMode}
            className={cn("z-10 flex h-10 shrink-0 items-stretch transition-opacity", isClassroomMode && "opacity-0")}
          >
            <div
              className="scrollbar-hide pointer-events-auto flex h-full min-w-0 cursor-grab items-center overflow-x-auto px-1 active:cursor-grabbing sm:px-3"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) handleTitleBarMouseDown(event);
              }}
            >
              <div
                data-pg-titlebar-menu
                className="pointer-events-none flex h-full w-max shrink-0 items-center gap-1 *:pointer-events-auto"
                style={isMac ? { paddingLeft: "calc(64px / var(--pg-ui-scale))" } : undefined}
              >
                <ProjectSidebarToggle project={sidebarProject} />
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="text-muted-foreground size-8 shrink-0"
                      aria-label={t("open")}
                      onClick={() => {
                        void onOpenFile(undefined, "titlebar");
                      }}
                    >
                      <FolderOpen />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" sideOffset={6} followCursor={false}>
                    {t("open")}
                  </TooltipContent>
                </Tooltip>
                <GlobalMenu />
              </div>
            </div>
            <div data-pg-titlebar-tab-space className="h-full min-w-0 flex-1" />
            <div
              className={cn(
                "pointer-events-auto flex h-full min-w-max shrink-0 cursor-grab items-center justify-end gap-0.5 px-1 active:cursor-grabbing sm:px-3",
                showAIPanel && "w-[calc(var(--pg-ai-panel-width)/var(--pg-ui-scale))]",
              )}
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) handleTitleBarMouseDown(event);
              }}
            >
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="text-muted-foreground size-8 shrink-0"
                aria-label={t("settings")}
                title={t("settings")}
                onClick={() => {
                  void KeyBindsUI.execute("clickAppMenuSettingsButton", undefined, "menu");
                }}
              >
                <SettingsIcon />
              </Button>
              <div className="hidden sm:block">
                <ThemeModeSwitch />
              </div>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className={cn("size-8 shrink-0", showAIPanel ? "bg-accent text-foreground" : "text-muted-foreground")}
                disabled={!aiProject}
                aria-expanded={showAIPanel}
                aria-controls={aiProject && aiPanelOpen !== null ? "workspace-ai-panel" : undefined}
                aria-label={t("ai")}
                title={t("ai")}
                onClick={() => setAIPanelOpen(!showAIPanel)}
              >
                <PanelRight />
              </Button>
              {!isMac && <WindowButtons />}
            </div>
          </div>

          {/* 右键菜单 */}
          <ContextMenu modal={false}>
            <ContextMenuTrigger>
              <div ref={contextMenuTriggerRef} />
            </ContextMenuTrigger>
            {canvasContext && (
              <MyContextMenuContent project={canvasContext.project} location={canvasContext.location} />
            )}
          </ContextMenu>
        </div>

        {/* NOT zoomed - 使用固定/全屏定位的组件，缩放会破坏它们的坐标计算 */}
        <FloatingTabs zoomStyle={zoomStyle} onTabClose={closeTab} />
        {activeResourceTab instanceof Project && (
          <PasteAdjustmentButton key={activeResourceTab.id} project={activeResourceTab} />
        )}
        {sidebarProject && <LinkNodeEditor key={`link-node-${sidebarProject.id}`} project={sidebarProject} />}
        <PieMenu />

        {/* 右上角关闭的触发角 */}
        {isWindows && (
          <div
            className="absolute top-0 right-0 z-50 h-1 w-1 cursor-pointer rounded-bl-xl bg-red-600 transition-all hover:h-10 hover:w-10 hover:bg-yellow-500"
            onClick={() => getCurrentWindow().close()}
          ></div>
        )}
        {sidebarProject && <DropWindowCover key={sidebarProject.id} project={sidebarProject} />}

        <CommandPalette zoomStyle={zoomStyle} />
        <SettingsWindow />
        <RenderOverlays />
        {/* macOS uses native decorated-window resize regions; Tauri resize dragging is unsupported there. */}
        {!isMac && <WindowResizeHandles />}
      </div>
    </>
  );
}

function WindowResizeHandles() {
  const [enabled, setEnabled] = useState(false);
  const [hoveredDirection, setHoveredDirection] = useState<string | null>(null);

  useEffect(() => {
    const appWindow = getCurrentWindow();
    let disposed = false;
    const update = async () => {
      const [maximized, fullscreen, resizable] = await Promise.all([
        appWindow.isMaximized(),
        appWindow.isFullscreen(),
        appWindow.isResizable(),
      ]);
      if (!disposed) setEnabled(resizable && !maximized && !fullscreen);
    };
    const unlisten = appWindow.onResized(() => void update());
    void update();
    return () => {
      disposed = true;
      void unlisten.then((stop) => stop());
    };
  }, []);

  if (!enabled) return null;

  const handles = [
    ["North", "top-0 right-3 left-3 h-1.5 cursor-ns-resize", "h-0.5 w-10 rounded-full"],
    ["South", "bottom-0 right-3 left-3 h-1.5 cursor-ns-resize", "h-0.5 w-10 rounded-full"],
    ["West", "top-3 bottom-3 left-0 w-1.5 cursor-ew-resize", "h-10 w-0.5 rounded-full"],
    ["East", "top-3 bottom-3 right-0 w-1.5 cursor-ew-resize", "h-10 w-0.5 rounded-full"],
    ["NorthWest", "top-0 left-0 size-3 cursor-nwse-resize", "size-2 rounded-tl border-t-2 border-l-2"],
    ["NorthEast", "top-0 right-0 size-3 cursor-nesw-resize", "size-2 rounded-tr border-t-2 border-r-2"],
    ["SouthWest", "bottom-0 left-0 size-3 cursor-nesw-resize", "size-2 rounded-bl border-b-2 border-l-2"],
    ["SouthEast", "bottom-0 right-0 size-3 cursor-nwse-resize", "size-2 rounded-br border-b-2 border-r-2"],
  ] as const;

  return handles.map(([direction, area, grip]) => (
    <div
      key={direction}
      aria-hidden="true"
      className={cn("absolute z-50 flex touch-none items-center justify-center", area)}
      onPointerEnter={() => setHoveredDirection(direction)}
      onPointerMove={() => setHoveredDirection(direction)}
      onPointerLeave={() => setHoveredDirection((current) => (current === direction ? null : current))}
      onPointerCancel={() => setHoveredDirection(null)}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        void getCurrentWindow().startResizeDragging(direction);
      }}
    >
      <span
        className={cn(
          "border-foreground/50 cursor-inherit pointer-events-none transition-opacity",
          hoveredDirection === direction ? "opacity-100" : "opacity-0",
          direction.length <= 5 && "bg-foreground/50",
          grip,
        )}
      />
    </div>
  ));
}

/**
 * 窗口右上角的最小化，最大化，关闭等按钮
 */
function WindowButtons() {
  const [maximized] = useAtom(isWindowMaxsizedAtom);
  const [isClickThroughEnabled] = useAtom(isClickThroughEnabledAtom);

  return (
    <div className={cn("flex h-full items-center", !isMac && "rounded-full [&_button]:rounded-full")}>
      {isClickThroughEnabled && <span className="text-destructive font-bold">Alt + 2关闭窗口穿透点击</span>}
      {!isMac && (
        <span className="flex h-full flex-row sm:gap-1">
          {/* 最小化 */}
          <Button
            className="size-4 sm:h-full sm:w-6"
            variant="ghost"
            size="icon"
            onClick={() => getCurrentWindow().minimize()}
          >
            <Minus strokeWidth={3} />
          </Button>
          {/* 最大化/还原 */}
          {maximized ? (
            <Button
              className="size-4 sm:h-full sm:w-6"
              variant="ghost"
              size="icon"
              onClick={() => getCurrentWindow().unmaximize()}
            >
              <Copy className="size-3" strokeWidth={3} />
            </Button>
          ) : (
            <Button
              className="size-4 sm:h-full sm:w-6"
              variant="ghost"
              size="icon"
              onClick={() => getCurrentWindow().maximize()}
            >
              <Square className="size-3" strokeWidth={4} />
            </Button>
          )}
          {/* 关闭 */}
          <Button
            className="size-4 sm:h-full sm:w-6"
            variant="ghost"
            size="icon"
            onClick={() => getCurrentWindow().close()}
          >
            <X strokeWidth={3} />
          </Button>
        </span>
      )}
    </div>
  );
}

export function Catch() {
  return <></>;
}
