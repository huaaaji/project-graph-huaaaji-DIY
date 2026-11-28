import { describe, expect, it, vi } from "vitest";
import { Color, Vector } from "@graphif/data-structures";
import type { Rectangle } from "@graphif/shapes";

vi.mock("@/utils/font", () => ({
  getTextSize: (text: string, size: number) => new Vector(text.length * size * 0.5, size),
}));

vi.mock("@/utils/platform", () => ({ isMac: true, isWeb: false, isMobile: false, isDesktop: true }));

import type { Project } from "@/core/Project";
import type { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { renderSimpleMarkdownText } from "./simpleMarkdownTextRenderer";

function makeNode(text: string, overrides: Partial<Record<string, unknown>> = {}) {
  return {
    text,
    sizeAdjust: "manual",
    fontFamily: "",
    fontWeight: "",
    color: new Color(40, 40, 40, 1),
    getFontSize: () => 32,
    getPadding: () => 14,
    rectangle: { location: new Vector(0, 0), size: new Vector(400, 76) },
    ...overrides,
  } as unknown as TextNode;
}

function makeProject() {
  const renderText = vi.fn();
  const renderRect = vi.fn();
  const project = {
    camera: { currentScale: 1 },
    renderer: { transformWorld2View: (arg: Vector) => arg },
    stageStyleManager: { currentStyle: { Background: Color.White } },
    shapeRenderer: { renderRect },
    textRenderer: { renderText },
  } as unknown as Project;
  return { project, renderText, renderRect };
}

describe("renderSimpleMarkdownText", () => {
  it("无标记的文本交还原渲染", () => {
    const { project, renderText } = makeProject();
    expect(renderSimpleMarkdownText(project, makeNode("普通文本"))).toBe(false);
    expect(renderText).not.toHaveBeenCalled();
  });

  it("按片段绘制并保持 x 推进，粗体段带 bold 字重", () => {
    const { project, renderText } = makeProject();
    const node = makeNode("前 **粗** 后");
    expect(renderSimpleMarkdownText(project, node)).toBe(true);

    const calls = renderText.mock.calls.map((call) => ({
      text: call[0] as string,
      x: (call[1] as Vector).x,
      y: (call[1] as Vector).y,
      weight: call[5] as string | undefined,
    }));
    expect(calls.map((c) => c.text)).toEqual(["前 ", "粗", " 后"]);
    const prefixWidth = "前 ".length * 32 * 0.5;
    const boldWidth = "粗".length * 32 * 0.5;
    expect(calls[1].x).toBeCloseTo(14 + prefixWidth);
    expect(calls[2].x).toBeCloseTo(14 + prefixWidth + boldWidth);
    expect(calls[1].weight).toBe("bold");
    expect(calls[0].weight).toBeUndefined();
    expect(calls[0].y).toBeCloseTo(calls[2].y);
  });

  it("行内代码用等宽字体并带底色块", () => {
    const { project, renderText, renderRect } = makeProject();
    renderSimpleMarkdownText(project, makeNode("用 `npm i` 装"));
    const codeCall = renderText.mock.calls.find((call) => call[0] === "npm i");
    expect(codeCall).toBeTruthy();
    expect(codeCall?.[4]).toMatch(/Menlo|Consolas/);
    expect(renderRect).toHaveBeenCalledTimes(1);
    const [rect, fill] = renderRect.mock.calls[0] as [Rectangle, Color];
    expect(rect.size.x).toBeGreaterThan("npm i".length * 32 * 0.5);
    expect(fill.a).toBeCloseTo(0.22);
  });

  it("围栏代码块逐行绘制并铺底色", () => {
    const { project, renderText, renderRect } = makeProject();
    renderSimpleMarkdownText(project, makeNode("```ts\nconst a = 1;\n```"));
    expect(renderRect).toHaveBeenCalledTimes(1);
    expect(renderText.mock.calls.map((call) => call[0])).toEqual(["const a = 1;"]);
  });

  it("manual 模式下超宽会折成多行（y 递增）", () => {
    const { project, renderText } = makeProject();
    const node = makeNode("`a`.repeat(80) 超宽 **加粗** 结尾", {
      rectangle: { location: new Vector(0, 0), size: new Vector(160, 76) },
    });
    renderSimpleMarkdownText(project, node);
    const ys = new Set(renderText.mock.calls.map((call) => (call[1] as Vector).y));
    expect(ys.size).toBeGreaterThan(1);
  });
});
