import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
export const BOOKS_DIR = path.join(PROJECT_ROOT, 'src', 'content', 'books');
export const CHAPTERS_DIR = path.join(PROJECT_ROOT, 'src', 'content', 'chapters');
export const PUBLIC_BOOKS_DIR = path.join(PROJECT_ROOT, 'public', 'books');

export const CATEGORY_PREFIX = {
  著作: 'zhuzuo',
  讲记: 'jiangji',
  译作: 'yizuo',
  演讲: 'yanjiang',
};

export const IMAGE_EXT_RE = /\.(jpe?g|png|gif|webp|svg)$/i;
export const CONVERTIBLE_WEBP_EXT_RE = /\.(jpe?g|png|gif)$/i;
export const INLINE_IMG_SIZE_LIMIT = 48;
export const WEBP_LOSSLESS_SIZE_LIMIT = 64;

export const NON_BOOK_TOP_RE =
  /^(第[一二三四五六七八九十百千0-9]+[课章品节卷回讲]|[一二三四五六七八九十]+[、.\s]|问[:：]|[0-9]+岁|封面|扉页|封底|版权|序[言]?|译\s*序|译者言|前\s*言|引\s*言|目\s*录|附\s*录|思考题|思\s*考\s*题|注释|后记|结语)/;
export const BIO_SUFFIX_RE = /(简介|略传|密传|小传)$/;
export const SKIP_SPLIT_NODE_RE = /^(目\s*录|封面|扉页|封底|版权页?)$/;
const PREPEND_AUX_EXACT_RE = /^(前言|序言?|自序|总序|译序|译者言|引言|编者按)$/;
const PREPEND_AUX_SUFFIX_RE = /(简介|略传|密传|小传|科判)$/;
const APPEND_AUX_EXACT_RE = /^(后记|注释|附录|结语|跋|思考题)$/;
const APPEND_AUX_SUFFIX_RE = /思考题$/;
export const VOLUME_SUFFIX_RE = /^(.+?)\s*(?:[（(]?([上中下]|[0-9]{1,3})[）)]?)$/;
const CN_VOLUME_ORDER = { 上: 1, 中: 2, 下: 3 };

/**
 * Parse book category, optional code, title, ASCII-safe sourceId, and optional default series.
 */
export function parseBookMetaFromFilename(filePath) {
  const baseName = path.basename(filePath);
  const match = baseName.match(/^【(著作|讲记|译作|大学演讲|演讲)(\d*)】(.+?)\.(?:epub|chm)$/i);

  if (match) {
    const rawCat = match[1];
    const num = match[2] || '';
    const title = match[3].trim();
    const isUniversitySpeech = rawCat === '大学演讲';
    const category = isUniversitySpeech ? '演讲' : rawCat;
    const prefix = CATEGORY_PREFIX[category];
    const sourceId = num
      ? `${prefix}-${num}`
      : `${prefix}-${crypto.createHash('sha1').update(title).digest('hex').slice(0, 8)}`;
    const code = num ? `${rawCat}${num}` : undefined;
    const defaultSeries = isUniversitySpeech
      ? {
          series: '大学演讲',
          seriesId: 'yanjiang-daxue',
          seriesOrder: num ? Number.parseInt(num, 10) : undefined,
        }
      : undefined;

    return { category, code, title, sourceId, prefix, defaultSeries };
  }

  const title = baseName.replace(/\.(?:epub|chm)$/i, '').trim();
  const sourceId = `book-${crypto.createHash('sha1').update(title).digest('hex').slice(0, 8)}`;
  return {
    category: '著作',
    code: undefined,
    title,
    sourceId,
    prefix: 'book',
    defaultSeries: undefined,
  };
}

export function detectVolumeSeries(title, prefix) {
  const match = title.match(VOLUME_SUFFIX_RE);
  if (!match) return null;

  const series = match[1].trim();
  const token = match[2];
  if (!series || series.length < 2) return null;

  const order = token in CN_VOLUME_ORDER ? CN_VOLUME_ORDER[token] : Number.parseInt(token, 10);
  if (!Number.isFinite(order)) return null;

  const seriesId = `${prefix}-series-${crypto
    .createHash('sha1')
    .update(series)
    .digest('hex')
    .slice(0, 8)}`;

  return { series, seriesId, seriesOrder: order };
}

export function safeDecodeURIComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function resolveArchivePath(baseDir, href) {
  const cleanHref = safeDecodeURIComponent(href.split('#')[0].split('?')[0]).replace(/\\/g, '/');
  const joined = baseDir ? path.posix.join(baseDir, cleanHref) : cleanHref;
  return path.posix.normalize(joined).replace(/^\/+/, '');
}

export function normalizeTextForCompare(text) {
  return text.replace(/[\s\u00a0\u3000]+/g, '').trim();
}

export function escapeRawAngles(text) {
  return text.replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function classifyAuxNode(rawLabel) {
  const compact = normalizeTextForCompare(rawLabel);
  if (PREPEND_AUX_EXACT_RE.test(compact) || PREPEND_AUX_SUFFIX_RE.test(compact)) {
    return 'prepend';
  }
  if (APPEND_AUX_EXACT_RE.test(compact) || APPEND_AUX_SUFFIX_RE.test(compact)) {
    return 'append';
  }
  return 'book';
}
