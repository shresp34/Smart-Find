export type UserRole = 'STUDENT' | 'ADMIN';

export type ReportType = 'LOST' | 'FOUND';

export type ItemCategory =
  | 'ELECTRONICS'
  | 'ID_CARDS'
  | 'WALLETS'
  | 'KEYS'
  | 'BAGS'
  | 'BOOKS'
  | 'CLOTHING'
  | 'ACCESSORIES'
  | 'OTHER';

export const CATEGORY_LABELS: Record<ItemCategory, string> = {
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

export interface ApiSuccessResponse<T, M = undefined> {
  success: true;
  data: T;
  meta?: M;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface HealthData {
  status: 'ok' | 'degraded';
  service: string;
  timestamp: string;
  dependencies: {
    database: 'up' | 'down' | 'unconfigured';
    aiService: 'up' | 'down';
  };
}

