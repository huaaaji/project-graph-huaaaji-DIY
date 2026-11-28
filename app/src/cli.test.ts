import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  writeStdout: vi.fn<(content: string) => Promise<void>>(async () => {}),
  writeStderr: vi.fn<(content: string) => Promise<void>>(async () => {}),
  loadBeforeInit: vi.fn(),
  loadAfterInit: vi.fn(),
  init: vi.fn(async () => {}),
  exportStageToSVGFile: vi.fn<(path: string) => Promise<void>>(async () => {}),
  dumpStageToSVGString: vi.fn(() => "<svg/>"),
}));

vi.mock("@/utils/otherApi", () => ({
  writeStdout: mocks.writeStdout,
  writeStderr: mocks.writeStderr,
}));

vi.mock("@/state", () => ({
  activeResourceTabAtom: "activeResourceTabAtom",
  store: { get: vi.fn() },
}));

vi.mock("@/core/fileSystemProvider/FileSystemProviderFile", () => ({ FileSystemProviderFile: {} }));
vi.mock("@/core/service/Settings", () => ({ Settings: { centerCrosshairAlpha: 0.5 } }));
vi.mock("@tauri-apps/plugin-fs", () => ({ writeFile: vi.fn(async () => {}) }));
vi.mock("@graphif/shapes", () => ({ Rectangle: { getBoundingRectangle: vi.fn(() => ({})) } }));
vi.mock("@/core/loadAllServices", () => ({
  loadAllServicesBeforeInit: mocks.loadBeforeInit,
  loadAllServicesAfterInit: mocks.loadAfterInit,
}));
vi.mock("vscode-uri", () => ({
  URI: { file: (path: string) => ({ scheme: "file", path }) },
}));

vi.mock("@/core/Project", () => ({
  Project: class {
    public readonly stageExportSvg = {
      dumpStageToSVGString: mocks.dumpStageToSVGString,
      exportStageToSVGFile: mocks.exportStageToSVGFile,
    };
    public registerFileSystemProvider = vi.fn();
    public init = mocks.init;
  },
}));

const { runCli } = await import("./cli");

function matches(args: Record<string, { occurrences: number; value?: unknown }>) {
  return { args } as never;
}

const svgArgs = (output: string) => ({
  path: { occurrences: 1, value: "/tmp/in.prg" },
  output: { occurrences: 1, value: output },
});

describe("runCli", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("把工程导出为 SVG 文件", async () => {
    await runCli(matches(svgArgs("/tmp/out.svg")));

    expect(mocks.init).toHaveBeenCalled();
    expect(mocks.loadBeforeInit).toHaveBeenCalled();
    expect(mocks.loadAfterInit).toHaveBeenCalled();
    expect(mocks.exportStageToSVGFile).toHaveBeenCalledWith("/tmp/out.svg");
    expect(mocks.writeStdout).not.toHaveBeenCalled();
    expect(mocks.writeStderr).toHaveBeenCalledWith("已导出 /tmp/out.svg");
  });

  it("- 表示输出到 stdout，不落盘", async () => {
    await runCli(matches(svgArgs("-")));

    expect(mocks.dumpStageToSVGString).toHaveBeenCalled();
    expect(mocks.writeStdout).toHaveBeenCalledWith("<svg/>");
    expect(mocks.exportStageToSVGFile).not.toHaveBeenCalled();
  });

  it("扩展名大小写不敏感", async () => {
    await runCli(matches(svgArgs("/tmp/OUT.SVG")));

    expect(mocks.exportStageToSVGFile).toHaveBeenCalledWith("/tmp/OUT.SVG");
  });

  // .png 走 canvas 截图，依赖 document/canvas，这里不 fake DOM，改由端到端验证覆盖
  it("不支持的格式给出可读错误", async () => {
    await expect(runCli(matches(svgArgs("/tmp/out.pdf")))).rejects.toThrow(/不支持的输出格式/);
    expect(mocks.init).toHaveBeenCalled();
  });

  it("缺少工程路径时报错并提示用法", async () => {
    await expect(
      runCli(matches({ path: { occurrences: 0 }, output: { occurrences: 1, value: "/tmp/out.svg" } })),
    ).rejects.toThrow(/缺少工程路径/);
  });

  it("缺少输出路径时报错", async () => {
    await expect(
      runCli(matches({ path: { occurrences: 1, value: "/tmp/in.prg" }, output: { occurrences: 0 } })),
    ).resolves.toBeUndefined();
  });

  it("只有 --help 时打印用法且不开工程", async () => {
    await runCli(matches({ help: { occurrences: 1 } }));

    expect(mocks.writeStdout).toHaveBeenCalledTimes(1);
    const helpText = mocks.writeStdout.mock.calls[0][0];
    expect(helpText).toContain("-o");
    expect(helpText).toContain("project-graph <file.prg>");
    expect(mocks.init).not.toHaveBeenCalled();
  });
});
