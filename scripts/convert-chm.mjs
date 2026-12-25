import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as cheerio from 'cheerio';
import {
  IMAGE_EXT_RE,
  PUBLIC_BOOKS_DIR,
  SKIP_SPLIT_NODE_RE,
  detectVolumeSeries,
  extractBookSummary,
  parseBookMetaFromFilename,
  parseHtmlToBlocks,
  resolveArchivePath,
  writeBookOutput,
  writeOptimizedImage,
} from './lib/book-converter.mjs';

const SEVEN_ZIP_CANDIDATES = [
  'C:\\Program Files\\7-Zip\\7z.exe',
  'C:\\Program Files (x86)\\7-Zip\\7z.exe',
  '7z.exe',
  '7z',
];

async function findSevenZip() {
  for (const candidate of SEVEN_ZIP_CANDIDATES) {
    if (candidate.includes('\\')) {
      try {
        await fs.access(candidate);
        return candidate;
      } catch {
        continue;
      }
    }
    return candidate;
  }
  return '7z';
}

function decodeHtmlBuffer(buf) {
  const headAscii = buf.subarray(0, Math.min(2048, buf.length)).toString('ascii').toLowerCase();
  const charsetMatch = headAscii.match(/charset\s*=\s*["']?([\w-]+)/);
  const declared = charsetMatch ? charsetMatch[1] : '';

  if (/^(gb2312|gbk|gb18030|cp936|x-gbk)$/.test(declared)) {
    return new TextDecoder('gb18030').decode(buf);
  }

  const utf8 = new TextDecoder('utf-8').decode(buf);
  if (utf8.includes('\uFFFD')) {
    return new TextDecoder('gb18030').decode(buf);
  }
  return utf8;
}

async function listFilesRecursive(dir, baseDir = dir) {
  const results = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const absPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await listFilesRecursive(absPath, baseDir)));
    } else if (entry.isFile()) {
      const relPosix = path.relative(baseDir, absPath).replace(/\\/g, '/');
      results.push({ absPath, relPosix });
    }
  }
  return results;
}

function parseHhcEntries(hhcText) {
  const $ = cheerio.load(hhcText, { decodeEntities: true });
  const entries = [];
  const seenFiles = new Set();

  $('object[type="text/sitemap"]').each((_, el) => {
    const $obj = $(el);
    let name = '';
    let local = '';

    $obj.find('param').each((__, param) => {
      const key = ($(param).attr('name') || '').toLowerCase();
      const value = ($(param).attr('value') || '').trim();
      if (key === 'name' && !name) name = value;
      if (key === 'local' && !local) local = value;
    });

    if (!local) return;
    const cleanRel = resolveArchivePath('', local);
    const key = cleanRel.toLowerCase();
    if (seenFiles.has(key)) return;
    seenFiles.add(key);

    entries.push({
      title: name.replace(/\s+/g, ' ').trim(),
      relPath: cleanRel,
      relKey: key,
    });
  });

  return entries;
}

export async function convertChm(chmPath) {
  const absPath = path.resolve(chmPath);
  const { category, code, title, sourceId, prefix, defaultSeries } =
    parseBookMetaFromFilename(absPath);

  console.log(`\nConverting CHM: ${path.basename(absPath)} -> ${sourceId} (${category} / ${title})`);

  const sevenZip = await findSevenZip();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zhibei-chm-'));

  try {
    execFileSync(sevenZip, ['x', '-y', `-o${tmpDir}`, absPath], { stdio: 'ignore' });

    const allFiles = await listFilesRecursive(tmpDir);
    const fileMap = new Map(allFiles.map((f) => [f.relPosix.toLowerCase(), f]));

    // 1. Extract & optimize images
    const imgOutDir = path.join(PUBLIC_BOOKS_DIR, sourceId, 'images');
    await fs.rm(imgOutDir, { recursive: true, force: true });
    await fs.mkdir(imgOutDir, { recursive: true });

    const imageMap = new Map();
    const usedNames = new Set();
    let imageCount = 0;
    let webpCount = 0;
    let savedBytes = 0;
    let coverWebPath;

    for (const file of allFiles) {
      if (!IMAGE_EXT_RE.test(file.relPosix)) continue;
      const origBuffer = await fs.readFile(file.absPath);
      const saved = await writeOptimizedImage({
        entryPath: file.relPosix,
        origBuffer,
        imgOutDir,
        sourceId,
        usedNames,
        imageMap,
      });
      imageCount += 1;
      if (saved.converted) webpCount += 1;
      savedBytes += saved.savedBytes;

      if (!coverWebPath && /^cover\./i.test(saved.origBase)) {
        coverWebPath = saved.webPath;
      }
    }

    // 2. Locate TOC (.hhc) for reading order and chapter titles
    const hhcFile = allFiles.find((f) => /\.hhc$/i.test(f.relPosix));
    let tocEntries = [];
    if (hhcFile) {
      const hhcBuf = await fs.readFile(hhcFile.absPath);
      tocEntries = parseHhcEntries(decodeHtmlBuffer(hhcBuf));
    }

    // Fallback to sorted .htm/.html files if .hhc is empty or missing
    if (tocEntries.length === 0) {
      tocEntries = allFiles
        .filter((f) => /\.html?$/i.test(f.relPosix))
        .sort((a, b) => a.relPosix.localeCompare(b.relPosix, 'zh-CN'))
        .map((f) => ({
          title: path.posix.basename(f.relPosix, path.posix.extname(f.relPosix)),
          relPath: f.relPosix,
          relKey: f.relPosix.toLowerCase(),
        }));
    }

    const titleMap = new Map();
    const parsedSpine = [];

    for (const toc of tocEntries) {
      if (SKIP_SPLIT_NODE_RE.test(toc.title)) continue;
      if (/cover/i.test(path.posix.basename(toc.relPath))) continue;

      const fileObj = fileMap.get(toc.relKey);
      if (!fileObj) continue;

      const rawBuf = await fs.readFile(fileObj.absPath);
      const rawHtml = decodeHtmlBuffer(rawBuf);
      const htmlDirRaw = path.posix.dirname(fileObj.relPosix);
      const htmlDir = htmlDirRaw === '.' ? '' : htmlDirRaw;

      const blocks = parseHtmlToBlocks(rawHtml, htmlDir, imageMap, { stripChmChrome: true });
      if (!blocks) continue;

      const key = fileObj.relPosix.toLowerCase();
      if (toc.title) titleMap.set(key, toc.title);
      parsedSpine.push({ resolvedKey: key, blocks });
    }

    const seriesInfo = defaultSeries ?? detectVolumeSeries(title, prefix);
    const summary = extractBookSummary(parsedSpine);

    const written = await writeBookOutput({
      bookId: sourceId,
      bookJson: {
        title,
        category,
        ...(code ? { code } : {}),
        ...(coverWebPath ? { cover: coverWebPath } : {}),
        ...(seriesInfo ? seriesInfo : {}),
        ...(summary ? { description: summary } : {}),
      },
      spineSlice: parsedSpine,
      titleMap,
    });

    console.log(
      `  ✓ Done: [${sourceId}] ${title} (${written?.chapters ?? 0} ch, ${imageCount} imgs, ${webpCount} webp, saved ${(savedBytes / 1024).toFixed(0)} KB)`
    );

    return { books: written ? [written] : [], imageCount, webpCount, savedBytes };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

// Allow direct execution: node scripts/convert-chm.mjs <file-or-dir>
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { runCli } = await import('./convert.mjs');
  await runCli(process.argv.slice(2));
}
