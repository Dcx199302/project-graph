import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Project } from "@/core/Project";
import type { PasteAdjustment } from "@/core/service/dataManageService/copyEngine/copyEngine";
import { ChevronsUpDown } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

export function PasteAdjustmentButton({ project }: { project: Project }) {
  const { t } = useTranslation("clipboard");
  const [adjustment, setAdjustment] = useState<PasteAdjustment>();
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ x: number; y: number }>();

  useEffect(() => {
    const update = (next?: PasteAdjustment) => {
      setOpen(false);
      setAdjustment(next);
    };
    project.on("paste-adjustment", update);
    return () => {
      project.off("paste-adjustment", update);
    };
  }, [project]);

  useEffect(() => {
    if (!adjustment) return;
    let frame: number;
    const update = () => {
      const view = project.renderer.transformWorld2View(adjustment.location);
      const { x, y } = project.canvas.viewToClient(view);
      const rect = project.canvas.element.getBoundingClientRect();
      const next = {
        x: Math.max(rect.left, Math.min(x, rect.right - 170)),
        y: Math.max(rect.top + 8, Math.min(y - 36, rect.bottom - 36)),
      };
      setPosition((previous) => (previous?.x === next.x && previous.y === next.y ? previous : next));
      frame = requestAnimationFrame(update);
    };
    update();
    return () => cancelAnimationFrame(frame);
  }, [adjustment, project]);

  if (!adjustment || !position) return null;
  return (
    <div className="fixed z-40" style={{ left: position.x, top: position.y }}>
      <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="outline" className="shadow-sm">
            {t("changePaste")}
            <ChevronsUpDown data-icon="inline-end" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {adjustment.choices.map((format) => (
            <DropdownMenuItem key={format} onSelect={() => adjustment.apply(format)}>
              {t("format." + format)}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
