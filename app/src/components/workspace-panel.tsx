import type { Project } from "@/core/Project";
import { workspacePanelAtom, type WorkspacePanel } from "@/state";
import { cn } from "@/utils/cn";
import { useAtom } from "jotai";
import { FileText, PanelRight, SlidersHorizontal, Sparkles } from "lucide-react";
import { lazy, Suspense, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CanvasEditPanel } from "./toolbar-content";
import { Button } from "./ui/button";

const AIWindow = lazy(() => import("@/sub/AIWindow"));
const NodeDetailsPanel = lazy(() => import("@/sub/NodeDetailsWindow"));
const pages = [
  { page: "details", label: "nodeDetailsWindow:title", Icon: FileText },
  { page: "ai", label: "ai", Icon: Sparkles },
  { page: "edit", label: "editCanvas", Icon: SlidersHorizontal },
] as const;
type PanelProjects = Partial<Record<WorkspacePanel, Project>>;

export function WorkspacePanelControls({ projects, children }: { projects: PanelProjects; children: ReactNode }) {
  const { t } = useTranslation("canvasTabs");
  const [panel, setPanel] = useAtom(workspacePanelAtom);
  const visible = panel.open && !!projects[panel.page];

  return (
    <>
      {pages.map(({ page, label, Icon }) => {
        const selected = visible && page === panel.page;
        return (
          <Button
            key={page}
            type="button"
            size="icon"
            variant="ghost"
            className={cn("size-8 shrink-0", selected ? "bg-accent text-foreground" : "text-muted-foreground")}
            disabled={!projects[page]}
            aria-pressed={selected}
            aria-label={t(label)}
            title={t(label)}
            onClick={() => setPanel({ page, open: true })}
          >
            <Icon data-icon="inline-start" />
          </Button>
        );
      })}
      {children}
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className={cn("size-8 shrink-0", visible ? "bg-accent text-foreground" : "text-muted-foreground")}
        disabled={!projects[panel.page]}
        aria-expanded={visible}
        aria-controls={projects[panel.page] ? "workspace-right-panel" : undefined}
        aria-label={t(visible ? "collapseRightPanel" : "expandRightPanel")}
        title={t(visible ? "collapseRightPanel" : "expandRightPanel")}
        onClick={() => setPanel((current) => ({ ...current, open: !current.open }))}
      >
        <PanelRight data-icon="inline-start" />
      </Button>
    </>
  );
}

export function WorkspaceSidePanel({
  projects,
  page,
  visible,
}: {
  projects: PanelProjects;
  page: WorkspacePanel;
  visible: boolean;
}) {
  const { t } = useTranslation("canvasTabs");
  const showAI = visible && page === "ai";
  if (!projects.details && !projects.ai && !projects.edit) return null;

  return (
    <aside
      id="workspace-right-panel"
      aria-label={t(pages.find((item) => item.page === page)!.label)}
      hidden={!visible}
      className="bg-card border-border relative w-(--pg-right-panel-width) shrink-0 overflow-hidden border-l pt-[calc(2.5rem*var(--pg-ui-scale,1))] before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-[calc(2.5rem*var(--pg-ui-scale,1))] before:border-b"
    >
      {projects.ai && (
        <div data-pg-ai-panel hidden={!showAI} className="h-full">
          <Suspense>
            <AIWindow key={projects.ai.id} project={projects.ai} visible={showAI} />
          </Suspense>
        </div>
      )}
      {visible && page === "edit" && projects.edit && (
        <CanvasEditPanel key={projects.edit.id} project={projects.edit} />
      )}
      {visible && page === "details" && projects.details && (
        <Suspense>
          <NodeDetailsPanel key={projects.details.id} project={projects.details} />
        </Suspense>
      )}
    </aside>
  );
}
