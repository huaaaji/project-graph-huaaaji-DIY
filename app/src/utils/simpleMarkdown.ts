/**
 * 极简 markdown 解析器（只做节点正文里最常用的几种标记）
 *
 * 支持：**粗体**、*斜体* / _斜体_、`行内代码`、``` 围栏代码块（可带语言名）。
 * 不支持：标题、列表、链接、图片、表格、嵌套标记、跨行标记（node 正文本身是纯文本，
 * 标题/列表这类块级语义没有排版意义，真需要就用详细信息或拆成多个节点）。
 *
 * 这个文件刻意不 import 任何渲染相关的东西，方便单测。
 */

export type MarkdownSegment = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
};

export type MarkdownLine = {
  segments: MarkdownSegment[];
  /** 这一行属于 ``` 围栏代码块 */
  fence?: boolean;
};

/** 只要出现这三种标记之一就当 markdown 处理，纯 `*` 或 `_` 不会误伤普通文本 */
export function hasSimpleMarkdown(text: string): boolean {
  return /```|\*\*|`[^`]+`/.test(text);
}

const FENCE_RE = /^\s*```/;

/**
 * 把一行切成若干带样式的片段。
 * 做法是顺序扫描：先找 `code`（反引号），再找 `**粗**`，最后找 `*斜*` / `_斜_`。
 */
export function parseInline(line: string): MarkdownSegment[] {
  const segments: MarkdownSegment[] = [];
  let buffer = "";

  const flush = () => {
    if (buffer) {
      segments.push({ text: buffer });
      buffer = "";
    }
  };

  let i = 0;
  while (i < line.length) {
    // 行内代码：`xxx`
    if (line[i] === "`") {
      const end = line.indexOf("`", i + 1);
      if (end > i + 1) {
        flush();
        segments.push({ text: line.slice(i + 1, end), code: true });
        i = end + 1;
        continue;
      }
    }
    // 粗体：**xxx**
    if (line.startsWith("**", i)) {
      const end = line.indexOf("**", i + 2);
      if (end > i + 2) {
        flush();
        segments.push({ text: line.slice(i + 2, end), bold: true });
        i = end + 2;
        continue;
      }
    }
    // 斜体：*xxx* 或 _xxx_（避开 ** 和 __）
    const ch = line[i];
    if ((ch === "*" || ch === "_") && line[i + 1] !== ch) {
      const end = line.indexOf(ch, i + 1);
      if (end > i + 1) {
        flush();
        segments.push({ text: line.slice(i + 1, end), italic: true });
        i = end + 1;
        continue;
      }
    }
    buffer += line[i];
    i++;
  }
  flush();
  return segments;
}

export function parseSimpleMarkdown(text: string): MarkdownLine[] {
  const lines = text.split("\n");
  const result: MarkdownLine[] = [];
  let inFence = false;
  for (const line of lines) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      result.push({ segments: [], fence: true });
      continue;
    }
    if (inFence) {
      result.push({ segments: line ? [{ text: line, code: true }] : [], fence: true });
      continue;
    }
    result.push({ segments: parseInline(line) });
  }
  return result;
}

/** 片段拼回纯文本（用于测宽、也方便测试断言） */
export function segmentsToText(segments: MarkdownSegment[]): string {
  return segments.map((s) => s.text).join("");
}
