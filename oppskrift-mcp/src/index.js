// Oppskrift-MCP: leser og søker etter oppskrifter på norske oppskriftssider.
// Fjern-MCP-server (Streamable HTTP, JSON-svar) for Cloudflare Workers.

const SIDER = {
  "matprat.no":        { navn: "MatPrat",          sitemap: ["https://www.matprat.no/sitemap.xml"],        sti: /\/oppskrifter\/[^/]+\/[^/]+\/?$/ },
  "tine.no":           { navn: "TINE",             sitemap: ["https://www.tine.no/sitemap.xml"],           sti: /\/oppskrifter\/(?!tema|inspirasjon|tips)[^?#]+\/[^/]+\/?$/ },
  "godt.no":           { navn: "Godt.no",          sitemap: ["https://www.godt.no/sitemap.xml"],           sti: /\/oppskrift/ },
  "trinesmatblogg.no": { navn: "Trines Matblogg",  sitemap: ["https://trinesmatblogg.no/sitemap_index.xml", "https://trinesmatblogg.no/sitemap.xml"], sti: /trinesmatblogg\.no\/[^/]+\/?$/ },
  "aperitif.no":       { navn: "Aperitif",         sitemap: ["https://www.aperitif.no/sitemap.xml"],       sti: /\/oppskrifter\// },
  "nrk.no":            { navn: "NRK Mat",          sitemap: [],                                            sti: /\/mat\// },
  "coop.no":           { navn: "Coop",             sitemap: [],                                            sti: /\/oppskrift/ },
  "rema1000.no":       { navn: "REMA 1000",        sitemap: [],                                            sti: /\/oppskrift/ },
  "kiwi.no":           { navn: "KIWI",             sitemap: [],                                            sti: /\/oppskrift/ },
  "meny.no":           { navn: "MENY",             sitemap: [],                                            sti: /\/oppskrift/ },
  "oda.com":           { navn: "Oda",              sitemap: [],                                            sti: /\/recipes\// },
};
const SOKBARE = Object.entries(SIDER).filter(([, s]) => s.sitemap.length).map(([d]) => d);
const UA = "Mozilla/5.0 (compatible; Oppskrift-MCP/1.0; personlig familiebruk)";

const domeneFor = (u) => {
  let h;
  try { h = new URL(u).hostname.toLowerCase().replace(/^www\./, ""); } catch { return null; }
  return Object.keys(SIDER).find((d) => h === d || h.endsWith("." + d)) || null;
};

// ---------- les én oppskrift (schema.org/Recipe i JSON-LD) ----------
const tekst = (v) => (v == null ? "" : String(v).replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#039;/g, "'").replace(/\s+/g, " ").trim());
const varighet = (iso) => {
  const m = /P(?:\d+D)?T?(?:(\d+)H)?(?:(\d+)M)?/i.exec(String(iso || ""));
  if (!m || (!m[1] && !m[2])) return null;
  return (+m[1] || 0) * 60 + (+m[2] || 0);
};
function finnRecipe(node) {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) { for (const n of node) { const r = finnRecipe(n); if (r) return r; } return null; }
  const t = node["@type"];
  if (t === "Recipe" || (Array.isArray(t) && t.includes("Recipe"))) return node;
  if (node["@graph"]) return finnRecipe(node["@graph"]);
  if (node.mainEntity) return finnRecipe(node.mainEntity);
  return null;
}
function steg(ins) {
  const ut = [];
  (function g(x) {
    if (!x) return;
    if (typeof x === "string") { x.split(/\n+/).map(tekst).filter(Boolean).forEach((s) => ut.push(s)); return; }
    if (Array.isArray(x)) { x.forEach(g); return; }
    if (x.itemListElement) { if (x.name && x["@type"] === "HowToSection") ut.push("— " + tekst(x.name) + " —"); g(x.itemListElement); return; }
    if (x.text) ut.push(tekst(x.text)); else if (x.name) ut.push(tekst(x.name));
  })(ins);
  return ut.slice(0, 40);
}
async function lesOppskrift(url) {
  const d = domeneFor(url);
  if (!d) throw new Error("Siden er ikke på listen over støttede oppskriftssider: " + Object.keys(SIDER).join(", "));
  const r = await fetch(url, { headers: { "user-agent": UA, accept: "text/html" }, cf: { cacheTtl: 86400, cacheEverything: true } });
  if (!r.ok) throw new Error("Fikk ikke hentet siden (HTTP " + r.status + ")");
  const html = await r.text();
  let rec = null;
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while (!rec && (m = re.exec(html))) { try { rec = finnRecipe(JSON.parse(m[1].trim())); } catch {} }
  if (!rec) {
    const tittel = tekst((/<title>([\s\S]*?)<\/title>/i.exec(html) || [])[1]);
    return { url, kilde: SIDER[d].navn, funnet: false, tittel, melding: "Fant ingen maskinlesbar oppskrift på siden. Den kan være bygget med JavaScript; prøv et skjermbilde i stedet." };
  }
  const n = rec.nutrition || {};
  const bilde = Array.isArray(rec.image) ? rec.image[0] : rec.image;
  return {
    url, kilde: SIDER[d].navn, funnet: true,
    tittel: tekst(rec.name),
    beskrivelse: tekst(rec.description).slice(0, 400),
    minutter: varighet(rec.totalTime) ?? ((varighet(rec.prepTime) || 0) + (varighet(rec.cookTime) || 0) || null),
    porsjoner: tekst(Array.isArray(rec.recipeYield) ? rec.recipeYield[0] : rec.recipeYield) || null,
    kategori: tekst(Array.isArray(rec.recipeCategory) ? rec.recipeCategory.join(", ") : rec.recipeCategory) || null,
    ingredienser: (rec.recipeIngredient || rec.ingredients || []).map(tekst).filter(Boolean).slice(0, 60),
    steg: steg(rec.recipeInstructions),
    naering: { kcal: tekst(n.calories) || null, protein: tekst(n.proteinContent) || null, fett: tekst(n.fatContent) || null },
    bilde: typeof bilde === "string" ? bilde : bilde && bilde.url ? bilde.url : null,
  };
}

// ---------- søk via sitemap (oppskriftssidenes søk krever JavaScript) ----------
const locs = (xml) => { const ut = []; const re = /<loc>\s*([^<\s]+)\s*<\/loc>/g; let m; while ((m = re.exec(xml))) ut.push(m[1].replace(/&amp;/g, "&")); return ut; };
async function hentXml(u) {
  const r = await fetch(u, { headers: { "user-agent": UA }, cf: { cacheTtl: 86400, cacheEverything: true } });
  return r.ok ? r.text() : "";
}
async function oppskriftsUrler(d, ctx) {
  const cache = caches.default, nokkel = new Request("https://oppskrift-mcp.cache/" + d);
  const hit = await cache.match(nokkel);
  if (hit) return hit.json();
  const s = SIDER[d]; let alle = [];
  for (const sm of s.sitemap) {
    const xml = await hentXml(sm); if (!xml) continue;
    if (/<sitemapindex/i.test(xml)) {
      let barn = locs(xml);
      const rel = barn.filter((u) => /oppskrift|recipe|post-sitemap/i.test(u));
      barn = (rel.length ? rel : barn).slice(0, 12);
      for (const b of barn) alle.push(...locs(await hentXml(b)));
    } else alle.push(...locs(xml));
    if (alle.length) break;
  }
  const ut = [...new Set(alle.filter((u) => s.sti.test(u)))];
  ctx.waitUntil(cache.put(nokkel, new Response(JSON.stringify(ut), { headers: { "content-type": "application/json", "cache-control": "max-age=86400" } })));
  return ut;
}
const normal = (s) => String(s).toLowerCase().normalize("NFC");
const slugTittel = (u) => { try { const p = new URL(u).pathname.split("/").filter(Boolean).pop() || ""; const t = decodeURIComponent(p).replace(/,\d+$/, "").replace(/[-_]+/g, " ").replace(/\.\w+$/, "").trim(); return t.charAt(0).toUpperCase() + t.slice(1); } catch { return u; } };
async function sok(ord, sider, antall, ctx) {
  const q = normal(ord).split(/[\s,]+/).filter((w) => w.length >= 2);
  if (!q.length) throw new Error("Skriv minst ett søkeord, f.eks. «kylling» eller «laks ovn».");
  const valgt = (sider && sider.length ? sider.map((x) => domeneFor("https://" + String(x).replace(/^https?:\/\//, "")) || x) : SOKBARE).filter((d) => SOKBARE.includes(d));
  const treff = [], feil = [];
  for (const d of valgt) {
    try {
      const urler = await oppskriftsUrler(d, ctx);
      for (const u of urler) {
        const slug = normal(decodeURIComponent(new URL(u).pathname).replace(/[-_/]+/g, " "));
        const poeng = q.reduce((p, w) => p + (slug.includes(w) ? 1 : 0), 0);
        if (poeng === q.length) treff.push({ tittel: slugTittel(u), url: u, kilde: SIDER[d].navn, p: poeng });
      }
    } catch (e) { feil.push(d); }
  }
  treff.sort((a, b) => a.tittel.length - b.tittel.length);
  return { sok: ord, sider: valgt, antall: treff.length, treff: treff.slice(0, Math.min(Math.max(+antall || 10, 1), 30)).map(({ p, ...t }) => t), ...(feil.length ? { feilet: feil } : {}), tips: "Bruk les_oppskrift med en url for ingredienser og fremgangsmåte." };
}



// ---------- Meny-priser via Kassalapp (offisielt API, gratis hobbynøkkel) ----------
async function menyPris(sok, antall, env, ctx) {
  const q = String(sok || "").trim();
  if (!q) throw new Error("Skriv hva du vil sjekke, f.eks. «Tine lettrømme 300 g».");
  if (!env || !env.KASSALAPP_API_KEY) throw new Error("Kassalapp-nøkkelen mangler i koblingen.");
  const api = "https://kassal.app/api/v1/products?size=100&search=" + encodeURIComponent(q);
  const cache = caches.default, nokkel = new Request("https://oppskrift-mcp.cache/kassal?" + encodeURIComponent(q.toLowerCase()));
  let data = null; const hit = await cache.match(nokkel);
  if (hit) data = await hit.json();
  else {
    const r = await fetch(api, { headers: { authorization: "Bearer " + env.KASSALAPP_API_KEY, accept: "application/json", "user-agent": UA } });
    if (r.status === 429) throw new Error("For mange prisoppslag akkurat nå – prøv igjen om et minutt.");
    if (!r.ok) throw new Error("Kassalapp svarte ikke (HTTP " + r.status + ")");
    data = (await r.json()).data || [];
    ctx.waitUntil(cache.put(nokkel, new Response(JSON.stringify(data), { headers: { "content-type": "application/json", "cache-control": "max-age=21600" } })));
  }
  const ord = normal(q).split(/[\s,]+/).filter((w) => w.length >= 2);
  const grupper = new Map();
  for (const p of data) {
    if (!p || p.current_price == null) continue;
    const k = p.ean || normal(p.name);
    if (!grupper.has(k)) grupper.set(k, { navn: p.name, merke: p.brand || null, ean: p.ean || null, mengde: p.weight ? p.weight + " " + (p.weight_unit || "") : null, meny: null, meny_oppdatert: null, priser: {} });
    const g = grupper.get(k), st = p.store || {};
    if (st.name) g.priser[st.name] = +p.current_price;
    if (st.code === "MENY_NO") { g.meny = +p.current_price; g.meny_oppdatert = p.updated_at || null; g.navn = p.name; g.meny_vekt = p.weight ?? null; g.meny_enhet = p.weight_unit || null; g.meny_enhetspris = p.current_unit_price ?? null; }
  }
  const poeng = (g) => ord.reduce((s, w) => s + (normal(g.navn).includes(w) ? 1 : 0), 0);
  const grense = Date.now() - 30 * 864e5;
  for (const g of grupper.values()) g.meny_fersk = g.meny != null && Date.parse(g.meny_oppdatert || 0) > grense;
  const rang = (g) => (g.meny_fersk ? 2 : g.meny != null ? 1 : 0);
  const treff = [...grupper.values()].sort((a, b) => rang(b) - rang(a) || poeng(b) - poeng(a)).slice(0, Math.min(Math.max(+antall || 5, 1), 10));
  return { sok: q, kilde: "Kassalapp (kassal.app) – prisene oppdateres daglig og kan avvike i butikk", antall: treff.length, treff };
}

// ---------- MCP ----------
const VERKTOY = [
  { name: "sok_oppskrift", title: "Søk etter oppskrifter",
    description: "Søker etter oppskrifter på norske oppskriftssider (" + SOKBARE.join(", ") + ") ut fra ord i oppskriftens navn. Alle ordene må finnes i navnet. Returnerer tittel og lenke.",
    inputSchema: { type: "object", properties: {
      sok: { type: "string", description: "Søkeord, f.eks. «kylling wok» eller «laks»" },
      sider: { type: "array", items: { type: "string", enum: SOKBARE }, description: "Hvilke sider det skal søkes på. Utelat for alle." },
      antall: { type: "integer", minimum: 1, maximum: 30, description: "Maks antall treff (standard 10)" } }, required: ["sok"] },
    annotations: { readOnlyHint: true, openWorldHint: true } },
  { name: "les_oppskrift", title: "Les en oppskrift",
    description: "Leser en oppskrift fra en lenke på en støttet norsk oppskriftsside (" + Object.keys(SIDER).join(", ") + ") og gir tittel, tid, porsjoner, ingredienser, fremgangsmåte og næring hvis siden oppgir det.",
    inputSchema: { type: "object", properties: { url: { type: "string", description: "Full lenke til oppskriften" } }, required: ["url"] },
    annotations: { readOnlyHint: true, openWorldHint: true } },
  { name: "meny_pris", title: "Sjekk Meny-pris",
    description: "Slår opp hva en vare koster på Meny, og i andre kjeder, via Kassalapp sitt offisielle pris-API. Kun lesing. Gi gjerne merke og størrelse.",
    inputSchema: { type: "object", properties: {
      sok: { type: "string", description: "Varen, f.eks. «Tine lettrømme 300 g» eller «karbonadedeig»" },
      antall: { type: "integer", minimum: 1, maximum: 10, description: "Maks antall produkter (standard 5)" } }, required: ["sok"] },
    annotations: { readOnlyHint: true, openWorldHint: true } }
];
const svar = (id, result) => ({ jsonrpc: "2.0", id, result });
const feilSvar = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });

async function behandle(msg, ctx, env) {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return feilSvar(msg && msg.id != null ? msg.id : null, -32600, "Ugyldig forespørsel");
  const { id, method, params = {} } = msg;
  if (id === undefined) return null; // varsel, f.eks. notifications/initialized
  switch (method) {
    case "initialize":
      return svar(id, { protocolVersion: params.protocolVersion || "2025-06-18", capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "oppskrift-mcp", title: "Oppskrifter (norske sider)", version: "1.3.0" },
        instructions: "Søk med sok_oppskrift og les detaljer med les_oppskrift. Oppskriftene er for privat bruk i familien." });
    case "ping": return svar(id, {});
    case "tools/list": return svar(id, { tools: VERKTOY });
    case "tools/call": {
      const a = params.arguments || {};
      try {
        const data = params.name === "sok_oppskrift" ? await sok(a.sok, a.sider, a.antall, ctx)
          : params.name === "les_oppskrift" ? await lesOppskrift(String(a.url || ""))
          : params.name === "meny_pris" ? await menyPris(a.sok, a.antall, env, ctx)
          : null;
        if (!data) return feilSvar(id, -32602, "Ukjent verktøy: " + params.name);
        return svar(id, { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
      } catch (e) {
        return svar(id, { content: [{ type: "text", text: String(e && e.message || e) }], isError: true });
      }
    }
    default: return feilSvar(id, -32601, "Ukjent metode: " + method);
  }
}

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, mcp-session-id, mcp-protocol-version, authorization", "access-control-allow-methods": "POST, GET, OPTIONS" };
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === "/" && req.method === "GET")
      return new Response("Oppskrift-MCP kjører. Legg inn " + url.origin + "/mcp som egendefinert kobling i Claude.", { headers: { "content-type": "text/plain; charset=utf-8", ...CORS } });
    if (url.pathname !== "/mcp") return new Response("Ikke funnet", { status: 404, headers: CORS });
    if (req.method !== "POST") return new Response("Metoden er ikke støttet", { status: 405, headers: { allow: "POST", ...CORS } });
    let body;
    try { body = await req.json(); } catch { return Response.json(feilSvar(null, -32700, "Kunne ikke lese JSON"), { status: 400, headers: CORS }); }
    const flere = Array.isArray(body);
    const ut = (await Promise.all((flere ? body : [body]).map((m) => behandle(m, ctx, env)))).filter(Boolean);
    if (!ut.length) return new Response(null, { status: 202, headers: CORS });
    return Response.json(flere ? ut : ut[0], { headers: CORS });
  },
};
