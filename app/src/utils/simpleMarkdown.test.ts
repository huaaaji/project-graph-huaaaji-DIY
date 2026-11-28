import { describe, expect, it } from "vitest";
import { hasSimpleMarkdown, parseInline, parseSimpleMarkdown, segmentsToText } from "./simpleMarkdown";

describe("simpleMarkdown", () => {
  it("把 **粗体** 切成 bold 段", () => {
    const segments = parseInline("前 **粗** 后");
    expect(segments).toEqual([{ text: "前 " }, { text: "粗", bold: true }, { text: " 后" }]);
  });

  it("支持行内代码与斜体", () => {
    expect(parseInline("用 `npm i` 安装")).toEqual([{ text: "用 " }, { text: "npm i", code: true }, { text: " 安装" }]);
    expect(parseInline("这是 *斜体* 文本")).toEqual([
      { text: "这是 " },
      { text: "斜体", italic: true },
      { text: " 文本" },
    ]);
  });

  it("未闭合的标记原样保留", () => {
    expect(segmentsToText(parseInline("2 * 3 = 6"))).toBe("2 * 3 = 6");
    expect(segmentsToText(parseInline("**没闭合"))).toBe("**没闭合");
  });

  it("``` 围栏内的内容整行进 code 段，且不解析行内标记", () => {
    const lines = parseSimpleMarkdown("说明\n```ts\nconst a = 1; // **不是粗体**\n```\n结束");
    expect(lines.map((line) => line.fence ?? false)).toEqual([false, true, true, true, false]);
    expect(lines[2].segments).toEqual([{ text: "const a = 1; // **不是粗体**", code: true }]);
    expect(segmentsToText(parseInline("**加粗**"))).toBe("加粗");
  });

  it("只有显式标记才判定为 markdown，避免误伤普通符号", () => {
    expect(hasSimpleMarkdown("普通文本")).toBe(false);
    expect(hasSimpleMarkdown("2 * 3 = 6")).toBe(false);
    expect(hasSimpleMarkdown("snake_case_name")).toBe(false);
    expect(hasSimpleMarkdown("**粗**")).toBe(true);
    expect(hasSimpleMarkdown("`code`")).toBe(true);
    expect(hasSimpleMarkdown("```\nx\n```")).toBe(true);
  });

  it("空行保留为一行，便于与节点高度对齐", () => {
    const lines = parseSimpleMarkdown("a\n\nb");
    expect(lines).toHaveLength(3);
    expect(lines[1].segments).toEqual([]);
  });

  it("反引号里出现单个星号不会被当成粗体", () => {
    expect(parseInline("`a*b` 和 *斜*")).toEqual([
      { text: "a*b", code: true },
      { text: " 和 " },
      { text: "斜", italic: true },
    ]);
  });
});
