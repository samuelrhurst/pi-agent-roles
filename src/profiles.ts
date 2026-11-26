import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSkillsFromDir, type Skill } from "@earendil-works/pi-coding-agent";

const thinkingLevels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingLevel = (typeof thinkingLevels)[number];
export type Profile = {
  enabled?: boolean;
  canBeMainAgent?: boolean;
  canBeSubagent?: boolean;
  description?: string;
  model?: string;
  thinkingLevel?: ThinkingLevel;
  systemPrompt?: string;
  skills?: string[];
  tools?: string[];
  subagents?: string[] | "disabled";
  bundledSkills?: Skill[];
};
export const builtinDir = fileURLToPath(new URL("../agents", import.meta.url));
const profileName = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const resourceName = /^[a-zA-Z0-9_][a-zA-Z0-9_.:-]*$/;
const fields = new Set(["enabled", "canBeMainAgent", "canBeSubagent", "description", "model", "thinkingLevel", "systemPrompt", "skills", "tools", "subagents"]);
function parseProfile(value: unknown): Profile {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("expected an agent object");
  const profile: Profile = { canBeMainAgent: true, canBeSubagent: true };
  for (const [key, field] of Object.entries(value)) {
    if (!fields.has(key)) throw new Error(`unknown field ${key}`);
    if (["enabled", "canBeMainAgent", "canBeSubagent"].includes(key)) {
      if (typeof field !== "boolean") throw new Error(`${key} must be true or false`);
    } else if (key === "subagents" && field === "disabled") {
      // Explicitly disable delegation.
    } else if (["skills", "tools", "subagents"].includes(key)) {
      const pattern = key === "subagents" ? profileName : resourceName;
      if (!Array.isArray(field) || field.some(item => typeof item !== "string" || !pattern.test(item) || (key === "subagents" && item === "off"))) throw new Error(`${key} must be an array of exact names${key === "subagents" ? ' or "disabled"' : ''}`);
    } else if (typeof field !== "string" || !field.trim()) throw new Error(`${key} must be nonempty text`);
    else if (key === "model" && !/^[^/\s]+\/\S+$/.test(field)) throw new Error("model must be an exact provider/model-id");
    else if (key === "thinkingLevel" && !thinkingLevels.includes(field as ThinkingLevel)) throw new Error("invalid thinkingLevel");
    Object.assign(profile, { [key]: field });
  }
  return profile;
}
export function loadProfiles(paths: string[]) {
  const profiles = new Map<string, Profile>();
  const errors: string[] = [];
  for (const root of [builtinDir, ...paths]) {
    if (!existsSync(root)) continue;
    let entries;
    try { entries = readdirSync(root, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name)); }
    catch (error) { errors.push(`${root}: ${(error as Error).message}`); continue; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const path = join(root, entry.name);
      try {
        if (!profileName.test(entry.name) || entry.name === "off") throw new Error("invalid or reserved agent ID");
        const profile = parseProfile(JSON.parse(readFileSync(join(path, "agent.json"), "utf8")));
        const skillDir = join(path, "skills");
        const loaded = existsSync(skillDir) ? loadSkillsFromDir({ dir: skillDir, source: "agent" }) : { skills: [], diagnostics: [] };
        if (loaded.diagnostics.length) throw new Error(loaded.diagnostics.map(d => d.message).join("; "));
        profile.bundledSkills = loaded.skills;
        profiles.set(entry.name, profile);
      } catch (error) { errors.push(`${path}: ${(error as Error).message}`); }
    }
  }
  for (const [name, profile] of profiles) {
    if (!Array.isArray(profile.subagents)) continue;
    for (const child of profile.subagents) {
      if (!profiles.has(child)) errors.push(`Agent ${name} lists undefined subagent ${child}`);
      else if (profiles.get(child)?.canBeSubagent === false) errors.push(`Agent ${name} lists main-only agent ${child} as a subagent`);
    }
  }
  return { profiles, errors };
}
export function allowedSubagents(profiles: Map<string, Profile>, active: string | undefined): string[] {
  const parent = active ? profiles.get(active) : undefined;
  if (!parent || parent.enabled === false || parent.subagents === "disabled") return [];
  const candidates = parent.subagents ?? [...profiles.keys()];
  return [...new Set(candidates)].filter(name => {
    const child = profiles.get(name);
    return child && child.enabled !== false && child.canBeSubagent !== false;
  });
}
export function splitModel(model: string): [string, string] {
  const slash = model.indexOf("/");
  return [model.slice(0, slash), model.slice(slash + 1)];
}
