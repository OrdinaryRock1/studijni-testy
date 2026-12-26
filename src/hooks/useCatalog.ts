import { useContext } from 'react';
import { CatalogContext, type CatalogContextValue } from '../app/catalog-context';

export function useCatalog(): CatalogContextValue {
  const context = useContext(CatalogContext);
  if (!context) throw new Error('useCatalog musí být použit uvnitř CatalogProvider.');
  return context;
}
