import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Project } from "@/core/Project";
import { createSubWindow } from "@/core/subWindowOpen";
import { activeResourceTabAtom } from "@/state";
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { useAtom } from "jotai";
import { Angry, MousePointerClick, RefreshCcw, Smile, Table, Tags, Telescope } from "lucide-react";
import React from "react";
import { toast } from "sonner";

/**
 * 标签相关面板
 * @param param0
 */
export default function TagWindow({ project }: { project: Project }) {
  const [tagNameList, setTagNameList] = React.useState<
    { tagName: string; uuid: string; color: [number, number, number, number] }[]
  >([]);
  // 是否开启允许滑动移动摄像机
  const [isMouseEnterMoveCameraAble, setIsMouseEnterMoveCameraAble] = React.useState(false);
  // 是否开启透视
  const [isPerspective, setIsPerspective] = React.useState(false);

  const refreshTagNameList = React.useCallback(() => setTagNameList(project.tagManager.refreshTagNamesUI()), [project]);

  React.useEffect(() => {
    refreshTagNameList();
    project.on("stage-commit", refreshTagNameList).on("stage-restored", refreshTagNameList);
    return () => {
      project.off("stage-commit", refreshTagNameList).off("stage-restored", refreshTagNameList);
    };
  }, [project, refreshTagNameList]);

  const handleMoveCameraToTag = (tagUUID: string) => {
    return () => {
      // 跳转到对应位置
      project.tagManager.moveCameraToTag(tagUUID);
      project.controller.resetCountdownTimer();
    };
  };

  const handleMouseEnterTag = (tagUUID: string) => {
    return () => {
      if (isMouseEnterMoveCameraAble) {
        project.tagManager.moveCameraToTag(tagUUID);
        project.controller.resetCountdownTimer();
      }
    };
  };

  const handleClickAddTag = () => {
    // 检查是否有选中的entity或连线
    if (
      project.stageManager.getSelectedEntities().length === 0 &&
      project.stageManager.getSelectedAssociations().length === 0
    ) {
      toast.error("请先选中舞台上的物体, 选中后再点此按钮，即可添标签");
      return;
    }
    project.tagManager.changeTagBySelected();
    project.controller.resetCountdownTimer();
    refreshTagNameList();
  };

  return (
    <div className="flex h-full flex-col gap-2 p-3">
      <div className="flex flex-wrap gap-1.5">
        <Tooltip>
          <TooltipTrigger>
            <Button
              size="icon"
              variant="ghost"
              className="size-8"
              aria-label="添加或移除所选标签"
              onClick={handleClickAddTag}
            >
              <Tags />
            </Button>
          </TooltipTrigger>
          <TooltipContent>将选中的节点添加到标签，如果选中了已经是标签的节点，则会移出标签</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger>
            <Button size="icon" variant="ghost" className="size-8" aria-label="刷新标签" onClick={refreshTagNameList}>
              <RefreshCcw />
            </Button>
          </TooltipTrigger>
          <TooltipContent>如果舞台上的标签发生变更但此处未更新，可以手动刷新</TooltipContent>
        </Tooltip>

        {tagNameList.length >= 3 && (
          <Tooltip>
            <TooltipTrigger>
              <Button
                size="icon"
                variant="ghost"
                className="size-8"
                aria-label="悬停时跳转"
                aria-pressed={isMouseEnterMoveCameraAble}
                onClick={() => {
                  setIsMouseEnterMoveCameraAble(!isMouseEnterMoveCameraAble);
                }}
              >
                {isMouseEnterMoveCameraAble ? <Telescope /> : <MousePointerClick />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{isMouseEnterMoveCameraAble ? "快速瞭望模式" : "点击跳转模式"}</TooltipContent>
          </Tooltip>
        )}
        {tagNameList.length > 0 && (
          <Tooltip>
            <TooltipTrigger>
              <Button
                size="icon"
                variant="ghost"
                className="size-8"
                aria-label="透视标签"
                aria-pressed={isPerspective}
                onClick={() => {
                  setIsPerspective(!isPerspective);
                }}
              >
                {isPerspective ? <Angry /> : <Smile />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{isPerspective ? "透视已开启" : "开启透视眼"}</TooltipContent>
          </Tooltip>
        )}
        {tagNameList.length > 0 && (
          <Tooltip>
            <TooltipTrigger>
              <Button
                size="icon"
                variant="ghost"
                className="size-8"
                aria-label="拆分为独立标签按钮"
                onClick={() => {
                  let y = 0;
                  for (const tag of tagNameList) {
                    LittleTagWindow.open(tag.uuid, tag.tagName, 80, y);
                    y += 80;
                  }
                }}
              >
                <Table />
              </Button>
            </TooltipTrigger>
            <TooltipContent>分裂每个标签为单独的小按钮</TooltipContent>
          </Tooltip>
        )}
      </div>

      {/* 标签列表 */}
      {tagNameList.length === 0 ? (
        <p className="text-muted-foreground py-8 text-center text-sm">当前还没有标签</p>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
          {tagNameList.map((tag) => {
            return (
              <button
                type="button"
                key={tag.uuid}
                style={{ color: tag.color[3] === 0 ? "" : `rgba(${tag.color.join(",")})` }}
                className="hover:bg-accent focus-visible:ring-ring flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm focus-visible:ring-2 focus-visible:outline-none"
                onMouseEnter={handleMouseEnterTag(tag.uuid)}
                onClick={handleMoveCameraToTag(tag.uuid)}
              >
                <Tags className="size-4 shrink-0" />
                <span className="truncate" title={tag.tagName}>
                  {tag.tagName}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * 单个的标签成一个子窗口
 */
function LittleTagWindow({ uuid, tagName }: { uuid: string; tagName: string }) {
  const [tab] = useAtom(activeResourceTabAtom);
  const project = tab instanceof Project ? tab : undefined;
  if (!project) return <></>;
  const onClick = () => {
    project.tagManager.moveCameraToTag(uuid);
    project.controller.resetCountdownTimer();
  };
  return (
    <div className="cursor-pointer" onClick={onClick}>
      {tagName}
    </div>
  );
}

LittleTagWindow.open = (uuid: string, tagName: string, height: number, y: number) => {
  createSubWindow("LittleTagWindow", {
    reuseKey: `LittleTagWindow:${uuid}`,
    title: "",
    contextTarget: "activeResourceTab",
    children: <LittleTagWindow uuid={uuid} tagName={tagName} />,
    rect: new Rectangle(new Vector(100, y), new Vector(150, height)),
  });
};
