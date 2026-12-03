import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  analyzeGraphStructures,
  type GraphStructure,
  type GraphStructureType,
} from "@/core/algorithm/graphStructureAnalysis";
import { Project } from "@/core/Project";
import { RectangleFadeEffect } from "@/core/service/feedbackService/effectEngine/concrete/RectangleFadeEffect";
import { ConnectableAssociation } from "@/core/stage/stageObject/abstract/Association";
import { createSubWindow } from "@/core/subWindowOpen";
import { activeResourceTabAtom } from "@/state";
import { cn } from "@/utils/cn";
import { Color, ProgressNumber, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { useAtom } from "jotai";
import { ListTree, RefreshCcw, SquareDashedMousePointer } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import i18next from "i18next";

const TYPE_BADGE_CLASS: Record<GraphStructureType, string> = {
  isolated: "bg-muted text-muted-foreground",
  path: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
  star: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  tree: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  dag: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
  cyclic: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
};

export default function OutlineWindow() {
  const [tab] = useAtom(activeResourceTabAtom);
  return tab instanceof Project ? <ProjectOutline key={tab.id} project={tab} /> : null;
}

function ProjectOutline({ project }: { project: Project }) {
  const { t } = useTranslation("outlinePanel");
  const [structures, setStructures] = useState<GraphStructure[]>([]);
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);

  const refresh = useCallback(() => {
    const entities = project.stageManager.getConnectableEntity();
    const associations = project.stageManager
      .getAssociations()
      .filter((item): item is ConnectableAssociation => item instanceof ConnectableAssociation);
    const result = analyzeGraphStructures(entities, associations, (entity) =>
      project.contentSearch.getStageObjectText(entity),
    );
    setStructures(result);
  }, [project]);

  useEffect(() => {
    refresh();
    let frame = 0;
    const scheduleRefresh = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        refresh();
      });
    };
    project.on("stage-commit", scheduleRefresh).on("stage-restored", scheduleRefresh);
    return () => {
      cancelAnimationFrame(frame);
      project.off("stage-commit", scheduleRefresh).off("stage-restored", scheduleRefresh);
    };
  }, [project, refresh]);

  const entries = useMemo(
    () =>
      structures.map((structure) => {
        const sections: string[] = [];
        for (let section = structure.titleEntity.parentSection; section; section = section.parentSection) {
          if (section.text.trim()) sections.unshift(section.text.trim());
        }
        return {
          structure,
          path: sections.join(" / "),
          search: [
            structure.title,
            ...sections,
            ...structure.nodes.map((node) => project.contentSearch.getStageObjectText(node)),
          ]
            .join("\n")
            .toLocaleLowerCase(),
        };
      }),
    [project, structures],
  );
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const visibleEntries = entries.filter(({ search }) => terms.every((term) => search.includes(term)));
  const nodeCount = visibleEntries.reduce((total, { structure }) => total + structure.nodeCount, 0);

  const focusStructure = (structure: GraphStructure, select: boolean) => {
    project.controller.resetCountdownTimer();
    const nodes = new Set(
      structure.nodes.map((node) => {
        let visible = node;
        while (visible.isHiddenBySectionCollapse && visible.parentSection) visible = visible.parentSection;
        return visible;
      }),
    );
    const associations = structure.associations.filter((edge) => edge.associationList.every((node) => nodes.has(node)));
    if (select) {
      project.stageManager.clearSelectAll();
      for (const node of nodes) node.isSelected = true;
      for (const association of associations) association.isSelected = true;
    }
    setActiveId(structure.id);
    const rectangles = [
      ...Array.from(nodes, (node) => node.collisionBox.getRectangle()),
      ...associations.filter((item) => item.isPhysical).map((item) => item.collisionBox.getRectangle()),
    ];
    const bounding = Rectangle.getBoundingRectangle(rectangles);
    project.camera.resetByRectangle(bounding);
    if (!select && !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
      const color = project.stageStyleManager.currentStyle.CollideBoxSelected;
      project.effects.addEffect(
        new RectangleFadeEffect(new ProgressNumber(0, 18), bounding, Color.Transparent, color, 2),
      );
    }
  };

  return (
    <div className="flex h-full flex-col gap-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-muted-foreground flex items-center gap-1.5 text-xs">
          <ListTree className="size-3.5" />
          <span>
            {t("structures", { count: visibleEntries.length })}
            {nodeCount > 0 && ` · ${t("nodes", { count: nodeCount })}`}
          </span>
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button size="icon" variant="outline" className="size-7" aria-label={t("refresh")} onClick={refresh}>
              <RefreshCcw className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t("refresh")}</TooltipContent>
        </Tooltip>
      </div>
      <Input
        aria-label={t("search")}
        placeholder={t("search")}
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />

      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
        {visibleEntries.length === 0 && (
          <div className="text-muted-foreground py-8 text-center text-sm" role="status">
            {t(structures.length ? "noMatches" : "empty")}
          </div>
        )}
        {visibleEntries.map(({ structure, path }) => (
          <div
            key={structure.id}
            className={cn(
              "hover:bg-accent/50 flex w-full items-center gap-1 rounded-md border pr-1 transition-colors",
              activeId === structure.id && "bg-accent/60 border-ring/40",
            )}
          >
            <button
              type="button"
              aria-current={activeId === structure.id}
              title={structure.title}
              className="focus-visible:ring-ring grid min-w-0 flex-1 gap-1 rounded-md px-2.5 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset"
              onClick={() => focusStructure(structure, false)}
            >
              <span className="truncate text-sm">{structure.title}</span>
              <span
                className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs"
                title={t("edges", { count: structure.edgeCount })}
              >
                <span className={cn("shrink-0 rounded px-1", TYPE_BADGE_CLASS[structure.type])}>
                  {t(`types.${structure.type}`)}
                </span>
                <span className="shrink-0 tabular-nums">{t("nodes", { count: structure.nodeCount })}</span>
                {path && (
                  <span className="truncate" title={path}>
                    {path}
                  </span>
                )}
              </span>
            </button>
            <Button
              size="icon"
              variant="ghost"
              className="size-7 shrink-0"
              title={t("select")}
              aria-label={t("selectTitle", { title: structure.title })}
              onClick={() => focusStructure(structure, true)}
            >
              <SquareDashedMousePointer className="size-3.5" />
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}

OutlineWindow.open = () => {
  createSubWindow("OutlineWindow", {
    title: i18next.t("outlinePanel:title"),
    contextTarget: "activeResourceTab",
    children: <OutlineWindow />,
    rect: new Rectangle(new Vector(100, 100), new Vector(320, 600)),
  });
};
