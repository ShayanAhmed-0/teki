import fs from "node:fs";
import path from "node:path";
import picomatch from "picomatch";
import { SNAPSHOT_MARKER } from "./snapshot.js";

const IGNORED_DIRS = new Set([
  ".git", "node_modules", "bower_components", "vendor", "dist", "build", "out", ".next", ".nuxt",
  "target", "__pycache__", ".venv", "venv", ".tox", ".mypy_cache", ".pytest_cache", ".gradle",
  ".idea", ".vscode", "coverage", ".turbo", ".cache", "Pods", ".dart_tool",
]);
const IGNORED_FILES = new Set([SNAPSHOT_MARKER, "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "Cargo.lock", "poetry.lock", "go.sum"]);
/** Secret-looking files are never shown to the model. */
const SECRET_FILE = /^(.env(..+)?|.*.(pem|key|p12|pfx|jks|keystore)|id_(rsa|dsa|ecdsa|ed25519)|.npmrc|.pypirc|.netrc|credentials(.json)?)$/i;
const isSecretFile = (name: string) => SECRET_FILE.test(name) && !/.(example|sample|template|dist)$/i.test(name);
const MAX_SEARCH_FILE_BYTES = 1_000_000;
const MAX_READ_LINES = 600;
const MAX_READ_FILE_BYTES = 5_000_000;
const MAX_READ_BYTES = 60_000;
const MANIFESTS = [
  "package.json", "pyproject.toml", "requirements.txt", "setup.py", "go.mod", "Cargo.toml", "pom.xml",
  "build.gradle", "build.gradle.kts", "Gemfile", "composer.json", "pubspec.yaml", "Dockerfile",
  "docker-compose.yml", "Makefile", "tsconfig.json", "*.csproj", "*.sln",
];

export interface FileEntry {
  path: string; // posix, relative to root
  size: number;
}

export interface WorkspaceInfo {
  name: string; // e.g. owner/repo
  ref?: string;
  sha?: string;
  description?: string | null;
  /** Base for links to files at this snapshot, e.g. https://github.com/o/r/blob/<sha>/ */
  webUrl?: string;
}

export class Workspace {
  readonly root: string;
  private files: FileEntry[] | null = null;

  constructor(
    root: string,
    readonly info: WorkspaceInfo,
  ) {
    this.root = fs.realpathSync(path.resolve(root));
  }

  /** Resolve a model-supplied path and refuse anything outside the workspace root. */
  resolve(relPath: string): string {
    const cleaned = (relPath || ".").replace(/\\/g, "/").replace(/^\/+/, "");
    const target = path.resolve(this.root, cleaned);
    const rel = path.relative(this.root, target);
    if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
      throw new Error(`Path "${relPath}" is outside the repository.`);
    }
    if (isSecretFile(path.basename(target))) throw new Error(`"${relPath}" looks like a secrets file and is not readable.`);
    if (fs.existsSync(target)) {
      const real = fs.realpathSync(target);
      const realRel = path.relative(this.root, real);
      if (realRel.startsWith("..") || path.isAbsolute(realRel)) throw new Error(`Path "${relPath}" is outside the repository.`);
    }
    return target;
  }

  toRel(abs: string): string {
    return path.relative(this.root, abs).split(path.sep).join("/");
  }

  listAllFiles(): FileEntry[] {
    if (this.files) return this.files;
    const out: FileEntry[] = [];
    const walk = (dir: string) => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (e.isSymbolicLink()) continue;
        const abs = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (!IGNORED_DIRS.has(e.name)) walk(abs);
        } else if (e.isFile() && !IGNORED_FILES.has(e.name) && !isSecretFile(e.name)) {
          out.push({ path: this.toRel(abs), size: fs.statSync(abs).size });
        }
      }
    };
    walk(this.root);
    out.sort((a, b) => a.path.localeCompare(b.path));
    this.files = out;
    return out;
  }

  /** One-line identity used to prefix tool output, so the model always knows which repo/commit a result came from. */
  header(): string {
    const at = this.info.ref ? ` @ ${this.info.ref}${this.info.sha ? ` (${this.info.sha.slice(0, 7)})` : ""}` : "";
    const links = this.info.webUrl ? ` · link files as ${this.info.webUrl}<path>#L<start>-L<end>` : "";
    return `[${this.info.name}${at}${links}]`;
  }

  overview(): string {
    const files = this.listAllFiles();
    const byExt = new Map<string, number>();
    for (const f of files) {
      const ext = path.extname(f.path).toLowerCase() || "(none)";
      byExt.set(ext, (byExt.get(ext) ?? 0) + 1);
    }
    const topExts = [...byExt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
    const isManifest = picomatch(MANIFESTS.map((m) => `**/${m}`), { dot: true, basename: false });
    const manifests = files.filter((f) => isManifest(f.path) && f.path.split("/").length <= 3).map((f) => f.path).slice(0, 30);
    const readme = files.find((f) => /^readme(\.\w+)?$/i.test(f.path));
    let readmeHead = "";
    if (readme) {
      readmeHead = fs.readFileSync(this.resolve(readme.path), "utf8").split("\n").slice(0, 40).join("\n");
    }
    const lines = [
      `Repository: ${this.info.name}${this.info.ref ? ` (ref ${this.info.ref}${this.info.sha ? ` @ ${this.info.sha.slice(0, 7)}` : ""})` : ""}`,
      this.info.description ? `Description: ${this.info.description}` : "",
      `Files indexed: ${files.length} (vendored/build dirs and lockfiles excluded)`,
      `File types: ${topExts.map(([e, n]) => `${e}:${n}`).join(", ")}`,
      `Manifests/config: ${manifests.join(", ") || "none found"}`,
      "",
      "Top-level layout:",
      this.listDir(".", 2),
      readme ? `\n${readme.path} (first 40 lines):\n${readmeHead}` : "\nNo README found.",
    ];
    return lines.filter((l) => l !== "").join("\n");
  }

  listDir(relPath: string, depth = 1): string {
    const abs = this.resolve(relPath);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw new Error(`Not a directory: ${relPath}`);
    const lines: string[] = [];
    const MAX = 400;
    const walk = (dir: string, level: number) => {
      const entries = fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((e) => !e.isSymbolicLink() && !(e.isDirectory() && IGNORED_DIRS.has(e.name)) && !IGNORED_FILES.has(e.name) && !isSecretFile(e.name))
        .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
      for (const e of entries) {
        if (lines.length >= MAX) return;
        const indent = "  ".repeat(level);
        if (e.isDirectory()) {
          lines.push(`${indent}${e.name}/`);
          if (level + 1 < depth) walk(path.join(dir, e.name), level + 1);
        } else {
          const size = fs.statSync(path.join(dir, e.name)).size;
          lines.push(`${indent}${e.name} (${formatSize(size)})`);
        }
      }
    };
    walk(abs, 0);
    if (lines.length >= MAX) lines.push(`... truncated at ${MAX} entries; list a subdirectory instead.`);
    return lines.join("\n") || "(empty directory)";
  }

  findFiles(pattern: string, limit = 200): string {
    const isMatch = picomatch(pattern, { dot: true, nocase: true });
    const hasSlash = pattern.includes("/");
    const matches = this.listAllFiles().filter((f) => isMatch(f.path) || (!hasSlash && isMatch(path.posix.basename(f.path))));
    if (matches.length === 0) return `No files match "${pattern}".`;
    const shown = matches.slice(0, limit).map((f) => f.path);
    return `${matches.length} file(s) match "${pattern}"${matches.length > limit ? ` (showing first ${limit})` : ""}:\n${shown.join("\n")}`;
  }

  search(opts: {
    query: string;
    isRegex?: boolean;
    caseSensitive?: boolean;
    pathGlob?: string;
    contextLines?: number;
    maxResults?: number;
  }): string {
    const { query, isRegex = false, caseSensitive = false, pathGlob, contextLines = 2, maxResults = 50 } = opts;
    let re: RegExp;
    try {
      re = new RegExp(isRegex ? query : escapeRegExp(query), caseSensitive ? "" : "i");
    } catch (err) {
      throw new Error(`Invalid regex: ${(err as Error).message}`);
    }
    const globMatch = pathGlob ? picomatch(pathGlob, { dot: true, nocase: true }) : null;
    const results: string[] = [];
    let matchCount = 0;
    let filesWithMatches = 0;
    let truncated = false;

    for (const f of this.listAllFiles()) {
      if (globMatch && !globMatch(f.path) && !(!pathGlob!.includes("/") && globMatch(path.posix.basename(f.path)))) continue;
      if (f.size > MAX_SEARCH_FILE_BYTES) continue;
      const text = readTextFile(this.resolve(f.path));
      if (text === null) continue;
      const lines = text.split(/\r?\n/);
      const hitLines: number[] = [];
      for (let i = 0; i < lines.length; i++) if (re.test(lines[i]!)) hitLines.push(i);
      if (hitLines.length === 0) continue;
      filesWithMatches++;

      const block: string[] = [`== ${f.path}`];
      let lastPrinted = -1;
      for (const hit of hitLines) {
        if (matchCount >= maxResults) {
          truncated = true;
          break;
        }
        matchCount++;
        const start = Math.max(0, hit - contextLines, lastPrinted + 1);
        const end = Math.min(lines.length - 1, hit + contextLines);
        if (lastPrinted >= 0 && start > lastPrinted + 1) block.push("   --");
        for (let i = start; i <= end; i++) {
          block.push(`${String(i + 1).padStart(5)}${i === hit ? ":" : " "} ${truncateLine(lines[i]!)}`);
        }
        lastPrinted = end;
      }
      results.push(block.join("\n"));
      if (truncated) break;
    }
    if (results.length === 0) return `No matches for ${isRegex ? "regex" : "text"} "${query}"${pathGlob ? ` in ${pathGlob}` : ""}.`;
    const header = `${matchCount} match(es) in ${filesWithMatches} file(s)${truncated ? ` - stopped at ${maxResults}; narrow the query or pathGlob for more` : ""}. Lines marked ':' match.`;
    return `${header}\n\n${results.join("\n\n")}`;
  }

  readFile(relPath: string, startLine = 1, endLine?: number): string {
    const abs = this.resolve(relPath);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new Error(`File not found: ${relPath}`);
    const size = fs.statSync(abs).size;
    if (size > MAX_READ_FILE_BYTES) {
      return `${relPath} is too large to read (${formatSize(size)}). Use search_code with pathGlob="${this.toRel(abs)}" to find the relevant lines.`;
    }
    const text = readTextFile(abs);
    if (text === null) return `${relPath} is a binary file (${formatSize(fs.statSync(abs).size)}); contents not shown.`;
    const lines = text.split(/\r?\n/);
    const start = Math.max(1, startLine);
    let end = Math.min(lines.length, endLine ?? start + MAX_READ_LINES - 1, start + MAX_READ_LINES - 1);
    const out: string[] = [];
    let bytes = 0;
    for (let i = start; i <= end; i++) {
      const line = `${String(i).padStart(5)}  ${truncateLine(lines[i - 1]!, 500)}`;
      bytes += line.length;
      if (bytes > MAX_READ_BYTES) {
        end = i - 1;
        break;
      }
      out.push(line);
    }
    const more = end < lines.length ? `\n[showing lines ${start}-${end} of ${lines.length}; call again with startLine=${end + 1} for more]` : "";
    return `${this.toRel(abs)} (lines ${start}-${end} of ${lines.length})\n${out.join("\n")}${more}`;
  }
}

function readTextFile(abs: string): string | null {
  const buf = fs.readFileSync(abs);
  const probe = buf.subarray(0, 8000);
  if (probe.includes(0)) return null;
  return buf.toString("utf8");
}

function truncateLine(line: string, max = 300): string {
  return line.length > max ? `${line.slice(0, max)} …[+${line.length - max} chars]` : line;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
