import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as cheerio from 'cheerio';
import JSZip from 'jszip';
import {
  IMAGE_EXT_RE,
  PUBLIC_BOOKS_DIR,
  detectVolumeSeries,
  extractBookSummary,
  parseBookMetaFromFilename,
  parseHtmlToBlocks,
  resolveArchivePath,
  writeBookOutput,
  writeOptimizedImage,
} from './lib/book-converter.mjs';
import {
  buildTitleMapFromNodes,
  getZipEntryCI,
  parseNcxTree,
  planSplitBooks,
  shouldSplitCollection,
} from './lib/epub-toc.mjs';

async function parseSpineItem(zip, item, imageMap) {
  const baseName = path.posix.basename(item.resolved);
  if (/cover/i.test(item.id) || /cover/i.test(baseName)) return null;
  if (!/\.(x?html?|xml)$/i.test(item.resolved)) return null;

  const entry = getZipEntryCI(zip, item.resolved);
  if (!entry) return null;

  const rawHtml = await entry.async('string');
  const htmlDirRaw = path.posix.dirname(item.resolved);
  const htmlDir = htmlDirRaw === '.' ? '' : htmlDirRaw;
  const blocks = parseHtmlToBlocks(rawHtml, htmlDir, imageMap);
  return blocks ? { resolvedKey: item.resolved.toLowerCase(), blocks } : null;
}

async function readOpfAndNcx(zip, absPath) {
  const containerEntry = getZipEntryCI(zip, 'META-INF/container.xml');
  if (!containerEntry) throw new Error(`Missing META-INF/container.xml in ${absPath}`);
  const containerXml = await containerEntry.async('string');
  const opfPath = cheerio.load(containerXml, { xmlMode: true })('rootfile').attr('full-path');
  if (!opfPath) throw new Error(`Missing rootfile full-path in ${absPath}`);
  const opfDirRaw = path.posix.dirname(opfPath);
  const opfDir = opfDirRaw === '.' ? '' : opfDirRaw;

  const opfEntry = getZipEntryCI(zip, opfPath);
  if (!opfEntry) throw new Error(`Missing OPF file "${opfPath}" in ${absPath}`);
  const $opf = cheerio.load(await opfEntry.async('string'), { xmlMode: true });

  const author = $opf('dc\\:creator, creator').first().text().trim() || undefined;
  const manifest = new Map();
  let coverId = $opf('meta[name="cover"]').attr('content') || '';
  let ncxItem = null;

  $opf('manifest > item').each((_, el) => {
    const $item = $opf(el);
    const id = $item.attr('id') || '';
    const href = $item.attr('href') || '';
    const mediaType = $item.attr('media-type') || '';
    const properties = $item.attr('properties') || '';
    const resolved = resolveArchivePath(opfDir, href);

    const record = { id, href, mediaType, properties, resolved };
    manifest.set(id, record);

    if (!coverId && properties.split(/\s+/).includes('cover-image')) coverId = id;
    if (!ncxItem && (mediaType === 'application/x-dtbncx+xml' || /\.ncx$/i.test(resolved))) {
      ncxItem = record;
    }
  });

  const spineItems = $opf('spine > itemref')
    .toArray()
    .map((el) => manifest.get($opf(el).attr('idref') || ''))
    .filter(Boolean);

  let ncxTree = [];
  if (ncxItem) {
    const ncxEntry = getZipEntryCI(zip, ncxItem.resolved);
    if (ncxEntry) {
      const ncxDirRaw = path.posix.dirname(ncxItem.resolved);
      ncxTree = parseNcxTree(await ncxEntry.async('string'), ncxDirRaw === '.' ? '' : ncxDirRaw);
    }
  }

  return { author, manifest, coverId, spineItems, ncxTree };
}

async function extractEpubImages(zip, manifest, coverId, sourceId) {
  const imgOutDir = path.join(PUBLIC_BOOKS_DIR, sourceId, 'images');
  await fs.rm(imgOutDir, { recursive: true, force: true });
  await fs.mkdir(imgOutDir, { recursive: true });

  const imageMap = new Map();
  const usedNames = new Set();
  const seenEntries = new Set();
  let imageCount = 0;
  let webpCount = 0;
  let savedBytes = 0;
  let coverWebPath;

  const processImage = async (entryPath, isCover = false) => {
    const normLower = entryPath.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
    if (seenEntries.has(normLower)) return;
    const entry = getZipEntryCI(zip, entryPath);
    if (!entry) return;
    seenEntries.add(normLower);

    const origBuffer = await entry.async('nodebuffer');
    const saved = await writeOptimizedImage({
      entryPath,
      origBuffer,
      imgOutDir,
      sourceId,
      usedNames,
      imageMap,
    });
    imageCount += 1;
    if (saved.converted) webpCount += 1;
    savedBytes += saved.savedBytes;

    if (isCover || (!coverWebPath && /^cover\./i.test(saved.origBase))) {
      coverWebPath = saved.webPath;
    }
  };

  for (const item of manifest.values()) {
    if (item.mediaType.startsWith('image/') || IMAGE_EXT_RE.test(item.resolved)) {
      await processImage(item.resolved, item.id === coverId);
    }
  }
  for (const zipKey of Object.keys(zip.files)) {
    if (!zip.files[zipKey].dir && IMAGE_EXT_RE.test(zipKey)) {
      await processImage(zipKey, false);
    }
  }

  return { imageMap, imageCount, webpCount, savedBytes, coverWebPath };
}

export async function convertEpub(epubPath, mode = 'auto') {
  const absPath = path.resolve(epubPath);
  const { category, code, title, sourceId, prefix, defaultSeries } =
    parseBookMetaFromFilename(absPath);

  console.log(`\nConverting EPUB: ${path.basename(absPath)} -> ${sourceId} (${category} / ${title})`);

  const zip = await JSZip.loadAsync(await fs.readFile(absPath));
  const { author, manifest, coverId, spineItems, ncxTree } = await readOpfAndNcx(zip, absPath);
  const { imageMap, imageCount, webpCount, savedBytes, coverWebPath } = await extractEpubImages(
    zip,
    manifest,
    coverId,
    sourceId
  );

  const parsedSpine = [];
  const spineIndexMap = new Map();
  for (const item of spineItems) {
    spineIndexMap.set(item.resolved.toLowerCase(), parsedSpine.length);
    parsedSpine.push(await parseSpineItem(zip, item, imageMap));
  }

  const splitMode = shouldSplitCollection(ncxTree, mode, title, sourceId);
  const writtenBooks = [];

  if (splitMode) {
    console.log(`  Mode: SPLIT collection (${ncxTree.length} top-level nav entries)`);
    const plannedBooks = planSplitBooks({ ncxTree, spineIndexMap, parsedSpine, title });

    let bookIdx = 0;
    for (const plan of plannedBooks) {
      bookIdx += 1;
      const subBookId = `${sourceId}-${String(bookIdx).padStart(2, '0')}`;
      const summary = extractBookSummary(plan.mainSlice) ?? extractBookSummary(plan.spineSlice);
      const written = await writeBookOutput({
        bookId: subBookId,
        bookJson: {
          title: plan.subTitle,
          category,
          ...(code ? { code } : {}),
          ...(author ? { author } : {}),
          ...(coverWebPath ? { cover: coverWebPath } : {}),
          series: title,
          seriesId: sourceId,
          seriesOrder: bookIdx,
          ...(summary ? { description: summary } : {}),
        },
        spineSlice: plan.spineSlice,
        titleMap: plan.titleMap,
        fallbackFirstTitle: plan.spineSlice.length === 1 ? plan.subTitle : undefined,
      });
      if (written) writtenBooks.push(written);
    }

    console.log(
      `  ✓ Split into ${writtenBooks.length} books (${imageCount} imgs, ${webpCount} webp, saved ${(savedBytes / 1024).toFixed(0)} KB)`
    );
  } else {
    const seriesInfo = defaultSeries ?? detectVolumeSeries(title, prefix);
    console.log(
      `  Mode: SINGLE volume${seriesInfo ? ` (series: ${seriesInfo.series} #${seriesInfo.seriesOrder})` : ''}`
    );

    const validSpine = parsedSpine.filter(Boolean);
    const summary = extractBookSummary(validSpine);
    const written = await writeBookOutput({
      bookId: sourceId,
      bookJson: {
        title,
        category,
        ...(code ? { code } : {}),
        ...(author ? { author } : {}),
        ...(coverWebPath ? { cover: coverWebPath } : {}),
        ...(seriesInfo ? seriesInfo : {}),
        ...(summary ? { description: summary } : {}),
      },
      spineSlice: validSpine,
      titleMap: buildTitleMapFromNodes(ncxTree),
    });

    if (written) writtenBooks.push(written);
    console.log(
      `  ✓ Done: [${sourceId}] ${title} (${written?.chapters ?? 0} ch, ${imageCount} imgs, ${webpCount} webp, saved ${(savedBytes / 1024).toFixed(0)} KB)`
    );
  }

  return { books: writtenBooks, imageCount, webpCount, savedBytes };
}

// Allow direct execution: node scripts/convert-epub.mjs <file-or-dir>
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { runCli } = await import('./convert.mjs');
  await runCli(process.argv.slice(2));
}
