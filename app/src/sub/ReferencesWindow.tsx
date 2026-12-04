import { Button } from "@/components/ui/button";
import { Project } from "@/core/Project";
import { RecentFileManager } from "@/core/service/dataFileService/RecentFileManager";
import { createSubWindow } from "@/core/subWindowOpen";
import { activeResourceTabAtom } from "@/state";
import { PathString } from "@/utils/pathString";
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { useAtom } from "jotai";
import { RefreshCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { URI } from "vscode-uri";

export default function ReferencesWindow({
  project,
  currentProjectFileName,
}: {
  project: Project;
  currentProjectFileName: string;
}) {
  const [references, setReferences] = useState(project.references);
  const [isUpdating, setIsUpdating] = useState(false);

  async function refresh() {
    setIsUpdating(true);
    try {
      await project.referenceManager.updateCurrentProjectReference();
      setReferences({ ...project.references });
    } finally {
      setIsUpdating(false);
    }
  }

  useEffect(() => {
    setReferences({ ...project.references });
  }, [project]);

  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex justify-end">
        <Button onClick={refresh} variant="ghost" size="sm" disabled={isUpdating}>
          <RefreshCcw />
          刷新
        </Button>
      </div>
      {isUpdating ? (
        <div className="text-muted-foreground text-sm">正在刷新中...</div>
      ) : (
        <>
          {/* 引用信息展示 */}
          <div className="flex-1 overflow-y-auto">
            <div className="mb-4">
              <h3 className="mb-2 text-sm font-medium">直接引用</h3>
              {references.files.length === 0 ? (
                <p className="text-muted-foreground text-sm">当前项目中没有引用{currentProjectFileName}的文件</p>
              ) : (
                <div className="flex flex-col gap-1">
                  {references.files.map((filePath) => {
                    const fileName = PathString.getFileNameFromPath(filePath);
                    return (
                      <button
                        type="button"
                        key={filePath}
                        className="hover:bg-accent flex w-full min-w-0 flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-left text-sm"
                        onClick={() => project.referenceManager.jumpToReferenceLocation(fileName, "")}
                      >
                        <span className="w-full truncate font-medium">{fileName}</span>
                        <span className="text-muted-foreground w-full truncate text-xs" title={filePath}>
                          {filePath}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <h3 className="mb-2 text-sm font-medium">分组引用</h3>
              {Object.keys(references.sections).length === 0 ? (
                <p className="text-muted-foreground text-sm">{currentProjectFileName}中没有被引用的Section</p>
              ) : (
                <div className="flex flex-col gap-3">
                  {Object.entries(references.sections).map(([referencedSectionName, sections]) => (
                    <div key={referencedSectionName}>
                      <div
                        className="text-select-option-text truncate rounded p-1 text-sm font-medium"
                        title={referencedSectionName}
                      >
                        {referencedSectionName}
                      </div>
                      <div className="my-1 ml-3 flex flex-col gap-1 border-l pl-2">
                        {sections.map((fileName) => (
                          <button
                            type="button"
                            onClick={() =>
                              project.referenceManager.jumpToReferenceLocation(fileName, referencedSectionName)
                            }
                            key={fileName}
                            className="hover:bg-accent truncate rounded-md px-2 py-1.5 text-left text-sm"
                            title={fileName}
                          >
                            {fileName}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function SectionReferencePanel(props: { currentProjectFileName: string; sectionName: string }) {
  // const currentProjectFileName = props.currentProjectFileName;
  const sectionName = props.sectionName;
  const [tab] = useAtom(activeResourceTabAtom);
  const project = tab instanceof Project ? tab : undefined;
  if (!project) return <></>;
  const [references, setReferences] = useState(project.references);
  const [isUpdating, setIsUpdating] = useState(false);

  async function refresh() {
    setIsUpdating(true);
    await project?.referenceManager.updateOneSectionReferenceInfo(
      await RecentFileManager.getRecentFiles(),
      sectionName,
    );
    setReferences({ ...project!.references });
    setIsUpdating(false);
  }

  useEffect(() => {
    setReferences({ ...project!.references });
  }, []);

  return (
    <div className="flex flex-col gap-2 p-2">
      {isUpdating ? (
        <span>正在刷新中...</span>
      ) : (
        <>
          {references.sections[sectionName] &&
            references.sections[sectionName].map((fileName) => (
              <div
                onClick={() => project.referenceManager.jumpToReferenceLocation(fileName, sectionName)}
                key={fileName}
                className="border-muted text-select-option-text w-full cursor-pointer rounded p-1 text-sm hover:ring"
              >
                {fileName}
              </div>
            ))}
          <Button onClick={refresh} variant="outline">
            <RefreshCcw />
            刷新
          </Button>
        </>
      )}
    </div>
  );
}

SectionReferencePanel.open = (currentURI: URI, sectionName: string, sectionViewLocation: Vector) => {
  const fileName = PathString.getFileNameFromPath(currentURI.path);
  createSubWindow("SectionReferencePanel", {
    reuseKey: `SectionReferencePanel:${currentURI.toString()}:${sectionName}`,
    title: `引用它的地方`,
    contextTarget: "activeResourceTab",
    children: <SectionReferencePanel currentProjectFileName={fileName} sectionName={sectionName} />,
    rect: new Rectangle(sectionViewLocation, new Vector(150, 150)),
    closeWhenClickOutside: true,
    closeWhenClickInside: true,
  });
};
