import { Button } from "@/components/ui/button";
import { Project } from "@/core/Project";
import { MouseLocation } from "@/core/service/controlService/MouseLocation";
import { ColorManager } from "@/core/service/feedbackService/ColorManager";
import { LineEdge } from "@/core/stage/stageObject/association/LineEdge";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { createSubWindow } from "@/core/subWindowOpen";
import { TabWorkspace } from "@/core/TabWorkspace";
import { activeResourceTabAtom } from "@/state";
import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { useAtom } from "jotai";
import { ArrowRightLeft, Blend, Pipette, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

/**
 * 上色盘面板
 * @param param0
 * @returns
 */
export default function ColorWindow() {
  const [currentColors, setCurrentColors] = useState<Color[]>([]);
  const [tab] = useAtom(activeResourceTabAtom);
  const project = tab instanceof Project ? tab : undefined;

  useEffect(() => {
    ColorManager.getUserEntityFillColors().then((colors) => {
      setCurrentColors(colors);
    });
  }, []);

  const handleChangeColor = (color: Color) => () => project?.stageObjectColorManager.setSelectedStageObjectColor(color);

  return (
    <div className="flex flex-col">
      {/* 官方提供的默认颜色 */}
      <div className="flex flex-wrap items-center justify-center">
        <div
          className="m-1 h-5 w-5 cursor-pointer rounded bg-red-500 hover:scale-125"
          onClick={handleChangeColor(new Color(239, 68, 68))}
          onMouseEnter={handleChangeColor(new Color(239, 68, 68))}
        />
        <div
          className="m-1 h-5 w-5 cursor-pointer rounded bg-yellow-500 hover:scale-125"
          onClick={handleChangeColor(new Color(234, 179, 8))}
          onMouseEnter={handleChangeColor(new Color(234, 179, 8))}
        />
        <div
          className="m-1 h-5 w-5 cursor-pointer rounded bg-green-600 hover:scale-125"
          onClick={handleChangeColor(new Color(22, 163, 74))}
          onMouseEnter={handleChangeColor(new Color(22, 163, 74))}
        />
        <div
          className="m-1 h-5 w-5 cursor-pointer rounded bg-blue-500 hover:scale-125"
          onClick={handleChangeColor(new Color(59, 130, 246))}
          onMouseEnter={handleChangeColor(new Color(59, 130, 246))}
        />
        <div
          className="m-1 h-5 w-5 cursor-pointer rounded bg-purple-500 hover:scale-125"
          onClick={handleChangeColor(new Color(168, 85, 247))}
          onMouseEnter={handleChangeColor(new Color(168, 85, 247))}
        />
        {/* 清除颜色 */}
        <div
          className="m-1 h-5 w-5 animate-pulse cursor-pointer rounded bg-transparent text-center text-sm hover:scale-125"
          onClick={handleChangeColor(Color.Transparent)}
          onMouseEnter={handleChangeColor(Color.Transparent)}
        >
          <Blend className="h-5 w-5" />
        </div>
      </div>
      {/* 按钮 */}
      <div className="flex flex-wrap items-center justify-center">
        {/* 临时自定义 */}
        <input
          type="color"
          id="colorPicker"
          defaultValue="#ff0000"
          onChange={(e) => project?.stageObjectColorManager.setSelectedStageObjectColor(Color.fromHex(e.target.value))}
          onClick={(e) => e.stopPropagation()}
        ></input>
        <Button
          onClick={() => {
            if (project) TabWorkspace.showProjectPanel(project.id, "colors");
          }}
        >
          打开颜色管理
        </Button>
      </div>
      {currentColors.length > 0 && (
        <div className="flex max-w-64 flex-1 flex-wrap items-center justify-center">
          {currentColors.map((color) => (
            <div
              className="m-1 h-5 w-5 cursor-pointer rounded hover:scale-125"
              key={color.toString()}
              style={{
                backgroundColor: `rgba(${color.r}, ${color.g}, ${color.b}, ${color.a})`,
              }}
              onClick={handleChangeColor(color)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

ColorWindow.open = () => {
  createSubWindow("ColorWindow", {
    title: "调色盘",
    contextTarget: "activeResourceTab",
    children: <ColorWindow />,
    rect: new Rectangle(MouseLocation.clientVector(), new Vector(256, 256)),
    closeWhenClickOutside: true,
    closeWhenClickInside: true,
  });
};

// ======= 颜色管理面板 =======

/**
 * 自定义颜色设置面板
 *
 *
 */
export function ColorManagerPanel({ project }: { project: Project }) {
  const [preAddColor, setPreAddColor] = useState("#000000");
  const [currentColorList, setCurrentColorList] = useState<Color[]>([]);
  useEffect(() => {
    const refresh = () => {
      void ColorManager.getUserEntityFillColors().then(setCurrentColorList);
    };
    refresh();
    return ColorManager.subscribe(refresh);
  }, []);

  return (
    <div className="flex flex-col gap-3 p-3">
      <div>
        <div className="flex flex-wrap items-center gap-1">
          {currentColorList.map((color) => (
            <ColorDotElement
              key={color.toString()}
              color={color}
              onclick={() => {
                const rgbSharpString = color.toHexString();
                if (rgbSharpString.length === 9) {
                  // 去掉透明度
                  setPreAddColor(rgbSharpString.slice(0, 7));
                }
              }}
            />
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="color"
          aria-label="添加颜色"
          value={preAddColor}
          onChange={(e) => {
            const color = e.target.value;
            setPreAddColor(color);
          }}
        ></input>
        <Button
          size="sm"
          onClick={() => {
            const color = new Color(
              parseInt(preAddColor.slice(1, 3), 16),
              parseInt(preAddColor.slice(3, 5), 16),
              parseInt(preAddColor.slice(5, 7), 16),
            );
            ColorManager.addUserEntityFillColor(color).then((res) => {
              // setPreAddColor(Color.getRandom().toHexString());
              if (!res) {
                toast.warning("颜色已存在");
              }
            });
          }}
        >
          添加颜色
        </Button>
      </div>

      <div className="flex flex-col items-start gap-1">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            const selectedStageObjects = project.stageManager.getSelectedStageObjects();
            if (selectedStageObjects.length === 0) {
              toast.warning("请先选择一个或多个有颜色的节点或连线");
              return;
            }
            selectedStageObjects.forEach((stageObject) => {
              if (stageObject instanceof TextNode) {
                ColorManager.addUserEntityFillColor(stageObject.color);
              } else if (stageObject instanceof Section) {
                ColorManager.addUserEntityFillColor(stageObject.color);
              } else if (stageObject instanceof LineEdge) {
                ColorManager.addUserEntityFillColor(stageObject.color);
              }
            });
          }}
        >
          <Pipette />
          添加所选颜色
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            ColorManager.organizeUserEntityFillColors();
          }}
        >
          <ArrowRightLeft />
          整理顺序
        </Button>
      </div>
    </div>
  );
}

function ColorDotElement({ color, onclick }: { color: Color; onclick: () => void }) {
  const label = color.toHexStringWithoutAlpha();
  return (
    <div className="group relative">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-8 border"
        style={{ backgroundColor: color.toString() }}
        aria-label={label}
        title={label}
        onClick={onclick}
      />
      <Button
        type="button"
        size="icon"
        variant="outline"
        className="absolute -top-1 -right-1 size-5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 [&_svg]:size-3"
        aria-label={`移除颜色 ${label}`}
        onClick={() => {
          void ColorManager.removeUserEntityFillColor(color);
        }}
      >
        <X />
      </Button>
    </div>
  );
}
