import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {
  BOOKS_DIR,
  CHAPTERS_DIR,
  CONVERTIBLE_WEBP_EXT_RE,
  WEBP_LOSSLESS_SIZE_LIMIT,
  normalizeTextForCompare,
} from './converter-config.mjs';
import { stripTagsAndMarkdown } from './html-parser.mjs';
import { blocksToMarkdown } from './markdown-render.mjs';

/**
 * Convert convertible raster images to WebP and strictly keep whichever buffer is smaller.
 */
export async function optimizeImageBuffer(origBuffer, origExt) {
  if (!CONVERTIBLE_WEBP_EXT_RE.test(origExt)) {
    return { buffer: origBuffer, ext: origExt, converted: false, savedBytes: 0 };
  }

  try {
    const meta = await sharp(origBuffer).metadata();
    const isSmall =
      (meta.width && meta.width <= WEBP_LOSSLESS_SIZE_LIMIT) ||
      (meta.height && meta.height <= WEBP_LOSSLESS_SIZE_LIMIT);
    const webpBuffer = await sharp(origBuffer)
      .webp(isSmall ? { lossless: true } : { quality: 80, effort: 4 })
      .toBuffer();

    if (webpBuffer.length < origBuffer.length) {
      return {
        buffer: webpBuffer,
        ext: '.webp',
        converted: true,
        savedBytes: origBuffer.length - webpBuffer.length,
      };
    }
  } catch {
    // Fallback to original bytes if sharp cannot decode this image
  }

  return { buffer: origBuffer, ext: origExt, converted: false, savedBytes: 0 };
}

/**
 * Deduplicate image filename by final stem+ext and write to imgOutDir, returning web path.
 */
export async function writeOptimizedImage({
  entryPath,
  origBuffer,
  imgOutDir,
  sourceId,
  usedNames,
  imageMap,
}) {
  const origBase = path.posix.basename(entryPath.replace(/\\/g, '/'));
  const origExt = path.posix.extname(origBase);
  const origStem = path.posix.basename(origBase, origExt);

  const opt = await optimizeImageBuffer(origBuffer, origExt);
  let outName = `${origStem}${opt.ext}`;
  if (usedNames.has(outName.toLowerCase())) {
    let counter = 2;
    while (usedNames.has(`${origStem}-${counter}${opt.ext}`.toLowerCase())) {
      counter += 1;
    }
    outName = `${origStem}-${counter}${opt.ext}`;
  }
  usedNames.add(outName.toLowerCase());

  await fs.writeFile(path.join(imgOutDir, outName), opt.buffer);

  const normalizedKey = entryPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const webPath = `/books/${sourceId}/images/${encodeURIComponent(outName)}`;
  imageMap.set(normalizedKey, webPath);
  imageMap.set(normalizedKey.toLowerCase(), webPath);
  imageMap.set(`__base__:${origBase.toLowerCase()}`, webPath);

  return { webPath, origBase, converted: opt.converted, savedBytes: opt.savedBytes };
}

function buildFrontmatter(bookId, title, order) {
  return [
    '---',
    `book: ${JSON.stringify(bookId)}`,
    `title: ${JSON.stringify(title)}`,
    `order: ${order}`,
    '---',
    '',
  ].join('\n');
}

export async function writeBookOutput({
  bookId,
  bookJson,
  spineSlice,
  titleMap,
  fallbackFirstTitle,
}) {
  const bookChaptersDir = path.join(CHAPTERS_DIR, bookId);
  await fs.rm(bookChaptersDir, { recursive: true, force: true });
  await fs.mkdir(bookChaptersDir, { recursive: true });
  await fs.mkdir(BOOKS_DIR, { recursive: true });

  const chaptersWritten = [];

  for (const parsed of spineSlice) {
    if (!parsed) continue;
    const nextOrder = chaptersWritten.length + 1;
    const mappedTitle = titleMap.get(parsed.resolvedKey);
    const firstHeading = parsed.blocks.find((b) => b.type === 'heading');
    const headingTitle = firstHeading
      ? stripTagsAndMarkdown(firstHeading.text).replace(/\s+/g, ' ').trim()
      : '';

    const chapterTitle =
      mappedTitle ||
      (nextOrder === 1 && fallbackFirstTitle ? fallbackFirstTitle : '') ||
      headingTitle ||
      `第 ${nextOrder} 节`;

    const bodyMd = blocksToMarkdown(parsed.blocks, chapterTitle);
    if (!bodyMd) continue;

    const fileStem = String(nextOrder).padStart(3, '0');
    await fs.writeFile(
      path.join(bookChaptersDir, `${fileStem}.md`),
      `${buildFrontmatter(bookId, chapterTitle, nextOrder)}\n${bodyMd}\n`,
      'utf8'
    );
    chaptersWritten.push({ order: nextOrder, title: chapterTitle });
  }

  if (chaptersWritten.length === 0) {
    await fs.rm(bookChaptersDir, { recursive: true, force: true });
    return null;
  }

  const finalMeta = { ...bookJson, chapterCount: chaptersWritten.length };
  if (!finalMeta.description) delete finalMeta.description;

  await fs.writeFile(
    path.join(BOOKS_DIR, `${bookId}.json`),
    `${JSON.stringify(finalMeta, null, 2)}\n`,
    'utf8'
  );

  return {
    bookId,
    title: finalMeta.title,
    chapters: chaptersWritten.length,
  };
}

/**
 * Scan existing src/content/books/*.json to support --skip-existing deduplication.
 */
export async function loadExistingIndex() {
  const ids = new Set();
  const seriesIds = new Set();
  const codes = new Set();
  const normalizedTitles = new Set();

  try {
    const files = await fs.readdir(BOOKS_DIR);
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const id = f.slice(0, -'.json'.length);
      ids.add(id.toLowerCase());
      const raw = await fs.readFile(path.join(BOOKS_DIR, f), 'utf8');
      const meta = JSON.parse(raw);
      if (meta.seriesId) seriesIds.add(String(meta.seriesId).toLowerCase());
      if (meta.code) codes.add(normalizeTextForCompare(String(meta.code)).toLowerCase());
      if (meta.title) normalizedTitles.add(normalizeTextForCompare(String(meta.title)).toLowerCase());
      if (meta.series) normalizedTitles.add(normalizeTextForCompare(String(meta.series)).toLowerCase());
    }
  } catch {
    // Directory may not exist yet
  }

  return { ids, seriesIds, codes, normalizedTitles };
}
