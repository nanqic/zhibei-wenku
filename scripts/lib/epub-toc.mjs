import * as cheerio from 'cheerio';
import {
  BIO_SUFFIX_RE,
  NON_BOOK_TOP_RE,
  SKIP_SPLIT_NODE_RE,
  VOLUME_SUFFIX_RE,
  classifyAuxNode,
  normalizeTextForCompare,
  resolveArchivePath,
} from './book-converter.mjs';

export function getZipEntryCI(zip, targetPath) {
  const direct = zip.file(targetPath);
  if (direct) return direct;
  const lower = targetPath.toLowerCase();
  const foundKey = Object.keys(zip.files).find(
    (k) => !zip.files[k].dir && k.toLowerCase() === lower
  );
  return foundKey ? zip.file(foundKey) : null;
}

export function parseNcxTree(ncxXml, ncxDir) {
  const $ = cheerio.load(ncxXml, { xmlMode: true });

  const parseNode = (el) => {
    const $np = $(el);
    const label = $np.children('navLabel').find('text').first().text().replace(/\s+/g, ' ').trim();
    const src = $np.children('content').attr('src') || '';
    const resolvedPath = src ? resolveArchivePath(ncxDir, src).toLowerCase() : '';
    const hasFragment = src.includes('#');
    const children = $np
      .children('navPoint')
      .toArray()
      .map(parseNode)
      .filter((node) => node.label || node.children.length > 0);

    return { label, src, resolvedPath, hasFragment, children };
  };

  return $('navMap > navPoint')
    .toArray()
    .map(parseNode)
    .filter((node) => node.label || node.children.length > 0);
}

export function buildTitleMapFromNodes(nodes, preferFirstFragmentForPath = null) {
  const rawMap = new Map();

  const visit = (list) => {
    for (const node of list) {
      if (node.resolvedPath && node.label) {
        const key = node.resolvedPath;
        const existing = rawMap.get(key);
        const isPreferredFirst =
          preferFirstFragmentForPath && key === preferFirstFragmentForPath && node.hasFragment;

        if (!existing) {
          rawMap.set(key, {
            label: node.label,
            hasFragment: node.hasFragment,
            locked: Boolean(isPreferredFirst),
          });
        } else if (!existing.locked && existing.hasFragment && !node.hasFragment) {
          rawMap.set(key, { label: node.label, hasFragment: false, locked: false });
        }
      }
      if (node.children.length > 0) visit(node.children);
    }
  };

  visit(nodes);

  const result = new Map();
  for (const [k, v] of rawMap.entries()) {
    result.set(k, v.label);
  }
  return result;
}

// Books that must remain a single volume even if toc.ncx has multiple top-level entries
const FORCE_SINGLE_IDS = new Set(['yizuo-05']);

export function shouldSplitCollection(topNodes, mode, title, sourceId) {
  if (mode === 'split') return true;
  if (mode === 'single') return false;
  if (sourceId && FORCE_SINGLE_IDS.has(sourceId)) return false;
  if (VOLUME_SUFFIX_RE.test(title)) return false;
  if (topNodes.length < 2) return false;

  const coreBooks = topNodes.filter(
    (n) => n.label && !NON_BOOK_TOP_RE.test(n.label) && !BIO_SUFFIX_RE.test(n.label)
  );
  const distinctFiles = new Set(coreBooks.map((n) => n.resolvedPath).filter(Boolean));
  const distinctLabels = new Set(coreBooks.map((n) => normalizeTextForCompare(n.label)));
  const hasNested = topNodes.some((n) => n.children.length > 0);

  if (coreBooks.length < 2 || distinctFiles.size < 2 || distinctLabels.size < 2) {
    return false;
  }

  return (
    hasNested ||
    (coreBooks.length >= 3 && coreBooks.length / Math.max(1, topNodes.length) >= 0.5)
  );
}

function makeTitleMapForSegment(node, slice, fallbackLabel) {
  const preferFragmentPath =
    node.children.length > 0 &&
    node.children[0].resolvedPath === node.resolvedPath &&
    node.children[0].hasFragment
      ? node.resolvedPath
      : null;

  const map = buildTitleMapFromNodes(
    node.children.length > 0 ? node.children : [node],
    preferFragmentPath
  );

  if (slice.length === 1 && (!map.has(slice[0].resolvedKey) || node.children.length === 0)) {
    map.set(slice[0].resolvedKey, fallbackLabel);
  }
  return map;
}

function mergeAuxInto(target, auxList) {
  for (const aux of auxList) {
    target.spineSlice.push(...aux.slice);
    for (const [k, v] of aux.titleMap.entries()) target.titleMap.set(k, v);
  }
}

export function planSplitBooks({ ncxTree, spineIndexMap, parsedSpine, title }) {
  const anchored = [];
  for (const node of ncxTree) {
    if (!node.resolvedPath) continue;
    const startIdx = spineIndexMap.get(node.resolvedPath);
    if (startIdx === undefined) continue;
    anchored.push({ node, startIdx });
  }
  anchored.sort((a, b) => a.startIdx - b.startIdx);

  const boundaries = [];
  for (const entry of anchored) {
    const prev = boundaries[boundaries.length - 1];
    if (!prev || prev.startIdx !== entry.startIdx) boundaries.push(entry);
  }

  const plannedBooks = [];
  let pendingPrepend = [];

  for (let i = 0; i < boundaries.length; i += 1) {
    const current = boundaries[i];
    const endIdx = i + 1 < boundaries.length ? boundaries[i + 1].startIdx : parsedSpine.length;
    const rawLabel = current.node.label.trim();
    if (SKIP_SPLIT_NODE_RE.test(rawLabel)) continue;

    const slice = parsedSpine.slice(current.startIdx, endIdx).filter(Boolean);
    if (slice.length === 0) continue;

    const kind = classifyAuxNode(rawLabel);
    const segTitleMap = makeTitleMapForSegment(current.node, slice, rawLabel);

    if (kind === 'prepend') {
      pendingPrepend.push({ label: rawLabel, slice, titleMap: segTitleMap });
      continue;
    }

    if (kind === 'append') {
      const lastBook = plannedBooks[plannedBooks.length - 1];
      if (lastBook) {
        mergeAuxInto(lastBook, [{ slice, titleMap: segTitleMap }]);
      } else {
        pendingPrepend.push({ label: rawLabel, slice, titleMap: segTitleMap });
      }
      continue;
    }

    const plan = { subTitle: rawLabel, mainSlice: slice, spineSlice: [], titleMap: new Map() };
    mergeAuxInto(plan, pendingPrepend);
    pendingPrepend = [];
    mergeAuxInto(plan, [{ slice, titleMap: segTitleMap }]);
    plannedBooks.push(plan);
  }

  if (pendingPrepend.length > 0) {
    const lastBook = plannedBooks[plannedBooks.length - 1];
    if (lastBook) {
      mergeAuxInto(lastBook, pendingPrepend);
    } else {
      const plan = { subTitle: title, mainSlice: [], spineSlice: [], titleMap: new Map() };
      mergeAuxInto(plan, pendingPrepend);
      plan.mainSlice = plan.spineSlice;
      plannedBooks.push(plan);
    }
  }

  return plannedBooks;
}
