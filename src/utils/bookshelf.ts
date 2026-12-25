import type { CollectionEntry } from 'astro:content';
import { BOOK_CATEGORIES, type BookCategory } from './content';

export interface SeriesGroup {
  seriesId: string;
  seriesName: string;
  items: CollectionEntry<'books'>[];
}

export interface CategoryGroup {
  category: BookCategory;
  totalCount: number;
  seriesGroups: SeriesGroup[];
}

export function groupBySeries(items: CollectionEntry<'books'>[]): SeriesGroup[] {
  const map = new Map<string, SeriesGroup>();
  const standalone: CollectionEntry<'books'>[] = [];

  for (const book of items) {
    if (book.data.seriesId && book.data.series) {
      const existing = map.get(book.data.seriesId);
      if (existing) {
        existing.items.push(book);
      } else {
        map.set(book.data.seriesId, {
          seriesId: book.data.seriesId,
          seriesName: book.data.series,
          items: [book],
        });
      }
    } else {
      standalone.push(book);
    }
  }

  const groups = Array.from(map.values()).map((group) => ({
    ...group,
    items: group.items.sort(
      (a, b) =>
        (a.data.seriesOrder ?? Number.MAX_SAFE_INTEGER) -
          (b.data.seriesOrder ?? Number.MAX_SAFE_INTEGER) ||
        a.data.title.localeCompare(b.data.title, 'zh-CN')
    ),
  }));

  groups.sort((a, b) => a.seriesName.localeCompare(b.seriesName, 'zh-CN'));

  if (standalone.length > 0) {
    groups.push({
      seriesId: '__standalone__',
      seriesName: '独立单册',
      items: standalone.sort((a, b) =>
        (a.data.code ?? a.data.title).localeCompare(b.data.code ?? b.data.title, 'zh-CN')
      ),
    });
  }

  return groups;
}

export function groupBooksByCategory(books: CollectionEntry<'books'>[]): {
  groupedBooks: CategoryGroup[];
  categoryCounts: Map<BookCategory, number>;
} {
  const groupedBooks = BOOK_CATEGORIES.map((category) => {
    const items = books.filter((b) => b.data.category === category);
    return {
      category,
      totalCount: items.length,
      seriesGroups: groupBySeries(items),
    };
  });

  const categoryCounts = new Map<BookCategory, number>(
    groupedBooks.map((g) => [g.category, g.totalCount])
  );

  return { groupedBooks, categoryCounts };
}
