import { lstat, mkdir, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CONFIG_DIR_NAME, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { planToolName } from "./builtins.ts";

const topicPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

async function ensureDirectory(path: string) {
  try {
    await mkdir(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  // Do not follow existing symlinks or junctions out of the project.
  if (!(await lstat(path)).isDirectory() || await realpath(path) !== path) {
    throw new Error(`Plan storage must be a real directory: ${path}`);
  }
}

export function registerPlanTool(pi: ExtensionAPI, isPlanActive: () => boolean) {
  pi.registerTool({
    name: planToolName,
    label: "Save implementation plan",
    description: `Create a timestamped Markdown plan under ${CONFIG_DIR_NAME}/plans and return its path. Does not overwrite files.`,
    defaultActive: false,
    exposure: "model-only",
    executionMode: "sequential",
    parameters: Type.Object({
      topic: Type.String({ description: "Short lowercase slug, e.g. add-profile-picker", minLength: 1, maxLength: 64 }),
      markdown: Type.String({ description: "Complete Markdown plan", minLength: 1, maxLength: 32000 }),
    }),
    async execute(_id, { topic, markdown }, signal, _onUpdate, ctx) {
      if (!isPlanActive()) throw new Error("Only the plan profile can save a plan.");
      if (!topicPattern.test(topic) || topic.length > 64) throw new Error("Use a short topic slug, not a file path.");
      if (!markdown.trim() || markdown.includes("\0")) throw new Error("Provide a nonempty Markdown plan.");
      signal?.throwIfAborted();
      const root = await realpath(ctx.cwd);
      const config = join(root, CONFIG_DIR_NAME);
      const dir = join(config, "plans");
      await ensureDirectory(config);
      await ensureDirectory(dir);
      const stamp = new Date().toISOString().slice(0, 19).replace("T", "_").replaceAll(":", "");
      const base = `${stamp}-${topic}`;
      for (let suffix = 1; suffix <= 100; suffix++) {
        const name = `${base}${suffix === 1 ? "" : `-${suffix}`}.md`;
        const path = join(CONFIG_DIR_NAME, "plans", name);
        signal?.throwIfAborted();
        try {
          await writeFile(join(dir, name), `${markdown.trim()}\n`, { flag: "wx", mode: 0o600 });
          return { content: [{ type: "text", text: `Saved plan: ${path}` }], details: { path } };
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        }
      }
      throw new Error("Could not find an unused plan filename. Try a different topic.");
    },
  });
}
