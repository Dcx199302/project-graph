import type { Project } from "@/core/Project";
import { AIObjectReferenceRegistry } from "@/core/service/dataManageService/aiEngine/AIObjectReferenceRegistry";
import { encode } from "@toon-format/toon";
import { tool, type ToolSet } from "ai";
import type { AICanvasActivity } from "./AICanvasActivity";
import {
  builtInToolCatalog,
  classifyBuiltInToolException,
  createLiveProjectBuiltInToolRuntimeHost,
  invokeBuiltInTool,
  type BuiltInToolExecutionContext,
} from "./BuiltInToolRegistry";

export function createBuiltInToolAgentTools(
  project: Project,
  references: AIObjectReferenceRegistry,
  activity?: AICanvasActivity,
): ToolSet {
  const host = createLiveProjectBuiltInToolRuntimeHost(project, references);
  const editsCanvas = (definition: (typeof builtInToolCatalog)[number]) =>
    definition.persistence === "project" || definition.persistence === "project-and-references";
  if (activity) {
    host.observeExecutor = (definition, execute) => (editsCanvas(definition) ? activity.observe(execute) : execute());
  }
  return Object.fromEntries(
    builtInToolCatalog.map((definition) => [
      definition.name,
      tool({
        description: definition.description,
        inputSchema: definition.inputSchema as any,
        execute: async (data: any, executionOptions?: BuiltInToolExecutionContext) => {
          const edit = editsCanvas(definition) ? activity?.start() : undefined;
          try {
            const result = await invokeBuiltInTool(definition.name, data, host, {
              abortSignal: executionOptions?.abortSignal,
              reportCanvasAddition: edit?.reportAddition,
            });
            return result ? encode(result) : "ok";
          } catch (error) {
            const classified = classifyBuiltInToolException(error);
            if (classified) {
              return encode({
                success: false,
                error: classified,
              });
            }
            throw error;
          } finally {
            edit?.finish();
          }
        },
        ...(definition.toModelOutput
          ? {
              toModelOutput: ({ output }: { output: any }) => definition.toModelOutput!(output),
            }
          : {}),
      }),
    ]),
  ) as ToolSet;
}
