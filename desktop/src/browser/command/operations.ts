/**
 * The operations that dokod-browser asks for and what each takes. The cloud Browser has the
 * same ones: both read them from operations.json of the page driver.
 */

import operations from "@dokod/page-driver/operations.json" with { type: "json" };

interface Schema {
  readonly type?: string;
  readonly properties?: Readonly<Record<string, Schema>>;
  readonly required?: readonly string[];
  readonly items?: Schema;
  readonly enum?: readonly unknown[];
  readonly const?: unknown;
  readonly default?: unknown;
  readonly pattern?: string;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly minItems?: number;
  readonly maxItems?: number;
  /** Set on what one of the two browsers does not have. */
  readonly only?: { readonly host: string };
}

export type Operation = keyof typeof operations;

/** What the caller got wrong, in words for the Agent. */
export class InvalidArguments extends Error {}

export function isOperation(name: string): name is Operation {
  return Object.hasOwn(operations, name);
}

/** Whether an operation may have changed something when it is not known how it ended. */
export const isWriteOperation = (name: string): boolean => !name.endsWith(" list");

/** The arguments of an operation, checked and with the defaults filled in. The tab comes with the request instead. */
export function readArguments(operation: Operation, input: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const { tab_id: _tab, ...properties } = (operations[operation] as Schema).properties!;
  const required = (operations[operation] as Schema).required?.filter((name) => name !== "tab_id");
  return readObject(input, { properties, required }, "");
}

function readObject(input: Readonly<Record<string, unknown>>, { properties = {}, required = [] }: Schema, prefix: string): Record<string, unknown> {
  const known = Object.entries(properties).filter(([, { only }]) => (only?.host ?? "local") === "local");
  const unknown = Object.keys(input).find((name) => !known.some(([other]) => other === name));
  if (unknown !== undefined) throw new InvalidArguments(`${prefix}${unknown} is not an argument of this command`);
  const output: Record<string, unknown> = {};
  for (const [name, schema] of known) {
    const value = input[name] ?? schema.default;
    if (value !== undefined) output[name] = read(value, schema, prefix + name);
    else if (required.includes(name)) throw new InvalidArguments(`${prefix}${name} is required`);
  }
  return output;
}

function read(value: unknown, schema: Schema, name: string): unknown {
  const need = (met: boolean, rule: string) => {
    if (!met) throw new InvalidArguments(`${name} must be ${rule}`);
  };
  const { minimum = -Infinity, maximum = Infinity, minLength = 0, maxLength = Infinity, minItems = 0, maxItems = Infinity } = schema;
  if (schema.const !== undefined) need(value === schema.const, String(schema.const));
  if (schema.enum) need(schema.enum.includes(value), schema.enum.join(" or "));
  switch (schema.type) {
    case "boolean":
      need(typeof value === "boolean", "true or false");
      return value;
    case "integer":
      need(Number.isInteger(value) && (value as number) >= minimum && (value as number) <= maximum, `a whole number from ${minimum} to ${maximum}`);
      return value;
    case "string": {
      need(typeof value === "string", "a text");
      const text = value as string;
      need(text.trim().length >= minLength, "a text that is not blank");
      need([...text].length <= maxLength, `at most ${maxLength} characters long`);
      if (schema.pattern) need(new RegExp(schema.pattern, "u").test(text), `like ${schema.pattern}`);
      return text;
    }
    case "array":
      need(Array.isArray(value) && value.length >= minItems && value.length <= maxItems, `a list of ${minItems} to ${maxItems} items`);
      return (value as unknown[]).map((item, index) => read(item, schema.items!, `${name}[${index}]`));
    case "object":
      need(typeof value === "object" && value !== null && !Array.isArray(value), "an object");
      return readObject(value as Record<string, unknown>, schema, `${name}.`);
    default:
      throw new Error(`operations.json has a type that is not known here: ${schema.type}`);
  }
}
