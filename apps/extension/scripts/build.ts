import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { deflateSync } from "node:zlib";

const extRoot = resolve(import.meta.dirname, "..");
const distDir = join(extRoot, "dist");
const cacheDir = join(extRoot, ".cache");
const NEUTTS_ENGINE_MODULE_URL =
  "https://brevitech-tools.static.hf.space/vendor/neutts/neutts-web.mjs";
const NEUTTS_ENGINE_WASM_URL =
  "https://brevitech-tools.static.hf.space/vendor/neutts/neutts-web.wasm";

const ORT_FILES = [
  "ort-wasm-simd-threaded.asyncify.mjs",
  "ort-wasm-simd-threaded.asyncify.wasm",
] as const;

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, Buffer.from(data)]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, Buffer.from(data), crcBuf]);
}

function generateIconPng(size: number): Buffer {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const samples = 4; // 4x4 supersampling for crisp edges at 16, 48, and 128px.
  const totalSamples = samples * samples;

  // Flat Editorial Teal (#0f766e) tile with warm-ivory (#f6f1e8) 3-bar glyph.
  const bgR = 15;
  const bgG = 118;
  const bgB = 110;
  const fgR = 246;
  const fgG = 241;
  const fgB = 232;

  function insideRoundedRect(x: number, y: number, rx: number, ry: number, hw: number, hh: number, rad: number): boolean {
    const dx = Math.max(Math.abs(x - rx) - (hw - rad), 0);
    const dy = Math.max(Math.abs(y - ry) - (hh - rad), 0);
    return dx * dx + dy * dy <= rad * rad;
  }

  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x += 1) {
      let insideTile = 0;
      let insideGlyph = 0;

      for (let sy = 0; sy < samples; sy += 1) {
        const py = (y + (sy + 0.5) / samples) / size;
        for (let sx = 0; sx < samples; sx += 1) {
          const px = (x + (sx + 0.5) / samples) / size;
          if (!insideRoundedRect(px, py, 0.5, 0.5, 0.4375, 0.4375, 0.21)) {
            continue;
          }
          insideTile += 1;
          const inBar =
            insideRoundedRect(px, py, 0.31, 0.5, 0.056, 0.14, 0.032) ||
            insideRoundedRect(px, py, 0.5, 0.5, 0.056, 0.24, 0.032) ||
            insideRoundedRect(px, py, 0.69, 0.5, 0.056, 0.18, 0.032);
          if (inBar) {
            insideGlyph += 1;
          }
        }
      }

      const idx = rowStart + 1 + x * 4;
      if (insideTile === 0) {
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
        raw[idx + 3] = 0;
        continue;
      }

      const fgMix = insideGlyph / insideTile;
      raw[idx] = Math.round(bgR + (fgR - bgR) * fgMix);
      raw[idx + 1] = Math.round(bgG + (fgG - bgG) * fgMix);
      raw[idx + 2] = Math.round(bgB + (fgB - bgB) * fgMix);
      raw[idx + 3] = Math.round((insideTile / totalSamples) * 255);
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", new Uint8Array(0)),
  ]);
}

async function runCmd(args: string[], cwd: string): Promise<void> {
  const proc = Bun.spawn(args, {
    cwd,
    stdout: "inherit",
    stderr: "inherit",
  });
  const code = await proc.exited;
  if (code !== 0) {
    throw new Error(`Command failed (${code}): ${args.join(" ")}`);
  }
}

async function ensureCachedFile(
  url: string,
  filename: string,
  minBytes: number,
): Promise<string> {
  mkdirSync(cacheDir, { recursive: true });
  const cachedPath = join(cacheDir, filename);
  if (existsSync(cachedPath)) {
    const size = statSync(cachedPath).size;
    if (size >= minBytes) {
      return cachedPath;
    }
  }
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${filename}: HTTP ${res.status}`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength < minBytes) {
    throw new Error(`Downloaded ${filename} unexpectedly small: ${bytes.byteLength} bytes`);
  }
  writeFileSync(cachedPath, bytes);
  return cachedPath;
}

function getDirSizeBytes(dir: string): number {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      total += getDirSizeBytes(full);
    } else if (entry.isFile()) {
      total += statSync(full).size;
    }
  }
  return total;
}

function formatMiB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function findOrtDistDir(): string {
  const candidates = [
    join(extRoot, "node_modules/onnxruntime-web/dist"),
    join(extRoot, "../workbench/node_modules/onnxruntime-web/dist"),
  ];
  for (const dir of candidates) {
    if (existsSync(join(dir, ORT_FILES[0]))) {
      return dir;
    }
  }
  throw new Error("Could not locate onnxruntime-web/dist containing ORT WASM/JSEP runtime files.");
}

function findPdfWorkerPath(): string {
  const candidates = [
    join(extRoot, "node_modules/pdfjs-dist/build/pdf.worker.min.mjs"),
    join(extRoot, "node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error("Could not locate pdfjs-dist pdf.worker.min.mjs.");
}

function walkTextFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkTextFiles(full, out);
    } else if (entry.isFile() && /\.(?:m?js|html)$/i.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Chrome Web Store MV3 static scanners reject any compiled bundle containing
 * remote `.mjs`/`.wasm` or CDN runtime URLs even inside unreachable fallback branches.
 * Both NeuTTS and ORT WASM runtimes are bundled locally under `/vendor/neutts/` and `/ort/`.
 */
function sanitizeAndAuditDistForCws(targetDistDir: string): void {
  const files = walkTextFiles(targetDistDir);
  let totalReplacements = 0;

  for (const file of files) {
    let src = readFileSync(file, "utf-8");
    const original = src;

    src = src.replaceAll(
      "https://brevitech-tools.static.hf.space/vendor/neutts/neutts-web.mjs",
      "/vendor/neutts/neutts-web.mjs",
    );
    src = src.replaceAll(
      "https://brevitech-tools.static.hf.space/vendor/neutts/neutts-web.wasm",
      "/vendor/neutts/neutts-web.wasm",
    );
    src = src.replace(
      /`https:\/\/cdn\.jsdelivr\.net\/npm\/onnxruntime-web@\$\{[^}]+\}\/dist\/`/g,
      '"/ort/"',
    );
    src = src.replace(
      /["'`]https:\/\/cdn\.jsdelivr\.net\/npm\/onnxruntime-web[^"'`]*["'`]/g,
      '"/ort/"',
    );

    if (src !== original) {
      writeFileSync(file, src, "utf-8");
      totalReplacements += 1;
    }
  }

  const forbiddenPatterns: Array<{ label: string; regex: RegExp }> = [
    { label: "cdn.jsdelivr.net", regex: /cdn\.jsdelivr\.net/i },
    { label: "unpkg.com", regex: /unpkg\.com/i },
    { label: "cdnjs.cloudflare.com", regex: /cdnjs\.cloudflare\.com/i },
    { label: "brevitech-tools.static.hf.space", regex: /brevitech-tools\.static\.hf\.space/i },
    {
      label: "remote .js/.mjs/.wasm URL",
      regex: /https?:\/\/[^\s"'`<>]+\.(?:m?js|wasm)(?:[?#][^\s"'`<>]*)?\b/i,
    },
  ];

  const allowedDocUrls = new Set([
    "https://github.com/huggingface/transformers.js",
    "https://huggingface.co/docs/transformers.js",
  ]);
  const violations: string[] = [];
  for (const file of files) {
    const src = readFileSync(file, "utf-8");
    for (const rule of forbiddenPatterns) {
      const globalRe = new RegExp(rule.regex.source, rule.regex.flags.includes("g") ? rule.regex.flags : `${rule.regex.flags}g`);
      for (const m of src.matchAll(globalRe)) {
        if (rule.label === "remote .js/.mjs/.wasm URL" && allowedDocUrls.has(m[0])) {
          continue;
        }
        const rel = file.slice(targetDistDir.length + 1);
        violations.push(`${rel}: matched ${rule.label} -> ${m[0]}`);
      }
    }
  }

  if (violations.length > 0) {
    throw new Error(
      `CWS Remotely Hosted Code audit failed:\n${violations.map((v) => `  - ${v}`).join("\n")}`,
    );
  }
  console.log(
    `CWS RHC audit passed (${files.length} files scanned, ${totalReplacements} file(s) sanitized, 0 remote code URLs).`,
  );
}

async function main(): Promise<void> {
  // 1. Run Vite multi-entry build (popup, offscreen, reader, background, workers).
  await runCmd(["bunx", "vite", "build"], extRoot);

  // 2. Build self-contained IIFE content script for chrome.scripting.executeScript.
  const contentResult = await Bun.build({
    entrypoints: [join(extRoot, "src/content/content.ts")],
    outdir: distDir,
    format: "iife",
    target: "browser",
    naming: "content.js",
    minify: false,
  });
  if (!contentResult.success) {
    for (const log of contentResult.logs) {
      console.error(log);
    }
    throw new Error("Failed to bundle content.js IIFE.");
  }

  // 3. Copy MV3 manifest.
  copyFileSync(join(extRoot, "public/manifest.json"), join(distDir, "manifest.json"));

  // 4. Generate crisp extension PNG icons.
  const iconsDir = join(distDir, "icons");
  mkdirSync(iconsDir, { recursive: true });
  for (const size of [16, 48, 128]) {
    writeFileSync(join(iconsDir, `icon${size}.png`), generateIconPng(size));
  }

  // 5. Prune duplicate Vite-emitted ORT wasm assets; both workers load from /ort/.
  const assetsDir = join(distDir, "assets");
  if (existsSync(assetsDir)) {
    for (const file of readdirSync(assetsDir)) {
      if (file.startsWith("ort-wasm-") && file.endsWith(".wasm")) {
        rmSync(join(assetsDir, file), { force: true });
      }
    }
  }

  // 6. Copy local ORT asyncify runtime files for MV3 CSP compliance.
  const ortSrc = findOrtDistDir();
  const ortDst = join(distDir, "ort");
  mkdirSync(ortDst, { recursive: true });
  for (const file of ORT_FILES) {
    copyFileSync(join(ortSrc, file), join(ortDst, file));
  }

  // 7. Copy PDF.js worker locally for MV3 CSP compliance.
  const pdfWorkerSrc = findPdfWorkerPath();
  const pdfDst = join(distDir, "vendor/pdfjs");
  mkdirSync(pdfDst, { recursive: true });
  copyFileSync(pdfWorkerSrc, join(pdfDst, "pdf.worker.min.mjs"));

  // 8. Cache & copy neutts-web.mjs + neutts-web.wasm locally (CWS MV3 bans remote JS & WASM).
  const neuttsModuleCached = await ensureCachedFile(NEUTTS_ENGINE_MODULE_URL, "neutts-web.mjs", 1_000);
  const neuttsWasmCached = await ensureCachedFile(
    NEUTTS_ENGINE_WASM_URL,
    "neutts-web.wasm",
    1_000_000,
  );
  const neuttsDst = join(distDir, "vendor/neutts");
  mkdirSync(neuttsDst, { recursive: true });
  copyFileSync(neuttsModuleCached, join(neuttsDst, "neutts-web.mjs"));
  copyFileSync(neuttsWasmCached, join(neuttsDst, "neutts-web.wasm"));

  // 8b. Strip unreachable CDN/remote runtime fallback URLs and fail on any remaining remote code URL.
  sanitizeAndAuditDistForCws(distDir);

  const distBytes = getDirSizeBytes(distDir);
  console.log(`ReadLayout Aloud MV3 extension built cleanly -> apps/extension/dist/ (${formatMiB(distBytes)})`);

  // 9. Optional Chrome Web Store / Edge Add-ons ZIP archive (--zip).
  if (process.argv.includes("--zip")) {
    const manifest = JSON.parse(readFileSync(join(distDir, "manifest.json"), "utf-8")) as {
      version?: string;
    };
    const version = manifest.version ?? "0.1.0";
    const zipName = `readlayout-aloud-v${version}.zip`;
    const zipPath = join(extRoot, zipName);
    if (existsSync(zipPath)) {
      rmSync(zipPath, { force: true });
    }
    await runCmd(["zip", "-q", "-r", `../${zipName}`, "."], distDir);
    const zipBytes = statSync(zipPath).size;
    console.log(
      `Packaged CWS archive -> apps/extension/${zipName} (${formatMiB(zipBytes)}, unpacked ${formatMiB(distBytes)})`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
