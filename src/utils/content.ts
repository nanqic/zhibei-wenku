export const BOOK_CATEGORIES = ['著作', '讲记', '译作', '演讲'] as const;
export type BookCategory = (typeof BOOK_CATEGORIES)[number];

/**
 * Extract the single-segment chapter URL slug from a Content Layer entry id.
 * e.g. "demo-book/001" -> "001"
 */
export function getChapterSlug(entryId: string): string {
  const parts = entryId.split('/');
  const last = parts[parts.length - 1] ?? entryId;
  return last.replace(/\.md$/i, '');
}
