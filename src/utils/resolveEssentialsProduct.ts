// utils/resolveEssentialsProduct.ts

import type { SspProduct } from '@/components/app/data/services/ssp-products';

/**
 * Given the full list of SSP products from the API and a product key
 * (from the URL query param), return the best-matching product.
 *
 * Only an exact match on lookupKey or slug is accepted; otherwise returns undefined.
 */
export function resolveEssentialsProduct(
  allProducts: SspProduct[],
  productKey: string,
): SspProduct | undefined {
  if (!allProducts.length) { return undefined; }

  // 1. Exact match
  const exactMatch = allProducts.find(
    (p) => (p.lookupKey || '') === productKey
      || (p.slug || '') === productKey,
  );
  if (exactMatch) { return exactMatch; }
  return undefined;
}
