import { Button } from "@/components/ui/button";
import { Project } from "@/core/Project";
import { ImageNode } from "@/core/stage/stageObject/entity/ImageNode";
import { useEffect, useState } from "react";
import { toast } from "sonner";

export default function BackgroundManagerWindow({ project }: { project: Project }) {
  const [backgroundImages, setBackgroundImages] = useState<ImageNode[]>([]);
  const [urls, setUrls] = useState(new Map<string, string>());
  const [brokenUuids, setBrokenUuids] = useState(new Set<string>());

  useEffect(() => {
    const refresh = () => setBackgroundImages(project.stageManager.getImageNodes().filter((node) => node.isBackground));
    refresh();
    project.on("stage-commit", refresh).on("stage-restored", refresh);
    return () => {
      project.off("stage-commit", refresh).off("stage-restored", refresh);
    };
  }, [project]);

  useEffect(() => {
    const newUrls = new Map<string, string>();
    for (const imageNode of backgroundImages) {
      const blob = project.attachments.get(imageNode.attachmentId);
      if (!blob) continue;
      newUrls.set(imageNode.uuid, URL.createObjectURL(blob));
    }
    setUrls(newUrls);
    setBrokenUuids((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set<string>();
      for (const uuid of prev) {
        if (backgroundImages.some((it) => it.uuid === uuid)) next.add(uuid);
      }
      return next;
    });
    return () => {
      newUrls.forEach((url) => {
        URL.revokeObjectURL(url);
      });
    };
  }, [project, backgroundImages]);

  const handleRemoveBackground = (imageNode: ImageNode) => {
    imageNode.isBackground = false;
    project.historyManager.recordStep();
    toast.success("已取消图片的背景化");
  };

  return (
    <div className="flex flex-col p-3">
      <div className="flex-1">
        {backgroundImages.length === 0 ? (
          <p className="text-muted-foreground py-8 text-center text-sm">当前舞台上没有背景化的图片</p>
        ) : (
          <div className="flex flex-col gap-2">
            {backgroundImages.map((imageNode) => (
              <div
                key={imageNode.uuid}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <div className="bg-muted relative flex size-10 shrink-0 items-center justify-center overflow-hidden rounded">
                    {urls.get(imageNode.uuid) && !brokenUuids.has(imageNode.uuid) ? (
                      <img
                        src={urls.get(imageNode.uuid)}
                        alt={imageNode.uuid}
                        className="h-full w-full object-cover"
                        onError={() => {
                          setBrokenUuids((prev) => new Set(prev).add(imageNode.uuid));
                        }}
                      />
                    ) : (
                      <span className="text-muted-foreground text-xs">
                        {imageNode.state === "notFound" ? "找不到" : "无预览"}
                      </span>
                    )}
                  </div>
                  <div>
                    <p className="font-medium">图片节点</p>
                    <p className="text-muted-foreground text-xs">{imageNode.uuid.substring(0, 8)}...</p>
                    <p className="text-muted-foreground text-xs">{imageNode.attachmentId.substring(0, 8)}...</p>
                  </div>
                </div>
                <Button variant="ghost" size="sm" onClick={() => handleRemoveBackground(imageNode)}>
                  取消背景化
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
