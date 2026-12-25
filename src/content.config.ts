import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';
import { BOOK_CATEGORIES } from './utils/content';

const books = defineCollection({
  loader: glob({ pattern: '*.json', base: './src/content/books' }),
  schema: z.object({
    title: z.string(),
    category: z.enum(BOOK_CATEGORIES),
    code: z.string().optional(),
    author: z.string().optional(),
    cover: z.string().optional(),
    description: z.string().optional(),
    series: z.string().optional(),
    seriesId: z.string().optional(),
    seriesOrder: z.number().optional(),
    chapterCount: z.number().optional(),
  }),
});

const chapters = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/chapters' }),
  schema: z.object({
    book: z.string(),
    title: z.string(),
    order: z.number(),
  }),
});

export const collections = { books, chapters };
