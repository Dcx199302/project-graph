import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Dialog } from "@/components/ui/dialog";
import { Popover } from "@/components/ui/popover";
import { Project, ProjectState } from "@/core/Project";
import { open, save } from "@tauri-apps/plugin-dialog";
import { readFile, writeFile } from "@tauri-apps/plugin-fs";
import { BrushCleaning, FileOutput, Plus, RefreshCcw, Trash } from "lucide-react";
import mime from "mime";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";

export default function AttachmentsWindow({ project }: { project: Project }) {
  const { t } = useTranslation("projectSidebar");
  const [attachments, setAttachments] = useState(() => new Map(project.attachments));
  const [urls, setUrls] = useState(new Map<string, string>());

  const refresh = useCallback(() => setAttachments(new Map(project.attachments)), [project]);
  useEffect(() => {
    refresh();
    project.on("attachment-add", refresh).on("stage-restored", refresh);
    return () => {
      project.off("attachment-add", refresh).off("stage-restored", refresh);
    };
  }, [project, refresh]);

  useEffect(() => {
    const newUrls = new Map<string, string>();
    attachments.forEach((blob, id) => {
      const url = URL.createObjectURL(blob);
      newUrls.set(id, url);
    });
    setUrls(newUrls);

    return () => {
      newUrls.forEach((url) => {
        URL.revokeObjectURL(url);
      });
    };
  }, [attachments]);

  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          onClick={async () => {
            const path = await open();
            if (!path) return;
            const uuid = await Dialog.input("附件 ID", "如果不需要自定义就直接点确定", {
              defaultValue: crypto.randomUUID(),
            });
            if (!uuid) return;
            const u8a = await readFile(path);
            const blob = new Blob([new Uint8Array(u8a)], { type: mime.getType(path) || "application/octet-stream" });
            project.addAttachment(blob, uuid);
            refresh();
          }}
        >
          <Plus />
          添加
        </Button>
        <Button onClick={refresh} variant="ghost" size="sm">
          <RefreshCcw />
          刷新
        </Button>
        <Popover.Confirm
          title="清理附件"
          description="删除所有未被实体引用的附件，且此操作不可撤销，是否继续？"
          onConfirm={async () => {
            let deletedCount = 0;
            const referencedAttachmentIds = project.stageManager
              .getEntities()
              .map((it) => ("attachmentId" in it ? (it.attachmentId as string) : ""))
              .filter(Boolean);
            for (const id of project.attachments.keys()) {
              if (!referencedAttachmentIds.includes(id)) {
                project.attachments.delete(id);
                deletedCount++;
              }
            }
            if (deletedCount > 0) {
              project.projectState = ProjectState.Unsaved;
            }
            toast.success(`已清理 ${deletedCount} 个未被引用的附件`);
            refresh();
          }}
          destructive
        >
          <Button variant="ghost" size="sm">
            <BrushCleaning />
            清理
          </Button>
        </Popover.Confirm>
      </div>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
        {attachments.size === 0 && (
          <p className="text-muted-foreground py-8 text-center text-sm">{t("noAttachments")}</p>
        )}
        {attachments.entries().map(([id, blob]) => (
          <ContextMenu key={id}>
            {/* 非右键的直接展示部分 */}
            <ContextMenuTrigger>
              <Card className="min-w-0 gap-2 p-2">
                {/* <Separator /> */}
                {blob.type.startsWith("image") && (
                  <img src={urls.get(id)} alt={id} className="bg-muted h-24 w-full rounded-md object-contain" />
                )}
                <div className="flex flex-col gap-0.5">
                  <span className="text-muted-foreground truncate text-xs" title={id}>
                    {id}
                  </span>
                  <div className="flex flex-wrap gap-x-2 text-xs break-all">
                    <span>{blob.type}</span>
                    <span>{formatBytes(blob.size)}</span>
                  </div>
                </div>
              </Card>
            </ContextMenuTrigger>

            {/* 右键内容 */}
            <ContextMenuContent>
              <ContextMenuItem
                onClick={async () => {
                  const path = await save({
                    filters: [
                      {
                        name: blob.type,
                        extensions: [...(mime.getAllExtensions(blob.type) ?? [])],
                      },
                    ],
                  });
                  if (!path) return;
                  await writeFile(path, new Uint8Array(await blob.arrayBuffer()));
                }}
              >
                <FileOutput />
                导出
              </ContextMenuItem>
              <ContextMenuItem
                variant="destructive"
                onClick={async () => {
                  if (await Dialog.confirm("删除附件", "所有引用了此附件的实体将无法正常渲染", { destructive: true })) {
                    project.attachments.delete(id);
                    refresh();
                  }
                }}
              >
                <Trash />
                删除
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        ))}
      </div>
    </div>
  );
}

/** 将bytes转换为人类可读形式 */
function formatBytes(bytes: number, decimals = 2): string {
  if (bytes === 0) return "0 Bytes";
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ["Bytes", "KB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}
