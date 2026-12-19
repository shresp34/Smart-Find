import type { ItemCategory, ItemImage, ItemReport, UserRole } from '@prisma/client';

export type ReportWithAuthorAndImages = ItemReport & {
  author: { id: string; name: string };
  images: ItemImage[];
};

export const CATEGORY_DISPLAY_NAMES: Record<ItemCategory, string> = {
  ELECTRONICS: 'Electronics',
  ID_CARDS: 'ID Cards',
  WALLETS: 'Wallets',
  KEYS: 'Keys',
  BAGS: 'Bags',
  BOOKS: 'Books',
  CLOTHING: 'Clothing',
  ACCESSORIES: 'Accessories',
  OTHER: 'Other',
};

export function serializeReport(
  report: ReportWithAuthorAndImages,
  viewer?: { id: string; role: UserRole }
) {
  const canSeePrivateDetails =
    Boolean(viewer) && (viewer!.role === 'ADMIN' || viewer!.id === report.authorId);

  return {
    id: report.id,
    type: report.type,
    title: report.title,
    description: report.description,
    privateDetails: canSeePrivateDetails ? report.privateDetails : null,
    category: report.category,
    location: report.location,
    occurredAt: report.occurredAt,
    status: report.status,
    authorId: report.authorId,
    authorName: report.author.name,
    images: report.images,
    createdAt: report.createdAt,
    updatedAt: report.updatedAt,
  };
}
