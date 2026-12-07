import { readdir, lstat } from "node:fs/promises";
import { basename, extname, join, posix, relative, resolve } from "node:path";
import { cliError } from "./errors.js";
import { contentHash } from "./hash.js";
import { ensureSafeDirectory, isRelativeFilePath, readSafeFile } from "./paths.js";

export function isMarkdownWikiPath(filePath: string): boolean {
  return extname(posix.basename(filePath)) === ".md";
}

export interface WikiPageFile {
  fullPath: string;
  path: string;
  slug: string;
  shortName: string;
  content: string;
  hash: string;
  size: number;
  mtimeMs: number;
}

export interface SourceFile {
  fullPath: string;
  path: string;
  bytes: Uint8Array;
  hash: string;
  size: number;
  mtimeMs: number;
}

export interface WikiPageEntry {
  fullPath: string;
  path: string;
  slug: string;
  shortName: string;
  size: number;
  mtimeMs: number;
}

export interface SourceFileEntry {
  fullPath: string;
  path: string;
  size: number;
  mtimeMs: number;
}

export interface FrontmatterData {
  title: string;
  description: string;
  tags: string[];
  sources: string[];
}

export interface WikiLink {
  raw: string;
  target: string;
  display: string | null;
}

export async function collectWikiPageEntries(dir: string, base: string = dir): Promise<WikiPageEntry[]> {
  const entries: WikiPageEntry[] = [];
  await ensureSafeDirectory(base, dir);
  const items = await readdir(dir);

  for (const item of items) {
    const full = join(dir, item);
    const rel = relative(base, full);
    if (!isRelativeFilePath(rel)) throw cliError(`Unsupported local path; rename it before syncing: ${JSON.stringify(rel)}`);
    const s = await lstat(full);
    if (s.isSymbolicLink() || (!s.isDirectory() && !s.isFile())) {
      throw cliError(`Cannot sync a symlink or special file: ${full}`);
    }
    if (s.isDirectory()) {
      entries.push(...(await collectWikiPageEntries(full, base)));
      continue;
    }
    if (!isMarkdownWikiPath(item)) continue;

    const slug = rel.replace(/\.md$/, "");
    entries.push({
      fullPath: full,
      path: rel,
      slug,
      shortName: basename(rel, ".md"),
      size: s.size,
      mtimeMs: s.mtimeMs,
    });
  }

  return entries;
}

export async function collectSourceFileEntries(dir: string, base: string = dir): Promise<SourceFileEntry[]> {
  const entries: SourceFileEntry[] = [];
  await ensureSafeDirectory(base, dir);
  const items = await readdir(dir);

  for (const item of items) {
    const full = join(dir, item);
    const rel = relative(base, full);
    if (!isRelativeFilePath(rel)) throw cliError(`Unsupported local path; rename it before syncing: ${JSON.stringify(rel)}`);
    const s = await lstat(full);
    if (s.isSymbolicLink() || (!s.isDirectory() && !s.isFile())) {
      throw cliError(`Cannot sync a symlink or special file: ${full}`);
    }
    if (s.isDirectory()) {
      entries.push(...(await collectSourceFileEntries(full, base)));
      continue;
    }
    entries.push({
      fullPath: full,
      path: rel,
      size: s.size,
      mtimeMs: s.mtimeMs,
    });
  }

  return entries;
}

export async function loadWikiPage(entry: WikiPageEntry): Promise<WikiPageFile> {
  const root = resolve(entry.fullPath, ...entry.path.split("/").map(() => ".."));
  const content = (await readSafeFile(root, entry.fullPath)).toString("utf-8");
  return {
    fullPath: entry.fullPath,
    path: entry.path,
    slug: entry.slug,
    shortName: entry.shortName,
    content,
    hash: contentHash(content),
    size: entry.size,
    mtimeMs: entry.mtimeMs,
  };
}

export async function loadSourceFile(entry: SourceFileEntry): Promise<SourceFile> {
  const root = resolve(entry.fullPath, ...entry.path.split("/").map(() => ".."));
  const bytes = await readSafeFile(root, entry.fullPath);
  return {
    fullPath: entry.fullPath,
    path: entry.path,
    bytes,
    hash: contentHash(bytes),
    size: entry.size,
    mtimeMs: entry.mtimeMs,
  };
}

export async function collectWikiPages(dir: string, base: string = dir): Promise<WikiPageFile[]> {
  const entries = await collectWikiPageEntries(dir, base);
  const pages: WikiPageFile[] = [];
  for (const entry of entries) {
    pages.push(await loadWikiPage(entry));
  }
  return pages;
}

export async function collectSourceFiles(dir: string, base: string = dir): Promise<SourceFile[]> {
  const entries = await collectSourceFileEntries(dir, base);
  const files: SourceFile[] = [];
  for (const entry of entries) {
    files.push(await loadSourceFile(entry));
  }
  return files;
}

function decodeDoubleQuotedEscape(ch: string): string {
  switch (ch) {
    case "n": return "\n";
    case "r": return "\r";
    case "t": return "\t";
    case "0": return "\0";
    case "\\": return "\\";
    case '"': return '"';
    default: return ch;
  }
}

function hasOnlyTrailingComment(rest: string): boolean {
  const trimmed = rest.trimStart();
  return trimmed === "" || (rest.length > trimmed.length && trimmed.startsWith("#"));
}

function parseBlockScalar(raw: string): string {
  const s = raw.trimStart();
  if (s.startsWith('"') || s.startsWith("'")) {
    const quote = s[0];
    let i = 1;
    let out = "";
    let closed = false;
    while (i < s.length) {
      const ch = s[i];
      if (quote === '"' && ch === "\\" && i + 1 < s.length) {
        i++;
        out += decodeDoubleQuotedEscape(s[i++]);
        continue;
      }
      if (quote === "'" && ch === "'" && s[i + 1] === "'") {
        out += "'";
        i += 2;
        continue;
      }
      if (ch === quote) {
        closed = true;
        i++;
        break;
      }
      out += ch;
      i++;
    }
    if (!closed || !hasOnlyTrailingComment(s.slice(i))) return "";
    return out;
  }
  const commentMatch = /[ \t]+#/.exec(s);
  const withoutComment = commentMatch ? s.slice(0, commentMatch.index) : s;
  return withoutComment.trim();
}

function parseInlineList(value: string): string[] {
  if (!value.startsWith("[")) return [];
  const items: string[] = [];
  let i = 1;
  let closed = false;
  while (i < value.length) {
    while (i < value.length && (value[i] === " " || value[i] === "\t")) i++;
    if (i >= value.length) return [];
    if (value[i] === "]") {
      if (!hasOnlyTrailingComment(value.slice(i + 1))) return [];
      closed = true;
      break;
    }
    if (value[i] === '"' || value[i] === "'") {
      const quote = value[i++];
      let item = "";
      let quoteClosed = false;
      while (i < value.length) {
        const ch = value[i];
        if (quote === '"' && ch === "\\" && i + 1 < value.length) {
          i++;
          item += decodeDoubleQuotedEscape(value[i++]);
          continue;
        }
        if (quote === "'" && ch === "'" && value[i + 1] === "'") {
          item += "'";
          i += 2;
          continue;
        }
        if (ch === quote) {
          quoteClosed = true;
          i++;
          break;
        }
        item += ch;
        i++;
      }
      if (!quoteClosed) return [];
      while (i < value.length && (value[i] === " " || value[i] === "\t")) i++;
      if (i < value.length && value[i] === ",") {
        i++;
      } else if (i >= value.length || value[i] !== "]") {
        return [];
      }
      if (item.length > 0) items.push(item);
    } else {
      const start = i;
      while (i < value.length && value[i] !== "," && value[i] !== "]") i++;
      if (i >= value.length) return [];
      const token = value.slice(start, i).trim();
      if (token) items.push(token);
      if (value[i] === ",") i++;
    }
  }
  return closed ? items : [];
}

function isFrontmatterDelimiter(line: string): boolean {
  if (!line.startsWith("---")) return false;
  for (let i = 3; i < line.length; i++) {
    if (line[i] !== " " && line[i] !== "\t") return false;
  }
  return true;
}

function extractFrontmatterLines(content: string): string[] | null {
  const normalized = content.startsWith("\ufeff") ? content.slice(1) : content;
  const firstNewline = normalized.indexOf("\n");
  if (firstNewline === -1) return null;
  const firstRawLine = normalized.slice(0, firstNewline);
  const firstLine = firstRawLine.endsWith("\r") ? firstRawLine.slice(0, -1) : firstRawLine;
  if (!isFrontmatterDelimiter(firstLine)) return null;

  const lines: string[] = [];
  let cursor = firstNewline + 1;
  while (cursor <= normalized.length) {
    const newlineIndex = normalized.indexOf("\n", cursor);
    const rawLine = newlineIndex === -1
      ? normalized.slice(cursor)
      : normalized.slice(cursor, newlineIndex);
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (isFrontmatterDelimiter(line)) {
      return lines;
    }
    lines.push(line);
    if (newlineIndex === -1) break;
    cursor = newlineIndex + 1;
  }
  return null;
}

function readBlockList(lines: string[], startIndex: number): { items: string[]; nextIndex: number } {
  const items: string[] = [];
  let index = startIndex;
  while (index < lines.length) {
    const trimmed = lines[index].trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      index++;
      continue;
    }
    const bulletMatch = /^[ \t]*-(?:[ \t]+(.*))?$/.exec(lines[index]);
    if (!bulletMatch) break;
    const value = parseBlockScalar(bulletMatch[1] ?? "");
    if (value) items.push(value);
    index++;
  }
  return { items, nextIndex: index };
}

export function parseFrontmatter(content: string): FrontmatterData {
  const lines = extractFrontmatterLines(content);
  if (!lines) return { title: "", description: "", tags: [], sources: [] };

  let title = "";
  let description = "";
  let tags: string[] = [];
  let rawSources: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("title:")) {
      title = line.slice("title:".length).trim();
    } else if (line.startsWith("description:")) {
      description = line.slice("description:".length).trim();
    } else if (line.startsWith("tags:")) {
      const restAfterColon = line.slice("tags:".length);
      const rest = restAfterColon.trim();
      if (hasOnlyTrailingComment(restAfterColon)) {
        const block = readBlockList(lines, i + 1);
        tags = block.items;
        i = block.nextIndex - 1;
      } else {
        tags = parseInlineList(rest);
      }
    } else if (line.startsWith("sources:")) {
      const restAfterColon = line.slice("sources:".length);
      const rest = restAfterColon.trim();
      if (hasOnlyTrailingComment(restAfterColon)) {
        const block = readBlockList(lines, i + 1);
        rawSources = block.items;
        i = block.nextIndex - 1;
      } else {
        rawSources = parseInlineList(rest);
      }
    }
  }

  const sources = rawSources.map(normalizeSourceRef).filter(Boolean);
  for (const source of sources) {
    if (!isRelativeFilePath(source)) throw cliError(`Unsupported source reference: ${JSON.stringify(source)}`);
  }

  return { title, description, tags, sources };
}

export function normalizeSourceRef(path: string): string {
  return path.replace(/^sources\//, "");
}

export function parseWikiLinks(content: string): WikiLink[] {
  const links: WikiLink[] = [];
  const regex = /\[\[([^[\]]+)\]\]/g;

  for (const match of content.matchAll(regex)) {
    const raw = match[0];
    const inner = match[1].trim();
    const [targetPart, displayPart] = inner.split("|", 2);
    links.push({
      raw,
      target: targetPart.trim(),
      display: displayPart?.trim() ?? null,
    });
  }

  return links;
}

export function normalizeWikiLinkTarget(target: string): string {
  return target.split("#", 1)[0].trim();
}
