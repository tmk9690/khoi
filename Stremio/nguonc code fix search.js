// NguonC Stremio Addon 1.0.20 - Kodi resolver port + HLS proxy
// Cloudflare Worker. No external npm dependencies.
const API_BASE = "https://phim.nguonc.com/api";
const IMG_CDN = "https://phim.nguonc.com";
const BASE_WEB = "https://phim.nguonc.com";
const ADDON_ID = "org.nguonc.stremio";
const ADDON_VERSION = "1.0.20";
const ADDON_NAME = "NguonC";
const LOGO = "https://phim.nguonc.com/favicon.ico";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";
const CATALOGS = [
  { id: "phim-le", name: "NguonC - Phim Lẻ", stremioType: "movie", path: "films/danh-sach/phim-le" },
  { id: "phim-bo", name: "NguonC - Phim Bộ", stremioType: "series", path: "films/danh-sach/phim-bo" }
];
const GENRES = [
  { name: "Hành Động", slug: "hanh-dong" }, { name: "Phiêu Lưu", slug: "phieu-luu" },
  { name: "Hoạt Hình", slug: "hoat-hinh" }, { name: "Hài Hước", slug: "hai-huoc" },
  { name: "Hình Sự", slug: "hinh-su" }, { name: "Tài Liệu", slug: "tai-lieu" },
  { name: "Chính Kịch", slug: "chinh-kich" }, { name: "Gia Đình", slug: "gia-dinh" },
  { name: "Giả Tưởng", slug: "gia-tuong" }, { name: "Lịch Sử", slug: "lich-su" },
  { name: "Kinh Dị", slug: "kinh-di" }, { name: "Nhạc", slug: "nhac" },
  { name: "Bí Ẩn", slug: "bi-an" }, { name: "Lãng Mạn", slug: "lang-man" },
  { name: "Khoa Học Viễn Tưởng", slug: "khoa-hoc-vien-tuong" }, { name: "Gây Cấn", slug: "gay-can" },
  { name: "Chiến Tranh", slug: "chien-tranh" }, { name: "Tâm Lý", slug: "tam-ly" },
  { name: "Tình Cảm", slug: "tinh-cam" }, { name: "Cổ Trang", slug: "co-trang" },
  { name: "Miền Tây", slug: "mien-tay" }, { name: "Thần Thoại", slug: "than-thoai" },
  { name: "Học Đường", slug: "hoc-duong" }, { name: "Kinh Điển", slug: "kinh-dien" },
  { name: "Thể Thao", slug: "the-thao" }, { name: "Võ Thuật", slug: "vo-thuat" }
];
const GENRE_SLUG_BY_NAME = Object.fromEntries(GENRES.map(g => [g.name, g.slug]));
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS" };
const noCache = { "Cache-Control": "no-store, no-cache, must-revalidate" };

function json(data, headers = {}) { return new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json; charset=utf-8", ...CORS, ...headers } }); }
function fail(status, message) { return new Response(message, { status, headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8", ...noCache } }); }
function absImg(path) { if (!path) return ""; return /^https?:\/\//i.test(path) ? path : `${IMG_CDN}/${String(path).replace(/^\/+/, "")}`; }
function ensureArray(data) { if (!data) return []; if (Array.isArray(data)) return data; if (typeof data === "string") return data.split(",").map(s => s.trim()).filter(Boolean); if (typeof data === "object") return Object.values(data); return []; }
function plain(value) { return String(value || "").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim(); }
async function fetchJSON(url, options = {}) {
  const res = await fetch(url, { ...options, headers: { "User-Agent": UA, "Accept": "application/json, text/plain, */*", ...options.headers } });
  if (!res.ok) throw new Error(`NguonC API HTTP ${res.status} (${new URL(url).hostname})`);
  return res.json();
}
function buildManifest() {
  return { id: ADDON_ID, version: ADDON_VERSION, name: ADDON_NAME, description: "Xem phim từ NguonC (phim.nguonc.com)", logo: LOGO,
    resources: ["catalog", "meta", "stream"], types: ["movie", "series"], idPrefixes: ["nguonc:"],
    catalogs: CATALOGS.map(c => ({ type: c.stremioType, id: `nguonc-${c.id}`, name: c.name, extra: [
      { name: "search", isRequired: false }, { name: "genre", isRequired: false, options: GENRES.map(g => g.name) }, { name: "skip", isRequired: false }
    ] })), behaviorHints: { configurable: false } };
}
function itemToPreview(item, type) {
  const categories = ensureArray(item.category);
  return { id: `nguonc:${item.slug}`, type, name: item.name, poster: absImg(item.poster_url || item.thumb_url), posterShape: "poster",
    background: absImg(item.thumb_url || item.poster_url), releaseInfo: item.year ? String(item.year) : undefined,
    description: plain(item.original_name || item.description), genres: categories.map(c => typeof c === "object" ? c.name : c) };
}
// Phân loại phim lẻ / phim bộ theo số tập (kết quả search trả về lẫn cả hai).
function matchesType(item, type) {
  const total = parseInt(item.total_episodes, 10);
  if (!total) return true; // thiếu thông tin thì giữ lại
  return type === "series" ? total > 1 : total === 1;
}
async function handleCatalog(catalogSlug, type, params) {
  const search = (params.get("search") || "").trim(), genreSlug = GENRE_SLUG_BY_NAME[params.get("genre")];
  const skip = Math.max(0, parseInt(params.get("skip") || "0", 10) || 0), perPage = 10, startPage = Math.floor(skip / perPage) + 1;
  const config = CATALOGS.find(c => c.id === catalogSlug) || CATALOGS[0];
  if (search && skip) return json({ metas: [] }); // search trả hết trong một lần
  const urls = (search ? [0, 1, 2] : [0, 1]).map(i => search
    ? `${API_BASE}/films/search?keyword=${encodeURIComponent(search)}&page=${1 + i}`
    : genreSlug ? `${API_BASE}/films/the-loai/${genreSlug}?page=${startPage + i}`
    : `${API_BASE}/${config.path}?page=${startPage + i}`);
  const responses = await Promise.all(urls.map(u => fetchJSON(u).catch(e => { console.log(`Catalog lỗi: ${e.message}`); return null; })));
  let all = responses.flatMap(d => d && Array.isArray(d.items) ? d.items : []);
  all = [...new Map(all.map(it => [it.slug, it])).values()]; // bỏ trùng
  if (search) all = all.filter(it => matchesType(it, type));
  else all = all.slice(skip % perPage);
  return json({ metas: all.map(it => itemToPreview(it, type)) });
}
async function handleMeta(slug) {
  try {
    const movie = (await fetchJSON(`${API_BASE}/film/${encodeURIComponent(slug)}`))?.movie;
    if (!movie?.name) return json({ meta: { id: `nguonc:${slug}`, type: "movie", name: slug, description: "Không tìm thấy thông tin chi tiết." } });
    const servers = ensureArray(movie.episodes);
    let isSeries = movie.type === "series" || servers.some(s => ensureArray(s.items).length > 1);
    const categories = ensureArray(movie.category), countries = ensureArray(movie.country), actors = ensureArray(movie.actor), directors = ensureArray(movie.director);
    const meta = { id: `nguonc:${slug}`, type: isSeries ? "series" : "movie", name: movie.name,
      poster: absImg(movie.poster_url || movie.thumb_url), background: absImg(movie.thumb_url || movie.poster_url), description: plain(movie.description),
      releaseInfo: movie.year ? String(movie.year) : undefined, genres: categories.map(x => typeof x === "object" ? x.name : x),
      country: countries.map(x => typeof x === "object" ? x.name : x).join(", "), runtime: movie.time,
      cast: actors.map(x => typeof x === "object" ? x.name : x), director: directors.map(x => typeof x === "object" ? x.name : x).filter(x => x && x !== "Đang cập nhật") };
    if (isSeries) { const first = servers.map(s => ensureArray(s.items)).find(a => a.length) || []; meta.videos = first.map((ep, i) => ({ id: `nguonc:${slug}:${i + 1}`, title: ep.name || `Tập ${i + 1}`, season: 1, episode: i + 1 })); }
    return json({ meta });
  } catch (e) { return json({ meta: { id: `nguonc:${slug}`, type: "movie", name: slug, description: `Lỗi tải chi tiết: ${e.message}` } }); }
}

// --- WebCrypto helpers matching resources/lib/nguonc.py ---
function fromHex(hex) { if (!/^(?:[0-9a-f]{2})+$/i.test(hex || "")) throw new Error("Hex IV không hợp lệ"); return Uint8Array.from(hex.match(/.{2}/g), b => parseInt(b, 16)); }
function fromB64(s) { const bin = atob(s); return Uint8Array.from(bin, c => c.charCodeAt(0)); }
function toB64Url(s) { const bytes = new TextEncoder().encode(s); let bin = ""; for (const b of bytes) bin += String.fromCharCode(b); return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, ""); }
function fromB64Url(s) { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; const bin = atob(s); return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))); }
async function sha256(data) { return new Uint8Array(await crypto.subtle.digest("SHA-256", data)); }
async function aesGcmDecrypt(keyBytes, iv, ciphertext, aad = null) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["decrypt"]);
  const algorithm = { name: "AES-GCM", iv };
  if (aad) algorithm.additionalData = aad;
  return new Uint8Array(await crypto.subtle.decrypt(algorithm, key, ciphertext));
}
async function derivePlaylistKey(videoHash) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("stream-derive-v1"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(videoHash)));
}
function parseJsonScript(html) {
  const m = html.match(/<script\b(?=[^>]*\bid=["']stream-bootstrap["'])[^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return null;
  try { return JSON.parse(m[1].trim()); } catch { return null; }
}
function getOrigin(url) { const u = new URL(url); return `${u.protocol}//${u.host}`; }
async function upstreamText(url, headers = {}, method = "GET", body = undefined) {
  const res = await fetch(url, { method, headers: { "User-Agent": UA, "Accept": "*/*", ...headers }, body, redirect: "follow" });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} khi truy cập ${new URL(url).hostname}: ${plain(text).slice(0, 160)}`);
  return text;
}
function resolveLegacyObf(html, origin) {
  const m = html.match(/data-obf=["']([^"']+)["']/i); if (!m) return null;
  try { const data = JSON.parse(new TextDecoder().decode(fromB64(m[1]))); return `${origin}/${data.sUb}.m3u8`; } catch { return null; }
}
async function resolveNguonCStream(rawUrl) {
  if (!rawUrl) throw new Error("Không có link tập phim");
  const parsed = new URL(rawUrl);
  if (!/^https?:$/.test(parsed.protocol)) throw new Error("Giao thức stream không hợp lệ");
  if (/\.m3u8(?:$|\?)/i.test(rawUrl) && !/embed\.php/i.test(parsed.pathname)) return { playlist: rawUrl, embed: `${BASE_WEB}/`, origin: getOrigin(rawUrl) };
  const origin = getOrigin(rawUrl);
  const html = await upstreamText(rawUrl, { "Referer": `${BASE_WEB}/`, "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7", "Upgrade-Insecure-Requests": "1", "Sec-Fetch-Dest": "iframe", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Site": "cross-site" });
  if (html.trimStart().startsWith("#EXTM3U")) return { playlist: null, inline: html, embed: rawUrl, origin };
  const boot = parseJsonScript(html);
  if (!boot) {
    const legacy = resolveLegacyObf(html, origin);
    if (legacy) return { playlist: legacy, embed: rawUrl, origin };
    throw new Error("Không tìm thấy stream-bootstrap hoặc data-obf trong trang embed");
  }
  if (!boot.api) throw new Error("stream-bootstrap không có API endpoint");
  const postBody = JSON.stringify({ action: "bootstrap", referrer: `${BASE_WEB}/`, frame_origins: [BASE_WEB], request_grant: true,
    playlist_format: "aesgcm-v2", pretty_url: true, path_chunks: true, bootstrap_format: "aesgcm-v1" });
  const responseText = await upstreamText(boot.api, { "Content-Type": "application/json", "Origin": origin, "Referer": rawUrl }, "POST", postBody);
  let envelope; try { envelope = JSON.parse(responseText); } catch { throw new Error("Bootstrap trả về dữ liệu không phải JSON"); }
  let opened = envelope;
  if (envelope.format === "aesgcm-v1") {
    try {
      const aad = new TextEncoder().encode(`stream-bootstrap-v1\n${boot.api}`);
      const key = await sha256(aad);
      const clear = await aesGcmDecrypt(key, fromHex(envelope.iv), fromB64(envelope.data), aad);
      opened = JSON.parse(new TextDecoder().decode(clear));
    } catch (e) { throw new Error(`Giải mã bootstrap AES-GCM thất bại: ${e.message}`); }
  }
  if (opened.turnstileEnabled && !opened.preissued) throw new Error("NguonC yêu cầu Turnstile/Captcha; Worker không thể tự vượt CAPTCHA");
  const playlist = opened.preissued?.playlist;
  if (!playlist) throw new Error("Bootstrap không trả về preissued.playlist");
  return { playlist, embed: rawUrl, origin, videoHash: opened.video || "" };
}
async function fetchAndDecryptPlaylist(info) {
  if (info.inline) return info.inline;
  const text = await upstreamText(info.playlist, { "Referer": info.embed, "Origin": info.origin });
  if (!text.includes("#ENC-AESGCM")) return text;
  if (!info.videoHash) throw new Error("Playlist mã hóa nhưng bootstrap không có video hash");
  let ivHex = null, payload = null;
  for (const line of text.trim().split(/\r?\n/)) {
    if (line.includes("#ENC-AESGCM")) ivHex = line.match(/iv=([0-9a-f]+)/i)?.[1] || null;
    else if (line.trim() && !line.trim().startsWith("#")) payload = line.trim();
  }
  if (!ivHex || !payload) throw new Error("Playlist AES-GCM thiếu IV hoặc payload");
  try { const key = await derivePlaylistKey(info.videoHash); const clear = await aesGcmDecrypt(key, fromHex(ivHex), fromB64(payload)); return new TextDecoder().decode(clear); }
  catch (e) { throw new Error(`Giải mã playlist AES-GCM thất bại: ${e.message}`); }
}
function playlistUrlFor(info) { return info.playlist || info.embed; }
function proxyUrl(requestUrl, target, referer, origin) {
  const u = new URL("/proxy", requestUrl); u.searchParams.set("u", target); if (referer) u.searchParams.set("r", referer); if (origin) u.searchParams.set("o", origin); return u.toString();
}
function absolutizeAndProxyPlaylist(text, baseUrl, requestUrl, referer, origin) {
  if (!text.includes("#EXTM3U")) throw new Error("NguonC trả về playlist không hợp lệ");
  return text.split(/\r?\n/).map(line => {
    const trimmed = line.trim(); if (!trimmed) return line;
    if (trimmed.startsWith("#")) {
      return line.replace(/URI=(['"])(.*?)\1/gi, (_m, q, uri) => `URI=${q}${proxyUrl(requestUrl, new URL(uri, baseUrl).toString(), referer, origin)}${q}`);
    }
    const absolute = new URL(trimmed, baseUrl).toString();
    return proxyUrl(requestUrl, absolute, referer, origin);
  }).join("\n") + "\n";
}
function pngStrip(bytes) {
  const sig = [137,80,78,71,13,10,26,10];
  if (bytes.length < 16 || !sig.every((v,i) => bytes[i] === v)) return bytes;
  // Kodi implementation first checks IEND then validates MPEG-TS sync bytes.
  for (let i = 8; i < Math.min(bytes.length - 8, 2 * 1024 * 1024); i++) {
    if (bytes[i] === 73 && bytes[i+1] === 69 && bytes[i+2] === 78 && bytes[i+3] === 68 && bytes[i+8] === 0x47) return bytes.slice(i + 8);
  }
  const end = Math.min(bytes.length - 376, 1024 * 1024);
  for (let i = 8; i < end; i++) if (bytes[i] === 0x47 && bytes[i+188] === 0x47 && bytes[i+376] === 0x47) return bytes.slice(i);
  return bytes;
}
async function handleStream(slug, episode, workerOrigin) {
  const movie = (await fetchJSON(`${API_BASE}/film/${encodeURIComponent(slug)}`))?.movie;
  const servers = ensureArray(movie?.episodes); if (!servers.length) return json({ streams: [] });
  const epIndex = Math.max(0, (parseInt(episode || "1", 10) || 1) - 1);
  const streams = [];
  for (const server of servers) {
    const items = ensureArray(server.items), entry = items[epIndex] || items[0]; if (!entry) continue;
    const raw = entry.embed || entry.link || entry.file; if (!raw) continue;
    try {
      const info = await resolveNguonCStream(raw);
      // Keep the bootstrap result compact in the stream URL; fetch/decrypt the playlist on demand.
      const playUrl = new URL("/playlist", workerOrigin);
      if (info.playlist) playUrl.searchParams.set("u", info.playlist);
      if (info.inline) playUrl.searchParams.set("t", toB64Url(info.inline));
      playUrl.searchParams.set("r", info.embed || "");
      playUrl.searchParams.set("o", info.origin || "");
      if (info.videoHash) playUrl.searchParams.set("v", info.videoHash);
      streams.push({ name: "NguonC", title: `${server.server_name || "Server"} - ${entry.name || `Tập ${epIndex + 1}`}`,
        url: playUrl.toString(), behaviorHints: { notWebReady: false, bingeGroup: `nguonc-${slug}` } });
    } catch (e) {
      // A failed server is omitted; diagnostics remain visible through /health?debug=...
      streams.push({ name: "NguonC", title: `${server.server_name || "Server"} - Lỗi resolve: ${e.message.slice(0, 100)}`, url: "", behaviorHints: { notWebReady: true } });
    }
  }
  return json({ streams: streams.filter(s => s.url) });
}
async function proxyUpstream(request, target, referer, origin) {
  let parsed; try { parsed = new URL(target); } catch { return fail(400, "Invalid upstream URL"); }
  if (!/^https?:$/.test(parsed.protocol)) return fail(400, "Only HTTP(S) upstreams are allowed");
  const headers = { "User-Agent": UA, "Accept": "*/*" };
  if (referer) headers.Referer = referer;
  if (origin) headers.Origin = origin;
  const range = request.headers.get("Range"); if (range) headers.Range = range;
  let upstream;
  try { upstream = await fetch(target, { method: request.method === "HEAD" ? "HEAD" : "GET", headers, redirect: "follow" }); }
  catch (e) { return fail(502, `Upstream fetch error: ${e.message}`); }
  if (!upstream.ok) return new Response(`NguonC upstream HTTP ${upstream.status}`, { status: upstream.status, headers: { ...CORS, ...noCache } });
  const ctype = upstream.headers.get("Content-Type") || "";
  const looksPlaylist = /mpegurl|\.m3u8/i.test(ctype) || /\.m3u8(?:$|\?)/i.test(parsed.pathname);
  if (looksPlaylist && request.method !== "HEAD") {
    const text = await upstream.text();
    const rewritten = absolutizeAndProxyPlaylist(text, upstream.url || target, new URL(request.url).origin, referer, origin);
    return new Response(rewritten, { status: 200, headers: { ...CORS, ...noCache, "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8" } });
  }
  if (request.method === "HEAD") return new Response(null, { status: upstream.status, headers: { ...CORS, ...noCache, "Content-Type": ctype || "application/octet-stream" } });
  const bytes = new Uint8Array(await upstream.arrayBuffer());
  const cleaned = pngStrip(bytes);
  const outType = cleaned !== bytes ? "video/mp2t" : (ctype || (parsed.pathname.endsWith(".ts") ? "video/mp2t" : "application/octet-stream"));
  const responseHeaders = { ...CORS, ...noCache, "Content-Type": outType, "Accept-Ranges": "bytes" };
  if (upstream.headers.has("Content-Length") && cleaned === bytes) responseHeaders["Content-Length"] = upstream.headers.get("Content-Length");
  return new Response(cleaned, { status: upstream.status === 206 ? 206 : 200, headers: responseHeaders });
}
async function router(request) {
  const url = new URL(request.url), path = decodeURIComponent(url.pathname);
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (path === "/") return new Response(`<h1>${ADDON_NAME} Stremio Addon ${ADDON_VERSION}</h1><p>Install: ${url.origin}/manifest.json</p>`, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  if (path === "/manifest.json") return json(buildManifest(), noCache);
  if (path === "/proxy") { const target = url.searchParams.get("u"); if (!target) return fail(400, "Missing u"); return proxyUpstream(request, target, url.searchParams.get("r") || "", url.searchParams.get("o") || ""); }
  if (path === "/playlist") {
    try {
      const info = { playlist: url.searchParams.get("u") || null, inline: url.searchParams.get("t") ? fromB64Url(url.searchParams.get("t")) : null,
        embed: url.searchParams.get("r") || `${BASE_WEB}/`, origin: url.searchParams.get("o") || BASE_WEB, videoHash: url.searchParams.get("v") || "" };
      if (!info.playlist && !info.inline) return fail(400, "Missing playlist source");
      const playlistText = await fetchAndDecryptPlaylist(info);
      const base = info.playlist || info.embed;
      const rewritten = absolutizeAndProxyPlaylist(playlistText, base, url.toString(), info.embed, info.origin);
      return new Response(rewritten, { headers: { ...CORS, ...noCache, "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8" } });
    } catch (e) { return fail(502, `Playlist resolve error: ${e.message}`); }
  }
  // Stremio gửi search/genre/skip trong đường dẫn: /catalog/{type}/{id}/search=abc.json
  // Dùng pathname chưa decode để ký tự %26, %2F trong từ khóa không làm vỡ route.
  let m = url.pathname.match(/^\/catalog\/(movie|series)\/([^/]+?)(?:\/([^/]+))?\.json$/);
  if (m) {
    const type = m[1], id = decodeURIComponent(m[2]), prefix = "nguonc-";
    const params = new URLSearchParams(m[3] || url.search);
    if (id.startsWith(prefix)) return handleCatalog(id.slice(prefix.length), type, params);
  }
  m = path.match(/^\/meta\/(movie|series)\/nguonc:([^/]+)\.json$/);
  if (m) return handleMeta(m[2]);
  m = path.match(/^\/stream\/(movie|series)\/nguonc:([^/:]+)(?::(\d+))?\.json$/);
  if (m) { try { return await handleStream(m[2], m[3] || "1", url.origin); } catch (e) { return json({ streams: [], error: e.message }); } }
  return fail(404, "Not Found");
}
export default { async fetch(request) { try { return await router(request); } catch (e) { return new Response(JSON.stringify({ error: e.message || String(e) }), { status: 500, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } }); } } };
