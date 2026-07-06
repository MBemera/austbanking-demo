export type ResponseBlock =
  | {
      id: string;
      type: "heading";
      text: string;
    }
  | {
      id: string;
      type: "list";
      items: string[];
    }
  | {
      id: string;
      type: "paragraph";
      text: string;
    };

export function formatAgentResponse(content: string): ResponseBlock[] {
  const lines = content
    .replace(/\r/g, "")
    .split("\n")
    .map(cleanDisplayLine);

  const blocks: ResponseBlock[] = [];
  let listItems: string[] = [];

  for (const line of lines) {
    if (!line) {
      flushList(blocks, listItems);
      listItems = [];
      continue;
    }

    const listItem = readListItem(line);

    if (listItem) {
      listItems.push(listItem);
      continue;
    }

    flushList(blocks, listItems);
    listItems = [];

    if (isShortHeading(line)) {
      blocks.push({ id: `heading-${blocks.length}`, type: "heading", text: line.replace(/:$/, "") });
      continue;
    }

    blocks.push({ id: `paragraph-${blocks.length}`, type: "paragraph", text: line });
  }

  flushList(blocks, listItems);
  return blocks;
}

function cleanDisplayLine(line: string): string {
  const isMarkdownHeading = /^#{1,6}\s+/.test(line);
  const withoutEmoji = line.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "");
  const withoutMarkdownHeading = withoutEmoji.replace(/^#{1,6}\s+/, "");
  const withPlainBullet = withoutMarkdownHeading.replace(/^\s*\*\s+/, "- ");
  const withoutMarkdownMarks = withPlainBullet.replace(/[*_`]+/g, "");
  const withoutTableNoise = convertPipeRowToText(withoutMarkdownMarks);
  const cleanedLine = withoutTableNoise.replace(/\s+/g, " ").trim();

  if (!cleanedLine || !isMarkdownHeading || cleanedLine.endsWith(":")) {
    return cleanedLine;
  }

  return `${cleanedLine}:`;
}

function convertPipeRowToText(line: string): string {
  if (!line.includes("|")) {
    return line;
  }

  if (/^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(line.trim())) {
    return "";
  }

  const cells = line
    .split("|")
    .map((cell) => cell.trim())
    .filter(Boolean);

  if (cells.length <= 1) {
    return line;
  }

  return cells.join(" - ");
}

function readListItem(line: string): string | undefined {
  const numberedMatch = line.match(/^\d+[\).]\s+(?<text>.+)$/);

  if (numberedMatch?.groups?.text) {
    return numberedMatch.groups.text.trim();
  }

  const bulletMatch = line.match(/^[-•]\s+(?<text>.+)$/);

  if (bulletMatch?.groups?.text) {
    return bulletMatch.groups.text.trim();
  }

  return undefined;
}

function isShortHeading(line: string): boolean {
  if (!line.endsWith(":")) {
    return false;
  }

  return line.length <= 72;
}

function flushList(blocks: ResponseBlock[], listItems: string[]): void {
  if (listItems.length === 0) {
    return;
  }

  blocks.push({ id: `list-${blocks.length}`, type: "list", items: [...listItems] });
}
