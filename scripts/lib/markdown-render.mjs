import { normalizeTextForCompare } from './converter-config.mjs';
import { stripTagsAndMarkdown } from './html-parser.mjs';

export function blocksToMarkdown(blocks, chapterTitle) {
  let working = [...blocks];

  if (working.length > 0 && working[0].type === 'heading') {
    const firstHeadingPlain = normalizeTextForCompare(stripTagsAndMarkdown(working[0].text));
    const chapterTitlePlain = normalizeTextForCompare(chapterTitle);
    if (firstHeadingPlain && chapterTitlePlain && firstHeadingPlain === chapterTitlePlain) {
      working = working.slice(1);
    }
  }

  const parts = [];
  let i = 0;

  while (i < working.length) {
    const b = working[i];

    if (b.type === 'paragraph' && b.isVerseCandidate && !b.inBlockquote) {
      const group = [];
      let j = i;
      while (
        j < working.length &&
        working[j].type === 'paragraph' &&
        working[j].isVerseCandidate &&
        !working[j].inBlockquote
      ) {
        group.push(working[j].text);
        j += 1;
      }

      if (group.length >= 2) {
        const quotedLines = group
          .flatMap((line) => line.split('\n'))
          .map((line) => `> ${line.trim()}`)
          .join('\n');
        parts.push(quotedLines);
      } else {
        parts.push(group[0]);
      }
      i = j;
      continue;
    }

    if (b.type === 'paragraph' && b.inBlockquote) {
      const group = [];
      let j = i;
      while (j < working.length && working[j].type === 'paragraph' && working[j].inBlockquote) {
        group.push(working[j].text);
        j += 1;
      }
      const quoted = group
        .map((p) =>
          p
            .split('\n')
            .map((line) => `> ${line.trim()}`)
            .join('\n')
        )
        .join('\n>\n');
      parts.push(quoted);
      i = j;
      continue;
    }

    if (b.type === 'heading') {
      const mdLevel = Math.min(4, Math.max(2, b.level + 1));
      parts.push(`${'#'.repeat(mdLevel)} ${b.text}`);
    } else if (b.type === 'image') {
      parts.push(`![](${b.src})`);
    } else if (b.type === 'hr') {
      parts.push('---');
    } else if (b.type === 'list' || b.type === 'table' || b.type === 'paragraph') {
      parts.push(b.text);
    }

    i += 1;
  }

  return parts.join('\n\n').trim();
}

export function extractBookSummary(spineSlice, maxLen = 68) {
  for (const parsed of spineSlice.slice(0, 4)) {
    if (!parsed) continue;
    for (const block of parsed.blocks) {
      if (block.type !== 'paragraph' || block.inBlockquote) continue;
      if (block.text.includes('inline-glyph')) continue;
      const plain = stripTagsAndMarkdown(block.text)
        .replace(/[\s\u00a0\u3000]+/g, ' ')
        .trim();
      if (plain.length < 20) continue;
      return plain.length > maxLen ? `${plain.slice(0, maxLen).trim()}…` : plain;
    }
  }
  return undefined;
}
