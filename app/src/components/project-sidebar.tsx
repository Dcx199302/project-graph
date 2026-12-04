import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Project } from "@/core/Project";
import { projectPanelAtom, type ProjectPanel } from "@/state";
import AttachmentsWindow from "@/sub/AttachmentsWindow";
import BackgroundManagerWindow from "@/sub/BackgroundManagerWindow";
import { ColorManagerPanel } from "@/sub/ColorWindow";
import FindWindow from "@/sub/FindWindow";
import { ProjectOutline } from "@/sub/OutlineWindow";
import ReferencesWindow from "@/sub/ReferencesWindow";
import TagWindow from "@/sub/TagWindow";
import { cn } from "@/utils/cn";
import { PathString } from "@/utils/pathString";
import { useAtom } from "jotai";
import { Images, Link, ListTree, Palette, PanelLeft, Paperclip, Search, Tag } from "lucide-react";
import { ToggleGroup } from "radix-ui";
import { useId, useRef } from "react";
import { useTranslation } from "react-i18next";

const icons = {
  search: Search,
  attachments: Paperclip,
  tags: Tag,
  outline: ListTree,
  references: Link,
  colors: Palette,
  background: Images,
} satisfies Record<ProjectPanel, typeof Paperclip>;

export function ProjectSidebarToggle({ project }: { project?: Project }) {
  const { t } = useTranslation("projectSidebar");
  const [selection, select] = useAtom(projectPanelAtom);
  const current = project && selection?.projectId === project.id ? selection : undefined;
  const expanded = Boolean(current && !current.collapsed);
  const label = t(expanded ? "collapse" : "expand");

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn("size-8 shrink-0", expanded ? "bg-accent text-foreground" : "text-muted-foreground")}
          disabled={!project}
          aria-label={label}
          aria-expanded={expanded}
          aria-controls={project ? `project-sidebar-${project.id}` : undefined}
          onClick={() => {
            if (project) select({ projectId: project.id, panel: current?.panel ?? "outline", collapsed: expanded });
          }}
        >
          <PanelLeft />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6} followCursor={false}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

export function ProjectSidebar({ project }: { project: Project }) {
  const { t } = useTranslation(["projectSidebar", "canvasTabs"]);
  const [selection, select] = useAtom(projectPanelAtom);
  const active = selection?.projectId === project.id && !selection.collapsed ? selection.panel : undefined;
  const contentId = useId();
  const headingId = useId();
  const activeIcon = useRef<HTMLButtonElement>(null);
  const collapse = () => {
    activeIcon.current?.focus({ preventScroll: true });
    if (active) select({ projectId: project.id, panel: active, collapsed: true });
  };

  return (
    <aside
      id={`project-sidebar-${project.id}`}
      aria-label={t("label")}
      className={cn(
        "bg-card border-border/70 col-start-1 row-start-2 flex min-h-0 flex-col border-r",
        active ? "w-[min(21rem,45cqw)]" : "w-11",
      )}
      style={{ zoom: "var(--pg-ui-scale, 1)" }}
      onKeyDown={(event) => {
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
        if (active && event.key === "Escape" && !event.defaultPrevented) {
          event.stopPropagation();
          collapse();
        } else if (
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "Enter", " "].includes(event.key)
        ) {
          event.stopPropagation();
        }
      }}
    >
      <ToggleGroup.Root
        type="single"
        aria-label={t("label")}
        value={active ?? ""}
        orientation={active ? "horizontal" : "vertical"}
        className={cn(
          "flex shrink-0 items-center p-1.5",
          active ? "border-border/70 flex-wrap gap-0.5 border-b" : "min-h-0 shrink flex-col gap-1 overflow-y-auto",
        )}
        onValueChange={(value) => {
          if (value) select({ projectId: project.id, panel: value as ProjectPanel });
        }}
      >
        {(Object.keys(icons) as ProjectPanel[]).map((panel) => {
          const Icon = icons[panel];
          const label = panel === "search" ? t("canvasTabs:search") : t(panel);
          return (
            <ToggleGroup.Item key={panel} value={panel} asChild>
              <Button
                ref={panel === active ? activeIcon : undefined}
                type="button"
                size="icon"
                variant="ghost"
                className={cn(
                  "text-muted-foreground hover:text-foreground data-[state=on]:bg-accent data-[state=on]:text-foreground h-7 shrink-0 transition-colors",
                  panel === active ? "w-auto gap-1 px-1.5 text-xs" : "size-7",
                )}
                id={panel === active ? headingId : undefined}
                aria-label={label}
                aria-controls={panel === active ? contentId : undefined}
              >
                <Icon />
                {panel === active && <span>{label}</span>}
              </Button>
            </ToggleGroup.Item>
          );
        })}
      </ToggleGroup.Root>
      {active && (
        <section id={contentId} aria-labelledby={headingId} className="flex min-h-0 flex-1 flex-col">
          <div key={active} className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto">
            {active === "search" && <FindWindow project={project} />}
            {active === "attachments" && <AttachmentsWindow project={project} />}
            {active === "tags" && <TagWindow project={project} />}
            {active === "outline" && <ProjectOutline project={project} />}
            {active === "references" &&
              (project.isDraft ? (
                <p className="text-muted-foreground px-3 py-4 text-sm">{t("saveForReferences")}</p>
              ) : (
                <ReferencesWindow
                  project={project}
                  currentProjectFileName={PathString.getFileNameFromPath(project.uri.path)}
                />
              ))}
            {active === "colors" && <ColorManagerPanel project={project} />}
            {active === "background" && <BackgroundManagerWindow project={project} />}
          </div>
        </section>
      )}
    </aside>
  );
}
