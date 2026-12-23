// An audit of NOVA POS's Sora Sake catalog found 14 products whose image_url
// is a leftover AI-generator output (filenames carry their own prompt text,
// e.g. "magnific-generate-poster-for-me..."), not a real product photo --
// never send one of these to a customer as if it were the real bottle.
const AI_GENERATED_IMAGE_RE = /magnific|generate-poster|placeholder/i;

// Normalizes two different source shapes: each storefront's own D1 API
// (snake_case: image_url, taste_notes) and NOVA POS's /api/stock-products
// (camelCase: imageUrl, tasteNotes) -- see config/businesses.json .productsApi
// for which source each business currently points at.
function normalizeProduct(raw) {
  const imageUrl = raw.image_url ?? raw.imageUrl ?? null;
  return {
    id: raw.id ?? raw.product_code,
    title: raw.title,
    description: raw.description ?? null,
    price: raw.price ?? null,
    salePrice: raw.sale_price ?? null,
    stock: raw.stock ?? null,
    imageUrl: imageUrl && !AI_GENERATED_IMAGE_RE.test(imageUrl) ? imageUrl : null,
    weight: raw.weight ?? null,
    pcs: raw.pcs ?? null,
    type: raw.type ?? "simple",
    extra: {
      tasteNotes: raw.taste_notes ?? raw.tasteNotes,
      flavor: raw.flavor,
    },
  };
}

async function fetchProducts(business, query) {
  const { baseUrl, searchPath, authHeader, secretEnv } = business.productsApi;
  const secret = process.env[secretEnv];
  if (!secret) {
    throw new Error(`${secretEnv} not set`);
  }

  // site + source=pos are NOVA POS-specific; status=published matches the
  // storefronts' own public-facing filter (see Sora Sake's src/start.ts) so a
  // draft/unpublished product -- which can carry a placeholder $0 price --
  // never gets quoted to a customer. Harmless unknown params to endpoints
  // that don't recognize them, which only look at q=.
  const url = `${baseUrl}${searchPath}?site=${business.slug}&source=pos&status=published&q=${encodeURIComponent(query)}`;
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

// Words too generic/common to be worth a catalog lookup on their own --
// retrying on these would just waste a round trip without narrowing anything.
const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "of", "in", "on", "at", "to", "for", "is", "are", "do", "does", "did",
  "you", "have", "has", "any", "this", "that", "can", "could", "would", "will", "with", "about",
  "i", "we", "your", "my", "please", "hi", "hello", "what", "how", "much", "many", "want", "like",
  "need", "see", "show", "me", "it", "there",
]);

function extractKeywords(text) {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !STOPWORDS.has(w))
    )
  );
}

// A product search API that returned this many candidates once ate the
// whole output budget before the LLM got to its actual JSON reply (see the
// GENERATION_CONFIG comment in lib/llm.js) -- always cap what we hand back,
// not just in the keyword-fallback path.
const MAX_CANDIDATES = 15;

function scoreProduct(product, terms) {
  const haystack = `${product.title ?? ""} ${product.description ?? ""}`.toLowerCase();
  return terms.reduce((score, term) => score + (haystack.includes(term) ? 1 : 0), 0);
}

export async function searchProducts(business, query) {
  // The catalogs behind this are a plain title-substring match, not semantic
  // search -- a full sentence (or a vision-derived phrase like "sake
  // carton") rarely matches a product title verbatim even when the product
  // exists, and a sentence that DOES match a couple of products can still
  // miss a better single-word hit. So keyword searches run unconditionally
  // (in parallel with the full-query search, not just as a fallback when it
  // comes back empty) and every result is merged and ranked together.
  const keywords = extractKeywords(query).slice(0, 4);
  const [primary, ...keywordResults] = await Promise.all([
    fetchProducts(business, query),
    ...keywords.map((word) => fetchProducts(business, word)),
  ]);

  const merged = new Map(primary.map((product) => [product.id, product]));
  for (const matches of keywordResults) {
    for (const product of matches) {
      if (!merged.has(product.id)) merged.set(product.id, product);
    }
  }

  const rankingTerms = keywords.length > 0 ? keywords : [query.toLowerCase()];
  return Array.from(merged.values())
    .sort((a, b) => scoreProduct(b, rankingTerms) - scoreProduct(a, rankingTerms))
    .slice(0, MAX_CANDIDATES);
}
