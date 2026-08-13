type ParsedLine = { indent: number; text: string; lineNumber: number };

export function parseSimpleYaml(input: string): unknown {
  const lines = preprocess(input);
  if (lines.length === 0) return {};
  const [value, next] = parseBlock(lines, 0, lines[0].indent);
  if (next !== lines.length) throw new Error(`Unexpected YAML content near line ${lines[next].lineNumber}`);
  return value;
}

function preprocess(input: string): ParsedLine[] {
  const result: ParsedLine[] = [];
  const rawLines = input.replace(/\t/g, "  ").split(/\r?\n/);
  rawLines.forEach((raw, index) => {
    const stripped = stripComment(raw).replace(/\s+$/, "");
    if (!stripped.trim()) return;
    const indent = stripped.length - stripped.trimStart().length;
    result.push({ indent, text: stripped.trimStart(), lineNumber: index + 1 });
  });
  return result;
}

function parseBlock(lines: ParsedLine[], start: number, indent: number): [unknown, number] {
  const isArray = lines[start]?.indent === indent && lines[start].text.startsWith("-");
  return isArray ? parseArray(lines, start, indent) : parseObject(lines, start, indent);
}

function parseObject(lines: ParsedLine[], start: number, indent: number): [Record<string, unknown>, number] {
  const obj: Record<string, unknown> = {};
  let i = start;
  while (i < lines.length && lines[i].indent === indent && !lines[i].text.startsWith("-")) {
    const line = lines[i];
    const separator = line.text.indexOf(":");
    if (separator < 1) throw new Error(`Invalid YAML mapping at line ${line.lineNumber}`);
    const key = line.text.slice(0, separator).trim();
    const rest = line.text.slice(separator + 1).trim();
    if (rest) {
      obj[key] = parseScalar(rest);
      i += 1;
      continue;
    }
    i += 1;
    if (i >= lines.length || lines[i].indent <= indent) {
      obj[key] = {};
      continue;
    }
    const [nested, next] = parseBlock(lines, i, lines[i].indent);
    obj[key] = nested;
    i = next;
  }
  return [obj, i];
}

function parseArray(lines: ParsedLine[], start: number, indent: number): [unknown[], number] {
  const array: unknown[] = [];
  let i = start;
  while (i < lines.length && lines[i].indent === indent && lines[i].text.startsWith("-")) {
    const line = lines[i];
    const rest = line.text.slice(1).trim();
    if (!rest) {
      i += 1;
      if (i >= lines.length || lines[i].indent <= indent) {
        array.push(null);
        continue;
      }
      const [nested, next] = parseBlock(lines, i, lines[i].indent);
      array.push(nested);
      i = next;
      continue;
    }

    const separator = rest.indexOf(":");
    if (separator > 0) {
      const item: Record<string, unknown> = {};
      const key = rest.slice(0, separator).trim();
      const value = rest.slice(separator + 1).trim();
      item[key] = value ? parseScalar(value) : {};
      i += 1;
      while (i < lines.length && lines[i].indent > indent) {
        if (lines[i].text.startsWith("-")) break;
        const childIndent = lines[i].indent;
        const [more, next] = parseObject(lines, i, childIndent);
        Object.assign(item, more);
        i = next;
      }
      array.push(item);
      continue;
    }

    array.push(parseScalar(rest));
    i += 1;
  }
  return [array, i];
}

function parseScalar(value: string): unknown {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  if (value === "true") return true;
  if (value === "false") return false;
  if (value === "null" || value === "~") return null;
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  if ((value.startsWith("[") && value.endsWith("]")) || (value.startsWith("{") && value.endsWith("}"))) {
    try { return JSON.parse(value); } catch { /* keep string */ }
  }
  return value;
}

function stripComment(line: string): string {
  let single = false;
  let double = false;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (c === "'" && !double) single = !single;
    if (c === '"' && !single && line[i - 1] !== "\\") double = !double;
    if (c === "#" && !single && !double && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}
