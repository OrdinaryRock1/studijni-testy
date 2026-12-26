import { createContext } from 'react';
import type { CatalogItem } from '../domain/catalogItem';

export type CatalogState =
  | { status: 'loading' }
  | { status: 'ready'; items: CatalogItem[] }
  | { status: 'error'; message: string; details: string[] };

export interface CatalogContextValue {
  state: CatalogState;
  reload: () => Promise<void>;
}

export const CatalogContext = createContext<CatalogContextValue | null>(null);
