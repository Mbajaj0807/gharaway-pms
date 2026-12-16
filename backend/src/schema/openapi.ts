/** Helpers to pull one operation's schemas out of Repull's OpenAPI spec. */
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface OperationSchemas {
  specPath: string;
  method: string;
  operationId?: string;
  summary?: string;
  parameters: Json[];
  responses: Record<string, Json>;
}

/** Find the spec path matching a template, ignoring parameter names: /v1/x/{id} ~ /v1/x/{xId}. */
export function findSpecPath(spec: Json, template: string): string | undefined {
  const shape = (p: string) => p.replace(/\{[^}]+\}/g, "{}").replace(/\/+$/, "");
  const want = shape(template);
  return Object.keys(spec.paths ?? {}).find((p) => shape(p) === want);
}

/** Resolve local $refs (#/components/...), marking cycles instead of looping. */
export function resolveRefs(spec: Json, node: Json, seen: string[] = [], depth = 0): Json {
  if (depth > 25) return { $truncated: true };
  if (Array.isArray(node)) return node.map((n) => resolveRefs(spec, n, seen, depth + 1));
  if (!node || typeof node !== "object") return node;

  if (typeof node.$ref === "string") {
    const ref: string = node.$ref;
    if (seen.includes(ref)) return { $ref: ref, $circular: true };
    const target = lookupRef(spec, ref);
    if (target === undefined) return { $ref: ref, $unresolved: true };
    const name = ref.split("/").pop();
    const resolved = resolveRefs(spec, target, [...seen, ref], depth + 1);
    return resolved && typeof resolved === "object" && !Array.isArray(resolved)
      ? { $schemaName: name, ...resolved }
      : resolved;
  }

  const out: Json = {};
  for (const [k, v] of Object.entries(node)) out[k] = resolveRefs(spec, v, seen, depth + 1);
  return out;
}

function lookupRef(spec: Json, ref: string): Json {
  if (!ref.startsWith("#/")) return undefined;
  let cur: Json = spec;
  for (const raw of ref.slice(2).split("/")) {
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    cur = cur?.[key];
    if (cur === undefined) return undefined;
  }
  return cur;
}

export function operationSchemas(
  spec: Json,
  template: string,
  method = "get",
): OperationSchemas | undefined {
  const specPath = findSpecPath(spec, template);
  if (!specPath) return undefined;
  const item = spec.paths[specPath];
  const op = item?.[method];
  if (!op) return undefined;

  const responses: Record<string, Json> = {};
  for (const [code, resp] of Object.entries<Json>(op.responses ?? {})) {
    const r = resolveRefs(spec, resp);
    responses[code] = {
      description: r?.description,
      schema: r?.content?.["application/json"]?.schema ?? null,
    };
  }

  return {
    specPath,
    method,
    operationId: op.operationId,
    summary: op.summary,
    parameters: resolveRefs(spec, [...(item.parameters ?? []), ...(op.parameters ?? [])]),
    responses,
  };
}
