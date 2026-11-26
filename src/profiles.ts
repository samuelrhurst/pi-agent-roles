import { readFileSync } from "node:fs";
import { builtinProfiles } from "./builtins.ts";

const thinkingLevels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingLevel = (typeof thinkingLevels)[number];

export type Profile = {
  enabled?: boolean;
  scope?: "main" | "subagent" | "both";
  description?: string;
  model?: string;
  thinkingLevel?: ThinkingLevel;
  systemPrompt?: string;
  skills?: string[];
  tools?: string[];
  subagents?: string[];
};

const profileName = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const resourceName = /^[a-zA-Z0-9_][a-zA-Z0-9_.:-]*$/;
const fields = new Set(["enabled", "scope", "description", "model", "thinkingLevel", "systemPrompt", "skills", "tools", "subagents"]);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseProfile(value: unknown): Profile {
  if (!isObject(value)) throw new Error("expected a profile object");
  const profile: Profile = {};
  for (const [key, field] of Object.entries(value)) {
    if (!fields.has(key)) throw new Error(`unknown field ${key}`);
    switch (key) {
      case "enabled":
        if (typeof field !== "boolean") throw new Error("enabled must be true or false");
        profile.enabled = field;
        break;
      case "scope":
        if (field !== "main" && field !== "subagent" && field !== "both") {
          throw new Error('scope must be "main", "subagent", or "both"');
        }
        profile.scope = field;
        break;
      case "model":
        if (typeof field !== "string" || !/^[^/\s]+\/\S+$/.test(field)) {
          throw new Error("model must be an exact provider/model-id");
        }
        profile.model = field;
        break;
      case "thinkingLevel":
        if (!thinkingLevels.includes(field as ThinkingLevel)) {
          throw new Error(`thinkingLevel must be one of: ${thinkingLevels.join(", ")}`);
        }
        profile.thinkingLevel = field as ThinkingLevel;
        break;
      case "description":
      case "systemPrompt":
        if (typeof field !== "string" || !field.trim()) throw new Error(`${key} must be nonempty text`);
        profile[key] = field;
        break;
      case "skills":
      case "tools":
      case "subagents": {
        const pattern = key === "subagents" ? profileName : resourceName;
        if (!Array.isArray(field) || field.some((item) => typeof item !== "string" || !pattern.test(item))) {
          throw new Error(`${key} must be an array of exact names`);
        }
        profile[key] = [...new Set(field as string[])];
        break;
      }
    }
  }
  return profile;
}

/** Later files replace whole profiles. A bad override never silently falls back to a different profile. */
export function loadProfiles(paths: string[]): { profiles: Map<string, Profile>; defaultProfile?: string; errors: string[] } {
  const profiles = new Map(Object.entries(builtinProfiles));
  const errors: string[] = [];
  let defaultProfile: string | undefined;
  for (const path of paths) {
    let config: unknown;
    try {
      config = JSON.parse(readFileSync(path, "utf8"));
      if (!isObject(config)) throw new Error("expected an object keyed by profile name");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") errors.push(`${path}: ${(error as Error).message}`);
      continue;
    }
    for (const [name, value] of Object.entries(config)) {
      if (name === "defaultProfile") {
        defaultProfile = undefined;
        if (typeof value !== "string" || !profileName.test(value)) {
          errors.push(`${path}: defaultProfile must be a profile name or "off"`);
        } else if (value !== "off") {
          defaultProfile = value;
        }
        continue;
      }
      try {
        if (name === "off" || !profileName.test(name)) throw new Error("invalid or reserved profile name");
        profiles.set(name, parseProfile(value));
      } catch (error) {
        profiles.delete(name);
        errors.push(`${path} (${JSON.stringify(name)}): ${(error as Error).message}`);
      }
    }
  }
  for (const [name, profile] of profiles) {
    if (profile.enabled === false) continue;
    for (const child of profile.subagents ?? []) {
      const target = profiles.get(child);
      if (!target) errors.push(`Profile ${name} lists undefined subagent ${child}`);
      else if (target.enabled !== false && target.scope === "main") {
        errors.push(`Profile ${name} lists main-only profile ${child} as a subagent`);
      }
    }
  }
  return { profiles, defaultProfile, errors };
}

export function allowedSubagents(profiles: Map<string, Profile>, active: string | undefined): string[] {
  const parent = active ? profiles.get(active) : undefined;
  if (!parent || parent.enabled === false || parent.scope === "subagent") return [];
  return (parent.subagents ?? []).filter((name) => {
    const child = profiles.get(name);
    return child && child.enabled !== false && child.scope !== "main";
  });
}

export function splitModel(model: string): [provider: string, id: string] {
  const slash = model.indexOf("/");
  return [model.slice(0, slash), model.slice(slash + 1)];
}
