// BOSBA Premium Foods, BOSBA Drink Snack, and Sora Sake all share one
// Drizzle/D1 product schema and expose a text-search endpoint with the same
// shape, so one generic, config-driven adapter covers all three instead of
// a bespoke file per business (see config/businesses.json .productsApi).

function normalizeProduct(raw) {
  return {
    id: raw.id ?? raw.product_code,
    title: raw.title,
    description: raw.description ?? null,
    price: raw.price ?? null,
    salePrice: raw.sale_price ?? null,
    stock: raw.stock ?? null,
    imageUrl: raw.image_url ?? null,
    weight: raw.weight ?? null,
    pcs: raw.pcs ?? null,
    type: raw.type ?? "simple",
    extra: {
      tasteNotes: raw.taste_notes,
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

  const url = `${baseUrl}${searchPath}?q=${encodeURIComponent(query)}`;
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
