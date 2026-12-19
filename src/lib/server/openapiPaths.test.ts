import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "../../..");
const apiRoot = path.join(repoRoot, "src/app/api");
const openApiPath = path.join(repoRoot, "openapi.yaml");

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

function walkRouteFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...walkRouteFiles(full));
    } else if (entry.name === "route.ts") {
      found.push(full);
    }
  }
  return found;
}

function openApiPathFromRouteFile(file: string): string | null {
  const relative = path.relative(apiRoot, path.dirname(file));
  if (relative === "auth/[...all]") return null;
  const segments = relative.split(path.sep).map((segment) => {
    const dynamic = segment.match(/^\[(.+)\]$/);
    return dynamic ? `{${dynamic[1]}}` : segment;
  });
  return `/api/${segments.join("/")}`;
}

function exportedMethods(source: string): string[] {
  const methods = new Set<string>();
  for (const method of HTTP_METHODS) {
    const declared = new RegExp(
      `export\\s+(?:async\\s+)?(?:function|const)\\s+${method}\\b`,
    );
    if (declared.test(source)) methods.add(method);
  }
  return [...methods];
}

function openApiOperations(yaml: string): Map<string, Set<string>> {
  const operations = new Map<string, Set<string>>();
  let currentPath: string | null = null;
  let inPaths = false;

  for (const line of yaml.split("\n")) {
    if (line === "paths:") {
      inPaths = true;
      continue;
    }
    if (inPaths && line === "components:") break;
    if (!inPaths) continue;

    const pathMatch = line.match(/^  (\/[^:]+):$/);
    if (pathMatch) {
      currentPath = pathMatch[1] ?? null;
      if (currentPath) operations.set(currentPath, new Set());
      continue;
    }

    const methodMatch = line.match(/^    (get|post|put|patch|delete):$/);
    if (currentPath && methodMatch) {
      operations.get(currentPath)?.add(methodMatch[1]!.toUpperCase());
    }
  }

  return operations;
}

describe("openapi.yaml paths", () => {
  const yaml = readFileSync(openApiPath, "utf8");
  const documented = openApiOperations(yaml);
  const routeFiles = walkRouteFiles(apiRoot);

  it("lists every App Router API path and method", () => {
    for (const file of routeFiles) {
      const openApiPathName = openApiPathFromRouteFile(file);
      if (!openApiPathName) continue;

      const methods = exportedMethods(readFileSync(file, "utf8"));
      expect(documented.has(openApiPathName), file).toBe(true);
      for (const method of methods) {
        expect(
          documented.get(openApiPathName)?.has(method),
          `${method} ${openApiPathName}`,
        ).toBe(true);
      }
    }
  });

  it("does not list a Library or Account path that has no route file", () => {
    const implemented = new Set(
      routeFiles
        .map(openApiPathFromRouteFile)
        .filter((value): value is string => value !== null),
    );

    for (const documentedPath of documented.keys()) {
      if (documentedPath.startsWith("/api/auth/")) continue;
      expect(implemented.has(documentedPath), documentedPath).toBe(true);
    }
  });
});
