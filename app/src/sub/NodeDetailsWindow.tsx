import { BasicBlocksKit } from "@/components/editor/plugins/basic-blocks-kit";
import { BasicMarksKit } from "@/components/editor/plugins/basic-marks-kit";
import { CodeBlockKit } from "@/components/editor/plugins/code-block-kit";
import { FixedToolbarKit } from "@/components/editor/plugins/fixed-toolbar-kit";
import { FloatingToolbarKit } from "@/components/editor/plugins/floating-toolbar-kit";
import { FontKit } from "@/components/editor/plugins/font-kit";
import { LinkKit } from "@/components/editor/plugins/link-kit";
import { ListKit } from "@/components/editor/plugins/list-kit";
import { MathKit } from "@/components/editor/plugins/math-kit";
import { TableKit } from "@/components/editor/plugins/table-kit";
import { Editor, EditorContainer } from "@/components/ui/editor";
import type { Project } from "@/core/Project";
import type { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import { isEqual } from "lodash";
import { Plate, usePlateEditor } from "platejs/react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

function getSelection(project: Project) {
  const entities = project.stageManager.getSelectedEntities();
  const node = entities.length === 1 ? entities[0] : undefined;
  return {
    node,
    readOnly: !node || !project.copyEngine.canPaste || project.sectionMethods.isObjectBeLockedBySection(node),
  };
}

export default function NodeDetailsPanel({ project }: { project: Project }) {
  const { t } = useTranslation("nodeDetailsWindow");
  const [selection, setSelection] = useState(() => getSelection(project));
  const { node, readOnly } = selection;
  useEffect(() => {
    const refresh = () => {
      const next = getSelection(project);
      setSelection((current) => (current.node === next.node && current.readOnly === next.readOnly ? current : next));
    };
    const timer = setInterval(refresh, 100);
    project.on("stage-restored", refresh);
    project.on("stage-commit", refresh);
    return () => {
      clearInterval(timer);
      project.off("stage-restored", refresh);
      project.off("stage-commit", refresh);
    };
  }, [project]);

  return (
    <div data-pg-node-details className="flex h-full min-h-0 flex-col" onWheel={(event) => event.stopPropagation()}>
      <h2 className="border-border flex h-11 shrink-0 items-center border-b px-3.5 text-sm font-semibold">
        {t("title")}
      </h2>
      {node ? (
        <div className="min-h-0 flex-1">
          <NodeDetailsEditor key={node.uuid} project={project} node={node} readOnly={readOnly} />
        </div>
      ) : (
        <p className="text-muted-foreground px-4 py-5 text-sm">{t("selectNode")}</p>
      )}
    </div>
  );
}

function NodeDetailsEditor({ project, node, readOnly }: { project: Project; node: Entity; readOnly: boolean }) {
  const loadedDetails = useRef(node.details);
  const editor = usePlateEditor(
    {
      plugins: [
        ...FloatingToolbarKit,
        ...FixedToolbarKit,
        ...BasicMarksKit,
        ...BasicBlocksKit,
        ...FontKit,
        ...TableKit,
        ...MathKit,
        ...CodeBlockKit,
        ...ListKit,
        ...LinkKit,
      ],
      value: node.details,
    },
    [node],
  );

  useEffect(() => {
    loadedDetails.current = node.details;
    const refreshDetails = () => {
      if (loadedDetails.current === node.details || !project.stage.includes(node)) return;
      loadedDetails.current = node.details;
      editor.tf.setValue(node.details);
    };
    project.on("stage-commit", refreshDetails);
    return () => {
      project.off("stage-commit", refreshDetails);
    };
  }, [editor, node, project]);

  return (
    <Plate
      editor={editor}
      readOnly={readOnly}
      onValueChange={({ value }) => {
        if (readOnly || isEqual(node.details, value)) return;
        if (!project.stage.includes(node) || !project.copyEngine.canPaste) return;
        if (project.sectionMethods.isObjectBeLockedBySection(node)) return;
        loadedDetails.current = node.details = value;
        project.syncAssociationManager.syncFrom(node, "details");
        project.historyManager.recordStep();
        project.loop();
      }}
    >
      <EditorContainer>
        <Editor variant="nodeDetails" />
      </EditorContainer>
    </Plate>
  );
}
