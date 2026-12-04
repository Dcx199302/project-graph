import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { LineEdge } from "@/core/stage/stageObject/association/LineEdge";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { DetailsManager } from "@/core/stage/stageObject/tools/entityDetailsManager";
import { Vector } from "@graphif/data-structures";
import { parseMarkdownDocument, type MarkdownNode } from "@/utils/markdownParse";
import { BaseImporter } from "./BaseImporter";
import { Rectangle } from "@graphif/shapes";

export class MarkdownImporter extends BaseImporter {
  public import(markdownText: string, diffLocation: Vector = Vector.getZero(), autoLayout = true): void {
    const { headings, preamble } = parseMarkdownDocument(markdownText);
    if (headings.length === 0) return;
    let yIndex = 0;
    const addNode = (markdownNode: MarkdownNode, depth: number, parent?: TextNode): TextNode => {
      const node = new TextNode(this.project, {
        text: markdownNode.title,
        details: DetailsManager.markdownToDetails(markdownNode.content),
        collisionBox: new CollisionBox([
          new Rectangle(diffLocation.add(new Vector(depth * 50, yIndex++ * 100)), Vector.same(100)),
        ]),
      });
      this.project.stageManager.add(node, true);
      if (parent) {
        this.project.stageManager.add(
          new LineEdge(this.project, {
            associationList: [parent, node],
            targetRectangleRate: new Vector(0.01, 0.5),
            sourceRectangleRate: new Vector(0.99, 0.5),
          }),
          true,
        );
      }
      for (const child of markdownNode.children) addNode(child, depth + 1, node);
      return node;
    };
    const documentRoot =
      headings.length === 1 && !preamble
        ? headings[0]
        : { title: preamble.split(/\r?\n/)[0].slice(0, 80) || "Markdown", content: preamble, children: headings };
    const root = addNode(documentRoot, 0);
    this.project.stageManager.updateReferences();
    if (autoLayout) this.project.autoAlign.autoLayoutSelectedFastTreeMode(root);
    this.project.historyManager.recordStep();
  }
}
