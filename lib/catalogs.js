// Normalizes two different source shapes: each storefront's own D1 API
// (snake_case: image_url, taste_notes) and NOVA POS's /api/stock-products
// (camelCase: imageUrl, tasteNotes) -- see config/businesses.json .productsApi
// for which source each business currently points at.
function normalizeProduct(raw) {
  return {
    id: raw.id ?? raw.product_code,
    title: raw.title,
    description: raw.description ?? null,
    price: raw.price ?? null,
    salePrice: raw.sale_price ?? null,
    stock: raw.stock ?? null,
    imageUrl: raw.image_url ?? raw.imageUrl ?? null,
    weight: raw.weight ?? null,
    pcs: raw.pcs ?? null,
    type: raw.type ?? "simple",
    extra: {
      tasteNotes: raw.taste_notes ?? raw.tasteNotes,
      flavor: raw.flavor,
    },
  };
}

export async function searchProducts(business, query) {
  const { baseUrl, searchPath, authHeader, secretEnv } = business.productsApi;
  const secret = process.env[secretEnv];
  if (!secret) {
    throw new Error(`${secretEnv} not set`);
  }

  // site + source=pos are NOVA POS-specific; harmless unknown params to the
  // storefronts' own endpoints, which only look at q=.
  const url = `${baseUrl}${searchPath}?site=${business.slug}&source=pos&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: { [authHeader]: `Bearer ${secret}` },
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Product search failed for ${business.slug}: ${res.status} ${body.slice(0, 300)}`);
  }

  const data = await res.json();
  const items = Array.isArray(data) ? data : (data.products ?? data.results ?? []);
  return items.map(normalizeProduct);
}
