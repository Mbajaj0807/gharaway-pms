/** Minimal JSON Schema inferred from example values (draft 2020-12 subset). */
export type Schema = {
  type?: string | string[];
  format?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  anyOf?: Schema[];
  examples?: unknown[];
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;
const TIME = /^\d{2}:\d{2}(:\d{2})?$/;

export function inferSchema(value: unknown): Schema {
  if (value === null) return { type: "null" };
  if (Array.isArray(value)) {
    const items = value.map(inferSchema);
    return items.length ? { type: "array", items: items.reduce(mergeSchemas) } : { type: "array" };
  }
  switch (typeof value) {
    case "string": {
      const format = DATE_TIME.test(value)
        ? "date-time"
        : DATE.test(value)
          ? "date"
          : TIME.test(value)
            ? "time"
            : undefined;
      return format ? { type: "string", format } : { type: "string" };
    }
    case "number":
      return { type: Number.isInteger(value) ? "integer" : "number" };
    case "boolean":
      return { type: "boolean" };
    case "object": {
      const obj = value as Record<string, unknown>;
      const properties: Record<string, Schema> = {};
      for (const [k, v] of Object.entries(obj)) properties[k] = inferSchema(v);
      return { type: "object", properties, required: Object.keys(obj) };
    }
    default:
      return {};
  }
}

function typesOf(s: Schema): string[] {
  if (s.anyOf) return [];
  return s.type === undefined ? [] : Array.isArray(s.type) ? s.type : [s.type];
}

/** Merge two inferred schemas, e.g. the items of one array. */
export function mergeSchemas(a: Schema, b: Schema): Schema {
  const ta = typesOf(a);
  const tb = typesOf(b);

  // integer + number -> number
  const norm = (t: string[]) =>
    t.includes("number") && t.includes("integer") ? t.filter((x) => x !== "integer") : t;

  // Same single non-null type, or one side is just null.
  const nonNullA = ta.filter((t) => t !== "null");
  const nonNullB = tb.filter((t) => t !== "null");
  const nullable = ta.includes("null") || tb.includes("null");

  if (nonNullA.length <= 1 && nonNullB.length <= 1) {
    const base = nonNullA[0] ?? nonNullB[0];
    const other = nonNullB[0] ?? nonNullA[0];
    if (base === other || (base && !other) || (!base && other)) {
      const merged = mergeSame(nonNullA.length ? a : b, nonNullB.length ? b : a);
      if (nullable) {
        const t = typesOf(merged).filter((x) => x !== "null");
        merged.type = t.length ? [...t, "null"] : "null";
      }
      return merged;
    }
    if ((base === "integer" && other === "number") || (base === "number" && other === "integer")) {
      return { type: nullable ? ["number", "null"] : "number" };
    }
  }

  const all = norm([...new Set([...ta, ...tb])]);
  if (all.every((t) => !["object", "array"].includes(t))) return { type: all };
  return { anyOf: [a, b] };
}

function mergeSame(a: Schema, b: Schema): Schema {
  const type = typesOf(a)[0] ?? typesOf(b)[0];
  if (type === "object") {
    const props: Record<string, Schema> = { ...(a.properties ?? {}) };
    for (const [k, v] of Object.entries(b.properties ?? {})) {
      props[k] = props[k] ? mergeSchemas(props[k], v) : v;
    }
    const reqA = new Set(a.required ?? []);
    const required = (b.required ?? []).filter((k) => reqA.has(k));
    return { type: "object", properties: props, required };
  }
  if (type === "array") {
    if (a.items && b.items) return { type: "array", items: mergeSchemas(a.items, b.items) };
    return { type: "array", items: a.items ?? b.items };
  }
  if (type === "string" && a.format !== b.format) return { type: "string" };
  return { ...a };
}
