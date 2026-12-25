import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import {
  INLINE_IMG_SIZE_LIMIT,
  escapeRawAngles,
  resolveArchivePath,
} from './converter-config.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEDRIS_MAP = JSON.parse(fs.readFileSync(path.join(__dirname, 'dedris-map.json'), 'utf8'));
const DEDRIS_FONT_RE = /\b(e?dedris-[a-z0-9]+)\b/i;

function extractDedrisFont(fontFamilyStr) {
  if (!fontFamilyStr) return null;
  const match = fontFamilyStr.match(DEDRIS_FONT_RE);
  if (!match) return null;
  const key = match[1].toLowerCase().replace(/^ededris-/, 'dedris-');
  return Object.prototype.hasOwnProperty.call(DEDRIS_MAP, key) ? key : null;
}

function extractClassDedrisMap($) {
  const map = new Map();
  $('style').each((_, el) => {
    const css = $(el).text() || '';
    const ruleRe = /([^{}]+)\{([^{}]+)\}/g;
    let m;
    while ((m = ruleRe.exec(css)) !== null) {
      const ffMatch = m[2].match(/font-family\s*:\s*([^;}]+)/i);
      if (!ffMatch) continue;
      const fontKey = extractDedrisFont(ffMatch[1]);
      if (!fontKey) continue;
      const selectors = m[1].split(',');
      for (const sel of selectors) {
        const clsRe = /\.([a-zA-Z0-9_-]+)/g;
        let cm;
        while ((cm = clsRe.exec(sel)) !== null) {
          map.set(cm[1], fontKey);
        }
      }
    }
  });
  return map;
}

function resolveElementDedrisFont($el, ctx, inheritedFont) {
  const style = $el.attr('style') || '';
  const ffMatch = style.match(/font-family\s*:\s*([^;]+)/i);
  if (ffMatch) {
    return extractDedrisFont(ffMatch[1]);
  }
  const classAttr = $el.attr('class') || '';
  if (classAttr && ctx.classDedrisMap && ctx.classDedrisMap.size > 0) {
    for (const cls of classAttr.split(/\s+/)) {
      if (ctx.classDedrisMap.has(cls)) {
        return ctx.classDedrisMap.get(cls);
      }
    }
  }
  return inheritedFont;
}

function convertDedrisText(text, fontKey) {
  const table = DEDRIS_MAP[fontKey];
  if (!table) return text;
  let out = '';
  for (const ch of text) {
    out += Object.prototype.hasOwnProperty.call(table, ch) ? table[ch] : ch;
  }
  return out;
}

function parseSizeAttr(val) {
  if (!val) return null;
  const n = Number.parseFloat(String(val));
  return Number.isFinite(n) ? n : null;
}

function isSmallInlineImage($img, hasSiblingText) {
  if (hasSiblingText) return true;

  const w = parseSizeAttr($img.attr('width'));
  const h = parseSizeAttr($img.attr('height'));
  if ((w !== null && w <= INLINE_IMG_SIZE_LIMIT) || (h !== null && h <= INLINE_IMG_SIZE_LIMIT)) {
    return true;
  }

  const style = $img.attr('style') || '';
  const sw = style.match(/(?:^|;)\s*width\s*:\s*([\d.]+)px/i);
  const sh = style.match(/(?:^|;)\s*height\s*:\s*([\d.]+)px/i);
  if (sw && Number.parseFloat(sw[1]) <= INLINE_IMG_SIZE_LIMIT) return true;
  if (sh && Number.parseFloat(sh[1]) <= INLINE_IMG_SIZE_LIMIT) return true;

  const parentTags = $img.parents().toArray().map((el) => el.tagName?.toLowerCase());
  return parentTags.includes('sub') || parentTags.includes('sup');
}

function resolveImageWebPath(src, htmlDir, imageMap) {
  if (!src || /^https?:\/\//i.test(src) || /^data:/i.test(src)) return null;
  const resolved = resolveArchivePath(htmlDir, src);
  const hit = imageMap.get(resolved) ?? imageMap.get(resolved.toLowerCase());
  if (hit) return hit;

  const base = path.posix.basename(resolved).toLowerCase();
  return imageMap.get(`__base__:${base}`) ?? null;
}

function isCenteredElement($el) {
  const align = ($el.attr('align') || '').toLowerCase();
  if (align === 'center') return true;
  const style = ($el.attr('style') || '').toLowerCase();
  return /text-align\s*:\s*center/.test(style);
}

function hasTextBesideImages($el) {
  const clone = $el.clone();
  clone.find('img').remove();
  return clone.text().replace(/[\s\u00a0\u3000]+/g, '').length > 0;
}

function cleanInlineWhitespace(str) {
  return str
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function stripTagsAndMarkdown(text) {
  return text
    .replace(/<[^>]+>/g, '')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/[*_`]/g, '')
    .trim();
}

function renderInlineNode($, node, ctx, hasSiblingText, activeDedrisFont = null) {
  if (node.type === 'text') {
    let raw = (node.data || '').replace(/\u00a0/g, ' ').replace(/[\r\n\t]+/g, ' ');
    if (activeDedrisFont) {
      raw = convertDedrisText(raw, activeDedrisFont);
    }
    return escapeRawAngles(raw);
  }
  if (node.type !== 'tag') return '';

  const tag = node.name.toLowerCase();
  if (tag === 'br') return '\n';

  if (tag === 'img') {
    const $img = $(node);
    const webPath = resolveImageWebPath($img.attr('src') || '', ctx.htmlDir, ctx.imageMap);
    if (!webPath) return '';
    if (isSmallInlineImage($img, hasSiblingText)) {
      return `<img src="${webPath}" class="inline-glyph" alt="" />`;
    }
    return `\n\n![](${webPath})\n\n`;
  }

  const nextDedrisFont = resolveElementDedrisFont($(node), ctx, activeDedrisFont);
  const inner = (node.children || [])
    .map((child) => renderInlineNode($, child, ctx, hasSiblingText, nextDedrisFont))
    .join('');

  if (tag === 'strong' || tag === 'b') {
    const trimmed = inner.trim();
    return !trimmed || trimmed.includes('\n') ? inner : `**${trimmed}**`;
  }
  if (tag === 'em' || tag === 'i') {
    const trimmed = inner.trim();
    return !trimmed || trimmed.includes('\n') ? inner : `*${trimmed}*`;
  }
  if (tag === 'a') {
    const href = ($(node).attr('href') || '').trim();
    const trimmed = inner.trim();
    return trimmed && /^https?:\/\//i.test(href) ? `[${trimmed}](${href})` : inner;
  }
  return inner;
}

function renderParagraphContent($, $p, ctx, inheritedDedrisFont = null) {
  const hasSiblingText = hasTextBesideImages($p);
  const activeFont = resolveElementDedrisFont($p, ctx, inheritedDedrisFont);
  const raw = ($p.get(0)?.children || [])
    .map((child) => renderInlineNode($, child, ctx, hasSiblingText, activeFont))
    .join('');
  return cleanInlineWhitespace(raw);
}

function handleParagraphNode($, node, ctx, outBlocks, inBlockquote) {
  const $p = $(node);
  const imgs = $p.find('img').toArray();
  if (!hasTextBesideImages($p) && imgs.length > 0) {
    for (const imgEl of imgs) {
      const $img = $(imgEl);
      const webPath = resolveImageWebPath($img.attr('src') || '', ctx.htmlDir, ctx.imageMap);
      if (!webPath) continue;
      if (isSmallInlineImage($img, false)) {
        outBlocks.push({
          type: 'paragraph',
          text: `<img src="${webPath}" class="inline-glyph" alt="" />`,
          isVerseCandidate: false,
          inBlockquote,
        });
      } else {
        outBlocks.push({ type: 'image', src: webPath });
      }
    }
    return;
  }

  const content = renderParagraphContent($, $p, ctx);
  if (!content) return;

  const plainLen = stripTagsAndMarkdown(content).replace(/\s+/g, '').length;
  const isVerseCandidate =
    isCenteredElement($p) &&
    !content.includes('![](') &&
    !content.includes('inline-glyph') &&
    plainLen >= 4 &&
    plainLen <= 48;

  outBlocks.push({ type: 'paragraph', text: content, isVerseCandidate, inBlockquote });
}

function handleTableNode($, node, ctx, outBlocks, inBlockquote) {
  const rows = [];
  $(node)
    .find('tr')
    .each((_, tr) => {
      const cells = $(tr)
        .children('th, td')
        .toArray()
        .map((cell) =>
          renderParagraphContent($, $(cell), ctx)
            .replace(/\n+/g, ' ')
            .replace(/\|/g, '\\|')
            .trim()
        );
      if (cells.some((c) => c.length > 0)) rows.push(cells);
    });
  if (rows.length === 0) return;

  const colCount = Math.max(...rows.map((r) => r.length));
  if (colCount >= 2 && rows.length >= 2) {
    const pad = (r) => [...r, ...Array(colCount - r.length).fill('')];
    const header = pad(rows[0]);
    const md = [
      `| ${header.join(' | ')} |`,
      `| ${header.map(() => '---').join(' | ')} |`,
      ...rows.slice(1).map((r) => `| ${pad(r).join(' | ')} |`),
    ].join('\n');
    outBlocks.push({ type: 'table', text: md });
    return;
  }

  for (const r of rows) {
    const line = r.filter(Boolean).join('　');
    if (line) {
      outBlocks.push({ type: 'paragraph', text: line, isVerseCandidate: false, inBlockquote });
    }
  }
}

function extractBlocks($, container, ctx, outBlocks, inBlockquote = false) {
  const children = $(container).contents().toArray();
  for (const node of children) {
    if (node.type === 'text') {
      const txt = cleanInlineWhitespace(escapeRawAngles(node.data || ''));
      if (txt) outBlocks.push({ type: 'paragraph', text: txt, isVerseCandidate: false, inBlockquote });
      continue;
    }
    if (node.type !== 'tag') continue;
    const tag = node.name.toLowerCase();

    if (['style', 'script', 'noscript', 'xml', 'meta', 'link', 'object', 'head'].includes(tag)) {
      continue;
    }
    if (/^h[1-6]$/.test(tag)) {
      const level = Math.min(4, Number.parseInt(tag[1], 10));
      const $h = $(node);
      const activeFont = resolveElementDedrisFont($h, ctx, null);
      const text = cleanInlineWhitespace(
        ($h.get(0)?.children || [])
          .map((c) => renderInlineNode($, c, ctx, hasTextBesideImages($h), activeFont))
          .join('')
      );
      if (text) outBlocks.push({ type: 'heading', level, text });
    } else if (tag === 'p') {
      handleParagraphNode($, node, ctx, outBlocks, inBlockquote);
    } else if (tag === 'img') {
      const webPath = resolveImageWebPath($(node).attr('src') || '', ctx.htmlDir, ctx.imageMap);
      if (webPath) outBlocks.push({ type: 'image', src: webPath });
    } else if (tag === 'ul' || tag === 'ol') {
      const ordered = tag === 'ol';
      const items = [];
      $(node)
        .children('li')
        .each((idx, li) => {
          const text = renderParagraphContent($, $(li), ctx).replace(/\n+/g, ' ');
          if (text) items.push(ordered ? `${idx + 1}. ${text}` : `- ${text}`);
        });
      if (items.length > 0) outBlocks.push({ type: 'list', text: items.join('\n') });
    } else if (tag === 'table') {
      handleTableNode($, node, ctx, outBlocks, inBlockquote);
    } else if (tag === 'hr') {
      outBlocks.push({ type: 'hr' });
    } else if (tag === 'blockquote') {
      extractBlocks($, node, ctx, outBlocks, true);
    } else {
      extractBlocks($, node, ctx, outBlocks, inBlockquote);
    }
  }
}

/**
 * Clean HTML string (Word 2003 / Word-2-CHM) into structured content blocks.
 */
export function parseHtmlToBlocks(rawHtml, htmlDir, imageMap, { stripChmChrome = false } = {}) {
  const $ = cheerio.load(rawHtml, { decodeEntities: true });
  const classDedrisMap = extractClassDedrisMap($);
  $('style, script, noscript, xml, head, object, meta, link').remove();

  if (stripChmChrome) {
    $('table').each((_, tableEl) => {
      const $table = $(tableEl);
      if ($table.find('.moHeader, .moFooter').length === 0) return;
      const clone = $table.clone();
      clone.find('.moHeader, .moFooter').remove();
      const remainingText = clone.text().replace(/[\s\u00a0\u3000]+/g, '');
      if (!remainingText && clone.find('img').length === 0) $table.remove();
    });
    $('.moHeader, .moFooter').remove();
  }

  const bodyEl = $('body').get(0) ?? $.root().get(0);
  if (!bodyEl) return null;

  const blocks = [];
  extractBlocks($, bodyEl, { htmlDir, imageMap, classDedrisMap }, blocks);

  const hasBlockImg = blocks.some((b) => b.type === 'image');
  const approxTextLen = blocks
    .map((b) => (b.text ? stripTagsAndMarkdown(b.text) : ''))
    .join('')
    .replace(/\s+/g, '').length;

  return approxTextLen < 5 && !hasBlockImg ? null : blocks;
}
