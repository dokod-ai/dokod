export interface CssWorkspaceUrlReference {
  readonly end: number;
  readonly kind: "asset" | "import";
  readonly start: number;
  readonly url: string;
}

interface QuotedCssValue {
  readonly end: number;
  readonly value: string;
}

function isIdentifierCharacter(value: string | undefined): boolean {
  return value !== undefined && /[\w-]/u.test(value);
}

function consumeComment(source: string, start: number): number {
  const end = source.indexOf("*/", start + 2);
  return end < 0 ? source.length : end + 2;
}

function consumeQuotedValue(
  source: string,
  start: number,
): QuotedCssValue | null {
  const quote = source[start];
  if (quote !== '"' && quote !== "'") {
    return null;
  }
  let value = "";
  for (let index = start + 1; index < source.length; index += 1) {
    const character = source[index];
    if (character === "\\") {
      value += character;
      if (index + 1 < source.length) {
        value += source[index + 1];
        index += 1;
      }
      continue;
    }
    if (character === quote) {
      return { end: index + 1, value };
    }
    value += character;
  }
  return null;
}

function skipWhitespaceAndComments(source: string, start: number): number {
  let index = start;
  while (index < source.length) {
    if (/\s/u.test(source[index] ?? "")) {
      index += 1;
      continue;
    }
    if (source.startsWith("/*", index)) {
      index = consumeComment(source, index);
      continue;
    }
    break;
  }
  return index;
}

function isImportUrlFunction(source: string, start: number): boolean {
  const boundary = Math.max(
    source.lastIndexOf(";", start - 1),
    source.lastIndexOf("{", start - 1),
    source.lastIndexOf("}", start - 1),
  );
  const prefix = source
    .slice(boundary + 1, start)
    .replace(/\/\*[\s\S]*?\*\//gu, " ")
    .trim();
  return /@import\s*$/iu.test(prefix);
}

function consumeUrlFunction(
  source: string,
  start: number,
): CssWorkspaceUrlReference | null {
  if (
    source.slice(start, start + 3).toLowerCase() !== "url" ||
    isIdentifierCharacter(source[start - 1])
  ) {
    return null;
  }
  let cursor = skipWhitespaceAndComments(source, start + 3);
  if (source[cursor] !== "(") {
    return null;
  }
  cursor = skipWhitespaceAndComments(source, cursor + 1);

  const quoted = consumeQuotedValue(source, cursor);
  if (quoted) {
    const end = skipWhitespaceAndComments(source, quoted.end);
    if (source[end] !== ")") {
      return null;
    }
    return {
      end: end + 1,
      kind: isImportUrlFunction(source, start) ? "import" : "asset",
      start,
      url: quoted.value.trim(),
    };
  }

  const valueStart = cursor;
  let depth = 1;
  while (cursor < source.length) {
    const character = source[cursor];
    if (character === "\\") {
      cursor += Math.min(2, source.length - cursor);
      continue;
    }
    if (character === '"' || character === "'") {
      const nestedQuoted = consumeQuotedValue(source, cursor);
      if (!nestedQuoted) {
        return null;
      }
      cursor = nestedQuoted.end;
      continue;
    }
    if (character === "(") {
      depth += 1;
    } else if (character === ")") {
      depth -= 1;
      if (depth === 0) {
        return {
          end: cursor + 1,
          kind: isImportUrlFunction(source, start) ? "import" : "asset",
          start,
          url: source.slice(valueStart, cursor).trim(),
        };
      }
    }
    cursor += 1;
  }
  return null;
}

export function scanCssWorkspaceUrls(
  source: string,
): CssWorkspaceUrlReference[] {
  const references: CssWorkspaceUrlReference[] = [];
  let index = 0;
  while (index < source.length) {
    if (source.startsWith("/*", index)) {
      index = consumeComment(source, index);
      continue;
    }
    const character = source[index];
    if (character === '"' || character === "'") {
      const quoted = consumeQuotedValue(source, index);
      index = quoted?.end ?? source.length;
      continue;
    }

    if (
      source.slice(index, index + 7).toLowerCase() === "@import" &&
      !isIdentifierCharacter(source[index - 1]) &&
      !isIdentifierCharacter(source[index + 7])
    ) {
      const valueStart = skipWhitespaceAndComments(source, index + 7);
      const quoted = consumeQuotedValue(source, valueStart);
      if (quoted) {
        references.push({
          end: quoted.end,
          kind: "import",
          start: valueStart,
          url: quoted.value.trim(),
        });
        index = quoted.end;
        continue;
      }
    }

    const urlFunction = consumeUrlFunction(source, index);
    if (urlFunction) {
      references.push(urlFunction);
      index = urlFunction.end;
      continue;
    }
    index += 1;
  }
  return references;
}
