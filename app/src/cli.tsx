import { FileSystemProviderFile } from "@/core/fileSystemProvider/FileSystemProviderFile";
import { loadAllServicesAfterInit, loadAllServicesBeforeInit } from "@/core/loadAllServices";
import { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import { writeStderr, writeStdout } from "@/utils/otherApi";
import { Rectangle } from "@graphif/shapes";
import { CliMatches } from "@tauri-apps/plugin-cli";
import { writeFile } from "@tauri-apps/plugin-fs";
import { URI } from "vscode-uri";

/**
 * CLI 模式的入口。
 *
 * 应用启动时如果带了 `-o/--output`（或 `--help`），main.tsx 会把窗口隐藏、界面渲染成空，
 * 然后调到这里做无头导出，最后 `exit()`。
 *
 * 注意这里**不**复用 GUI 的 `loadStartFile()`：那条链路会走工程占用锁、升级确认等交互，
 * 在隐藏窗口下会一直等下去（实测卡在打开工程那一步）。CLI 自己按下面的最小流程开工程。
 *
 * 之所以导出必须跑在应用进程里：SVG 导出依赖真实文字度量（`utils/font.tsx` 用 canvas 的
 * measureText），Node CLI 那边把渲染器换成了常量桩、也没有 canvas 上下文。
 */
export async function runCli(matches: CliMatches) {
  const helpRequested = (matches.args.help?.occurrences ?? 0) > 0 || typeof matches.args.help?.value === "string";
  if (helpRequested) {
    await writeStdout(cliHelpText);
    return;
  }

  const outputArg = matches.args.output;
  if (!outputArg?.occurrences) return;

  const outputPath = String(outputArg.value ?? "").trim();
  if (outputPath === "") {
    throw new Error("缺少输出路径：用法 project-graph <file.prg> -o <out.svg|->");
  }

  const projectPath = String(matches.args.path?.value ?? "").trim();
  if (projectPath === "") {
    throw new Error("缺少工程路径：用法 project-graph <file.prg> -o <out.svg|->");
  }

  const project = await openProjectHeadless(projectPath);

  if (outputPath === "-" || outputPath.toLowerCase().endsWith(".svg")) {
    if (outputPath === "-") {
      await writeStdout(project.stageExportSvg.dumpStageToSVGString());
    } else {
      await project.stageExportSvg.exportStageToSVGFile(outputPath);
      // stdout 留给调用方解析，日志一律走 stderr
      await writeStderr(`已导出 ${outputPath}`);
    }
    return;
  }

  if (outputPath.toLowerCase().endsWith(".png")) {
    // 走 canvas 截图：和界面用的是同一套 Canvas2D 渲染管线，出来就是屏幕上看到的效果
    const sizeArg = matches.args.size?.value;
    const maxDimension = sizeArg ? Number.parseInt(String(sizeArg), 10) : 4096;
    if (!Number.isFinite(maxDimension) || maxDimension <= 0) {
      throw new Error(`无效的 --size：${String(sizeArg)}`);
    }
    const blob = await renderProjectToPngBlob(project, getEntitiesRectangle(project), maxDimension);
    await writeFile(outputPath, new Uint8Array(await blob.arrayBuffer()));
    await writeStderr(`已导出 ${outputPath}`);
    return;
  }

  throw new Error(`不支持的输出格式：${outputPath}（目前支持 .svg / .png，或 - 表示 SVG 输出到 stdout）`);
}

/**
 * 用 canvas 渲染一帧并转成 PNG。
 *
 * 不复用 `GenerateScreenshot.generateFromActiveProject()`：它靠 `project.loop()` +
 * `requestAnimationFrame` 等一帧，而 CLI 模式下窗口是隐藏的，rAF 不触发，截出来是空白。
 * 这里直接把临时 canvas 换进 project，再同步调 `renderer.tick()` 画一帧。
 * 用的仍然是界面那套 Canvas2D 渲染管线（含点阵背景、MSDF 文字、特效）。
 */
async function renderProjectToPngBlob(project: Project, targetRect: Rectangle, maxDimension: number): Promise<Blob> {
  let scaleFactor = 1;
  if (targetRect.width > maxDimension || targetRect.height > maxDimension) {
    scaleFactor = Math.min(maxDimension / targetRect.width, maxDimension / targetRect.height);
  }

  const originalScale = project.camera.currentScale;
  const originalTargetScale = project.camera.targetScale;
  const originalLocation = project.camera.location.clone();

  project.camera.currentScale = scaleFactor;
  project.camera.targetScale = scaleFactor;
  project.camera.location = targetRect.center;

  const cssWidth = Math.min(targetRect.width * scaleFactor + 2, maxDimension + 2);
  const cssHeight = Math.min(targetRect.height * scaleFactor + 2, maxDimension + 2);
  const deviceScale = window.devicePixelRatio;

  const tempCanvas = document.createElement("canvas");
  tempCanvas.width = Math.max(1, Math.round(cssWidth * deviceScale));
  tempCanvas.height = Math.max(1, Math.round(cssHeight * deviceScale));
  const tempCtx = tempCanvas.getContext("2d");
  if (!tempCtx) throw new Error("无法创建 2D 上下文");
  tempCtx.scale(deviceScale, deviceScale);

  const originalCanvas = project.canvas.element;
  const originalRendererWidth = project.renderer.w;
  const originalRendererHeight = project.renderer.h;
  // 导出图里不要画视野中心的十字准星（界面上用来定位的）
  const originalCrosshairAlpha = Settings.centerCrosshairAlpha;

  try {
    Settings.centerCrosshairAlpha = 0;
    project.canvas.element = tempCanvas;
    project.canvas.ctx = tempCtx;
    project.renderer.w = cssWidth;
    project.renderer.h = cssHeight;

    // 隐藏窗口下没有 rAF，直接同步画一帧
    project.renderer.tick();

    const blob = await new Promise<Blob>((resolve) => {
      tempCanvas.toBlob((value) => resolve(value ?? new Blob()), "image/png");
    });
    return blob;
  } finally {
    project.canvas.element = originalCanvas;
    project.canvas.ctx = originalCanvas.getContext("2d")!;
    project.renderer.w = originalRendererWidth;
    project.renderer.h = originalRendererHeight;
    Settings.centerCrosshairAlpha = originalCrosshairAlpha;
    project.camera.currentScale = originalScale;
    project.camera.targetScale = originalTargetScale;
    project.camera.location = originalLocation;
  }
}

/** 舞台所有实体的外接矩形（含 30px 留白），用作截图取景范围 */
function getEntitiesRectangle(project: Project): Rectangle {
  const rectangles = project.stageManager.getEntities().map((entity) => entity.collisionBox.getRectangle());
  return Rectangle.getBoundingRectangle(rectangles, 30);
}

/**
 * 无头打开工程：加载服务 → 解析文件 → 反序列化舞台。
 *
 * `Project.init()` 内部在解析失败/版本需要升级时会弹对话框，隐藏窗口下会一直等，
 * 所以这里加超时兜底，把「卡住」变成可读的错误。
 */
async function openProjectHeadless(projectPath: string): Promise<Project> {
  const project = new Project(URI.file(projectPath));
  project.registerFileSystemProvider("file", FileSystemProviderFile);
  loadAllServicesBeforeInit(project);

  const timeoutMs = 60_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new Error(
            `打开工程超时（${timeoutMs / 1000}s）：可能弹出了升级确认或解析失败对话框。` +
              "请先用应用界面打开一次该文件并保存，再重试。",
          ),
        ),
      timeoutMs,
    );
  });

  try {
    await Promise.race([project.init(), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }

  loadAllServicesAfterInit(project);
  return project;
}

const cliHelpText = `
    ____               _           __  ______                 __
   / __ \\_________    (_)__  _____/ \\/ ____/________ _____  / /_
  / /_/ / ___/ __ \\  / / _ \\/ ___/ __\\/ __/ ___/ __ \\/ __ \\/ __ \\
 / ____/ /  / /_/ / / /  __/ /__/ /_/ \\/_/ / /  / /_/ / /_/ / / / /
/_/   /_/   \\____/_/ /\\___/\\___/\\__\\/____/_/   \\__,_/ .___/_/ /_/
                /___/                              /_/

用法：
  project-graph <file.prg> -o <out.svg>    把工程导出为 SVG（矢量，走 SVG 渲染分支）
  project-graph <file.prg> -o <out.png>    把工程导出为 PNG（canvas 截图，与界面渲染一致）
  project-graph <file.prg> -o -            把 SVG 写到 stdout
  project-graph <file.prg> -o a.png -s 4096   PNG 最大边（默认 4096）
  project-graph --help                     显示本帮助

说明：导出走应用内同一个渲染服务（stageExportSvg），
      用真实字体度量、主题颜色、圆角与连线，图片附件会一起写到 SVG 同目录。

https://project-graph.top/zh/features/cli

`;
