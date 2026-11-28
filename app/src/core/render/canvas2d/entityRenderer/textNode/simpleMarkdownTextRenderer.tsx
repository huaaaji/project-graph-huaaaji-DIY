import type { Project } from "@/core/Project";
import type { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { getTextSize } from "@/utils/font";
import { isMac } from "@/utils/platform";
import {
  hasSimpleMarkdown,
  parseSimpleMarkdown,
  type MarkdownLine,
  type MarkdownSegment,
} from "@/utils/simpleMarkdown";
import { Color, Vector, colorInvert } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";

// 应用里字体族会被 resolveFontFamily 整体加引号，所以只能传单个族名
const CODE_FAMILY = isMac ? "Menlo" : "Consolas";

const parseCache = new Map<string, MarkdownLine[]>();
const PARSE_CACHE_LIMIT = 200;

function parseCached(text: string): MarkdownLine[] {
  const cached = parseCache.get(text);
  if (cached) return cached;
  const parsed = parseSimpleMarkdown(text);
  if (parseCache.size >= PARSE_CACHE_LIMIT) {
    const oldest = parseCache.keys().next().value;
    if (oldest !== undefined) parseCache.delete(oldest);
  }
  parseCache.set(text, parsed);
  return parsed;
}

const TOKEN_RE = /[A-Za-z0-9_@#./:+-]+|\s+|./gs;

function weightOf(segment: MarkdownSegment, node: TextNode): string | undefined {
  return segment.bold ? "bold" : node.fontWeight || undefined;
}

function familyOf(segment: MarkdownSegment, node: TextNode): string | undefined {
  return segment.code ? CODE_FAMILY : node.fontFamily || undefined;
}

function appendSegment(target: MarkdownSegment[], segment: MarkdownSegment) {
  const last = target[target.length - 1];
  if (last && last.bold === segment.bold && last.italic === segment.italic && last.code === segment.code) {
    last.text += segment.text;
    return;
  }
  target.push({ ...segment });
}

/** 把一行片段按可用宽度折成多行，保留每段的样式 */
function wrapSegments(
  segments: MarkdownSegment[],
  limitWidth: number,
  fontSize: number,
  node: TextNode,
): MarkdownSegment[][] {
  if (!Number.isFinite(limitWidth)) {
    const merged: MarkdownSegment[] = [];
    for (const segment of segments) {
      if (segment.text) appendSegment(merged, segment);
    }
    return [merged];
  }

  const lines: MarkdownSegment[][] = [];
  let current: MarkdownSegment[] = [];
  let currentWidth = 0;

  const pushCurrent = () => {
    lines.push(current);
    current = [];
    currentWidth = 0;
  };

  for (const segment of segments) {
    for (const token of segment.text.match(TOKEN_RE) ?? []) {
      const family = familyOf(segment, node);
      const weight = weightOf(segment, node);
      const tokenWidth = getTextSize(token, fontSize, family, weight).x;
      if (currentWidth + tokenWidth > limitWidth && current.length > 0) {
        pushCurrent();
        if (!token.trim()) continue;
      }
      appendSegment(current, { ...segment, text: token });
      currentWidth += tokenWidth;
    }
  }
  lines.push(current);
  return lines;
}

type RenderRow = { segments: MarkdownSegment[]; fence: boolean };

/**
 * 用简单 markdown 渲染节点正文。返回 false 表示这份文本没有可用标记，
 * 交给调用方走原来的 `renderMultiLineText`。
 *
 * 只替换「画文字」这一步：节点框、选中框、详情、缩放手柄仍由 TextNodeRenderer 负责，
 * 这样上游改动 TextNode 外观时冲突面最小。
 */
export function renderSimpleMarkdownText(project: Project, node: TextNode): boolean {
  if (!hasSimpleMarkdown(node.text)) return false;

  const fontSize = node.getFontSize() * project.camera.currentScale;
  if (!Number.isFinite(fontSize) || fontSize <= 0) return false;

  const lineHeight = fontSize * 1.5;
  const limitWidth =
    node.sizeAdjust === "manual"
      ? (node.rectangle.size.x - node.getPadding() * 2) * project.camera.currentScale
      : Number.POSITIVE_INFINITY;
  const color =
    node.color.a === 1 ? colorInvert(node.color) : colorInvert(project.stageStyleManager.currentStyle.Background);
  const origin = project.renderer.transformWorld2View(
    node.rectangle.location.add(Vector.same(node.getPadding())).add(new Vector(0, node.getFontSize() / 4)),
  );

  const rows: RenderRow[] = [];
  for (const line of parseCached(node.text)) {
    const visualLines = line.segments.length ? wrapSegments(line.segments, limitWidth, fontSize, node) : [[]];
    for (const segments of visualLines) rows.push({ segments, fence: Boolean(line.fence) });
  }

  const rowWidths = rows.map((row) =>
    row.segments.reduce((sum, segment) => {
      const family = familyOf(segment, node);
      const weight = weightOf(segment, node);
      return sum + getTextSize(segment.text, fontSize, family, weight).x;
    }, 0),
  );

  // 同一段围栏内的代码用统一的底色宽度，否则每行长短不一会显得参差
  const fenceWidths: number[] = new Array(rows.length).fill(0);
  for (let i = 0; i < rows.length; ) {
    if (!rows[i].fence) {
      i++;
      continue;
    }
    let end = i;
    let widest = 0;
    while (end < rows.length && rows[end].fence) {
      widest = Math.max(widest, rowWidths[end]);
      end++;
    }
    for (let j = i; j < end; j++) fenceWidths[j] = widest;
    i = end;
  }

  // 用正文颜色本身做底纹：浅色字配浅色块、深色字配深色块，换成任何节点填充色都有对比
  const codeBackground = color.toNewAlpha(0.22);
  const radius = Math.min(6, fontSize * 0.18);
  const inlinePadding = fontSize * 0.14;

  rows.forEach((row, index) => {
    const y = origin.y + index * lineHeight;
    if (row.fence && fenceWidths[index] > 0 && rowWidths[index] > 0) {
      project.shapeRenderer.renderRect(
        new Rectangle(
          new Vector(origin.x - 2, y - lineHeight * 0.1),
          new Vector(fenceWidths[index] + 4, lineHeight * 0.95),
        ),
        codeBackground,
        Color.Transparent,
        0,
        radius,
      );
    }
    let x = origin.x;
    for (const segment of row.segments) {
      if (!segment.text) continue;
      const family = familyOf(segment, node);
      const weight = weightOf(segment, node);
      const width = getTextSize(segment.text, fontSize, family, weight).x;
      if (segment.code && !row.fence) {
        project.shapeRenderer.renderRect(
          new Rectangle(
            new Vector(x - inlinePadding, y - lineHeight * 0.1),
            new Vector(width + inlinePadding * 2, lineHeight * 0.95),
          ),
          codeBackground,
          Color.Transparent,
          0,
          radius,
        );
      }
      project.textRenderer.renderText(segment.text, new Vector(x, y), fontSize, color, family, weight);
      x += width;
    }
  });

  return true;
}
