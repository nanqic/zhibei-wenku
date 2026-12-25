import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { convertChm } from './convert-chm.mjs';
import { convertEpub } from './convert-epub.mjs';
import {
  loadExistingIndex,
  normalizeTextForCompare,
  parseBookMetaFromFilename,
} from './lib/book-converter.mjs';

function parseCliArgs(argv) {
  let mode = 'auto';
  let skipExisting = false;
  const inputs = [];

  for (const arg of argv) {
    if (arg.startsWith('--mode=')) {
      const value = arg.slice('--mode='.length).trim().toLowerCase();
      if (!['auto', 'split', 'single'].includes(value)) {
        throw new Error(`Invalid --mode value "${value}". Expected auto, split, or single.`);
      }
      mode = value;
    } else if (arg === '--skip-existing') {
      skipExisting = true;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      inputs.push(arg);
    }
  }

  return { mode, skipExisting, inputs };
}

async function expandInputFiles(inputs) {
  const result = [];
  for (const input of inputs) {
    const abs = path.resolve(input);
    const stat = await fs.stat(abs);
    if (stat.isDirectory()) {
      const entries = await fs.readdir(abs);
      const matched = entries
        .filter((name) => /\.(epub|chm)$/i.test(name))
        .sort((a, b) => a.localeCompare(b, 'zh-CN'))
        .map((name) => path.join(abs, name));
      result.push(...matched);
    } else {
      result.push(abs);
    }
  }
  return result;
}

function isDuplicate(meta, existing) {
  const idLower = meta.sourceId.toLowerCase();
  if (existing.ids.has(idLower) || existing.seriesIds.has(idLower)) {
    return `id/series "${meta.sourceId}"`;
  }
  if (meta.code) {
    const codeKey = normalizeTextForCompare(meta.code).toLowerCase();
    if (existing.codes.has(codeKey)) {
      return `code "${meta.code}"`;
    }
  }
  const titleKey = normalizeTextForCompare(meta.title).toLowerCase();
  if (titleKey && existing.normalizedTitles.has(titleKey)) {
    return `title "${meta.title}"`;
  }
  return null;
}

export async function runCli(argv) {
  const { mode, skipExisting, inputs } = parseCliArgs(argv);
  if (inputs.length === 0) {
    console.error(
      'Usage: node scripts/convert.mjs [--mode=auto|split|single] [--skip-existing] <file-or-dir> [...]'
    );
    process.exit(1);
  }

  const files = await expandInputFiles(inputs);
  if (files.length === 0) {
    console.error('No .epub or .chm files found in provided path(s).');
    process.exit(1);
  }

  const existing = skipExisting ? await loadExistingIndex() : null;

  let succeeded = 0;
  let skipped = 0;
  let totalBooks = 0;
  let totalChapters = 0;
  let totalImages = 0;
  let totalWebp = 0;
  let totalSavedBytes = 0;
  const failures = [];

  for (const file of files) {
    const meta = parseBookMetaFromFilename(file);
    if (existing) {
      const reason = isDuplicate(meta, existing);
      if (reason) {
        console.log(`\nSkipping duplicate: ${path.basename(file)} (matched existing ${reason})`);
        skipped += 1;
        continue;
      }
    }

    try {
      const ext = path.extname(file).toLowerCase();
      const res = ext === '.chm' ? await convertChm(file) : await convertEpub(file, mode);

      succeeded += 1;
      totalBooks += res.books.length;
      totalChapters += res.books.reduce((sum, b) => sum + b.chapters, 0);
      totalImages += res.imageCount;
      totalWebp += res.webpCount;
      totalSavedBytes += res.savedBytes;

      if (existing) {
        existing.ids.add(meta.sourceId.toLowerCase());
        if (meta.code) existing.codes.add(normalizeTextForCompare(meta.code).toLowerCase());
        existing.normalizedTitles.add(normalizeTextForCompare(meta.title).toLowerCase());
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`  ✗ Failed: ${path.basename(file)} — ${message}`);
      failures.push({ file: path.basename(file), error: message });
    }
  }

  console.log(
    `\nFinished: ${succeeded} converted, ${skipped} skipped, ${failures.length} failed -> ${totalBooks} book(s), ${totalChapters} chapter(s).`
  );
  console.log(
    `Images: ${totalImages} total, ${totalWebp} converted to WebP, ${totalImages - totalWebp} kept original (saved ${(totalSavedBytes / 1024 / 1024).toFixed(2)} MB).`
  );

  if (failures.length > 0) {
    console.warn(`\nFailed files (${failures.length}):`);
    for (const f of failures) {
      console.warn(`  - ${f.file}: ${f.error}`);
    }
    if (succeeded === 0 && skipped === 0) {
      process.exit(1);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli(process.argv.slice(2)).catch((err) => {
    console.error('Conversion failed:', err);
    process.exit(1);
  });
}
