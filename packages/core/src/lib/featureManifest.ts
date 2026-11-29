import type { GridFeature, GridFeatureRequirement } from "../types/options";
import { satisfiesVersionRange } from "./semver";

export type GridFeatureIssueCode =
  | "DUPLICATE_FEATURE"
  | "FEATURE_CONFLICT"
  | "FEATURE_CYCLE"
  | "FEATURE_DEPENDENCY_SETUP_FAILED"
  | "INVALID_FEATURE_KEY"
  | "MISSING_FEATURE_DEPENDENCY"
  | "UNSUPPORTED_FEATURE_VERSION";

export interface GridFeatureIssue {
  code: GridFeatureIssueCode;
  feature?: string;
  dependency?: string;
  message: string;
}

export interface ResolvedGridFeatures<TData = any> {
  features: GridFeature<TData>[];
  issues: GridFeatureIssue[];
}

function normalizeFeatureRequirements(
  values: readonly (string | GridFeatureRequirement)[] | undefined
): GridFeatureRequirement[] {
  const seen = new Set<string>();
  const requirements: GridFeatureRequirement[] = [];
  for (const value of values ?? []) {
    const key = (typeof value === "string" ? value : value?.key ?? "").trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const version = typeof value === "object" ? value.version?.trim() : undefined;
    requirements.push(version ? { key, version } : { key });
  }
  return requirements;
}

interface FeatureEntry<TData> {
  key: string;
  feature: GridFeature<TData>;
  requires: GridFeatureRequirement[];
  /** Undefined before the dependency walk; false for rejected features. */
  ready?: boolean | "visiting";
}

/**
 * Validates and dependency-orders per-grid features before any setup side effect runs.
 * Invalid features are isolated instead of leaving a partially initialised extension graph.
 */
export function planGridFeatures<TData>(input: readonly GridFeature<TData>[]): { entries: FeatureEntry<TData>[]; issues: GridFeatureIssue[] } {
  const issues: GridFeatureIssue[] = [];
  const byKey = new Map<string, FeatureEntry<TData>>();
  for (const feature of input) {
    const key = typeof feature?.key === "string" ? feature.key.trim() : "";
    if (!key) {
      issues.push({ code: "INVALID_FEATURE_KEY", message: "GridFeature.key must be a non-empty string" });
      continue;
    }
    if (byKey.has(key)) {
      issues.push({ code: "DUPLICATE_FEATURE", feature: key, message: `Duplicate GridFeature key: ${key}` });
      continue;
    }
    byKey.set(key, { key, feature, requires: normalizeFeatureRequirements(feature.requires) });
  }

  validateDependencies(byKey, issues);
  const entries: FeatureEntry<TData>[] = [];
  const visit = (entry: FeatureEntry<TData>): boolean => {
    const { key, ready } = entry;
    if (ready === "visiting") {
      issues.push({ code: "FEATURE_CYCLE", feature: key, message: `GridFeature dependency cycle includes "${key}"` });
      return false;
    }
    if (ready !== undefined) return ready;
    entry.ready = "visiting";
    let valid = true;
    for (const dependency of entry.requires) {
      // validateDependencies already rejected features with missing dependencies.
      if (!visit(byKey.get(dependency.key)!)) valid = false;
    }
    if (valid) entries.push(entry);
    return entry.ready = valid;
  };

  for (const entry of byKey.values()) visit(entry);
  return { entries, issues };
}

function validateDependencies<TData>(
  byKey: ReadonlyMap<string, FeatureEntry<TData>>, issues: GridFeatureIssue[]
): void {
  for (const entry of byKey.values()) {
    const { key, feature, requires } = entry;
    const previousIssueCount = issues.length;
    for (const requirement of requires) {
      const dependency = byKey.get(requirement.key)?.feature;
      if (dependency && satisfiesVersionRange(dependency.version, requirement.version)) continue;
      const description = dependency
        ? `"${requirement.key}" ${requirement.version}, received ${dependency.version ?? "unversioned"}`
        : `missing feature "${requirement.key}"`;
      issues.push({
        code: dependency ? "UNSUPPORTED_FEATURE_VERSION" : "MISSING_FEATURE_DEPENDENCY",
        feature: key,
        dependency: requirement.key,
        message: `GridFeature "${key}" requires ${description}`
      });
    }
    for (const value of feature.conflicts ?? []) {
      const conflict = value.trim();
      if (!byKey.has(conflict)) continue;
      issues.push({
        code: "FEATURE_CONFLICT",
        feature: key,
        dependency: conflict,
        message: `GridFeature "${key}" conflicts with "${conflict}"`
      });
      break;
    }
    if (issues.length !== previousIssueCount) entry.ready = false;
  }
}

export function resolveGridFeatures<TData>(input: readonly GridFeature<TData>[]): ResolvedGridFeatures<TData> {
  const { entries, issues } = planGridFeatures(input);
  return { features: entries.map(({ feature }) => feature), issues };
}
