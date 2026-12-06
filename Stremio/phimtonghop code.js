// ============================================================================
// PHIM TỔNG HỢP - Stremio / Nuvio Addon (Cloudflare Worker) v1.0.3
// Màn hình chính: KKPhim. Tìm kiếm + link xem: KKPhim, VSMOV, NguonC.
// ============================================================================

const ADDON_ID = "org.khoi.phimtonghop";
const ADDON_VERSION = "1.0.3";
const ADDON_NAME = "Phim Tổng Hợp";

const KK_API = "https://phimapi.com";
const KK_IMG = "https://phimimg.com";
const NC_API = "https://phim.nguonc.com/api";
const NC_WEB = "https://phim.nguonc.com";
const VS_API = "https://vsmov.com/api";
const FALLBACK_IMG = "https://raw.githubusercontent.com/kenvnm/kvn/main/kkphim.png";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

const SOURCES = { kk: "KKPhim", vs: "VSMOV", nc: "NguonC" };
const SOURCE_ORDER = ["kk", "vs", "nc"];

const CATALOGS = [
  { key: "vn", name: "Việt Nam", type: "movie", path: "quoc-gia/viet-nam" },
  { key: "hq", name: "Hàn Quốc", type: "movie", path: "quoc-gia/han-quoc" },
  { key: "hs", name: "Hình Sự", type: "movie", path: "the-loai/hinh-su" },
  { key: "le", name: "Phim Lẻ", type: "movie", path: "danh-sach/phim-le", genre: true },
  { key: "bo", name: "Phim Bộ", type: "series", path: "danh-sach/phim-bo", genre: true },
];

const GENRES = {
  "Bí Ẩn": "bi-an", "Chiến Tranh": "chien-tranh", "Chính Kịch": "chinh-kich", "Cổ Trang": "co-trang",
  "Gia Đình": "gia-dinh", "Hài Hước": "hai-huoc", "Hành Động": "hanh-dong", "Hình Sự": "hinh-su",
  "Học Đường": "hoc-duong", "Khoa Học": "khoa-hoc", "Kinh Dị": "kinh-di", "Kinh Điển": "kinh-dien",
  "Lịch Sử": "lich-su", "Miền Tây": "mien-tay", "Phiêu Lưu": "phieu-luu", "Thần Thoại": "than-thoai",
  "Thể Thao": "the-thao", "Trẻ Em": "tre-em", "Tài Liệu": "tai-lieu", "Tâm Lý": "tam-ly",
  "Tình Cảm": "tinh-cam", "Viễn Tưởng": "vien-tuong", "Võ Thuật": "vo-thuat", "Âm Nhạc": "am-nhac",
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Expose-Headers": "*",
};
const M3U8_TYPE = "application/vnd.apple.mpegurl";

// ----------------------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------------------
function json(data, status = 200, cache = "max-age=300") {
  return new Response(JSON.stringify(data), {
    status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": cache },
  });
}
function text(body, status = 200, type = "text/plain; charset=utf-8") {
  return new Response(body, { status, headers: { ...CORS, "Content-Type": type, "Cache-Control": "no-store" } });
}
function m3u8Response(body) { return text(body, 200, M3U8_TYPE); }
const list = (v) => !v ? [] : Array.isArray(v) ? v : typeof v === "string" ? v.split(",").map((s) => s.trim()).filter(Boolean) : Object.values(v);
const plain = (v) => String(v || "").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim();
const image = (u, base) => typeof u !== "string" || !u ? "" : /^https?:\/\//i.test(u) ? u : base ? `${base}/${u.replace(/^\/+/, "")}` : "";

async function request(url, options = {}) {
  return fetch(url, { signal: AbortSignal.timeout(10000), ...options, headers: { "User-Agent": UA, Accept: "*/*", ...options.headers } });
}
async function getJSON(url) {
  const res = await request(url, { headers: { Accept: "application/json, text/plain, */*", "Accept-Language": "vi-VN,vi;q=0.9" } });
  if (!res.ok) throw new Error(`HTTP ${res.status} (${new URL(url).hostname})`);
  return res.json();
}

// ----------------------------------------------------------------------------
// Chuẩn hóa dữ liệu 3 nguồn về cùng một dạng
// ----------------------------------------------------------------------------
function normTitle(s) {
  return String(s || "").toLowerCase().replace(/đ/g, "d").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
const SEASON_RE = /\(?\s*(?:\bphan\b|\bseason\b|\bmua\b)\s*(\d{1,2})\s*\)?/;
function splitSeason(title) {
  const n = normTitle(title);
  const m = n.match(SEASON_RE);
  return { base: n.replace(SEASON_RE, " ").replace(/\s+/g, " ").trim(), season: m ? Number(m[1]) : null };
}

// NguonC trả category dạng nhóm: { "1": { group:{name}, list:[{name}] } }
function ncCategory(category) {
  const out = { genres: [], countries: [], year: null, kind: null };
  for (const c of list(category)) {
    if (!c?.group) { if (c?.name || typeof c === "string") out.genres.push(c.name || c); continue; }
    const group = normTitle(c.group.name), names = list(c.list).map((x) => x.name || x);
    if (group === "nam") out.year = Number(names[0]) || null;
    else if (group === "the loai") out.genres.push(...names);
    else if (group === "quoc gia") out.countries.push(...names);
    else if (group === "dinh dang") {
      const f = names.map(normTitle);
      if (f.includes("phim bo")) out.kind = "series";
      else if (f.includes("phim le")) out.kind = "movie";
    }
  }
  return out;
}

function toInfo(src, it) {
  const nc = src === "nc" ? ncCategory(it.category) : null;
  const origin = it.origin_name || it.original_name || "";
  const a = splitSeason(origin), b = splitSeason(it.name);
  const tmdbType = it.tmdb?.type || null;
  let kind = nc?.kind || null;
  if (!kind) {
    if (it.type === "series" || it.type === "tvshows" || tmdbType === "tv") kind = "series";
    else if (it.type === "single" || tmdbType === "movie") kind = "movie";
    else if (Number(it.total_episodes) > 1) kind = "series";
    else if (Number(it.total_episodes) === 1) kind = "movie";
  }
  return {
    src, slug: it.slug, name: it.name || origin || it.slug, origin, kind,
    baseOrigin: a.base, baseName: b.base,
    season: a.season || b.season || Number(it.tmdb?.season) || 1,
    year: Number(it.year) || nc?.year || null,
    tmdb: it.tmdb?.id ? `${tmdbType}:${it.tmdb.id}` : null,
    imdb: it.imdb?.id || null,
    poster: image(it.poster_url, src === "kk" ? KK_IMG : src === "nc" ? NC_WEB : "") || image(it.thumb_url, src === "kk" ? KK_IMG : src === "nc" ? NC_WEB : ""),
    background: image(it.thumb_url, src === "kk" ? KK_IMG : src === "nc" ? NC_WEB : ""),
  };
}

// Chỉ ghép khi đủ chắc chắn
function sameMovie(a, b) {
  if (a.kind && b.kind && a.kind !== b.kind) return false;
  if (a.season !== b.season) return false;
  if (a.tmdb && b.tmdb) return a.tmdb === b.tmdb;
  if (a.imdb && b.imdb) return a.imdb === b.imdb;
  if (!a.year || !b.year || a.year !== b.year) return false;
  if (a.baseOrigin && b.baseOrigin) return a.baseOrigin === b.baseOrigin;
  return !!a.baseName && a.baseName === b.baseName;
}

// ----------------------------------------------------------------------------
// Truy cập từng nguồn
// ----------------------------------------------------------------------------
async function searchSource(src, keyword) {
  const q = encodeURIComponent(keyword);
  const url = src === "kk" ? `${KK_API}/v1/api/tim-kiem?keyword=${q}&limit=20`
    : src === "vs" ? `${VS_API}/tim-kiem?keyword=${q}&limit=24`
    : `${NC_API}/films/search?keyword=${q}`;
  const d = await getJSON(url);
  return list(d?.data?.items || d?.items).filter((x) => x?.slug).map((x) => toInfo(src, x));
}

async function getDetail(src, slug) {
  const s = encodeURIComponent(slug);
  const url = src === "kk" ? `${KK_API}/phim/${s}` : src === "vs" ? `${VS_API}/phim/${s}` : `${NC_API}/film/${s}`;
  const d = await getJSON(url);
  const movie = d?.movie;
  if (!movie?.name) throw new Error("Không tìm thấy phim");
  const raw = src === "nc" ? list(movie.episodes) : list(d.episodes);
  const servers = raw.map((sv) => ({
    name: String(sv.server_name || "Server").replace(/\s+/g, " ").trim(),
    items: list(src === "nc" ? sv.items : sv.server_data),
  })).filter((sv) => sv.items.length);
  const info = toInfo(src, { ...movie, slug });
  if (!info.kind) info.kind = servers.some((sv) => sv.items.length > 1) ? "series" : "movie";
  return { info, movie, servers };
}

function epNumber(ep, idx) {
  const m = String(ep?.name ?? "").match(/\d+/);
  return m && Number(m[0]) > 0 ? Number(m[0]) : idx + 1;
}

// ----------------------------------------------------------------------------
// Manifest
// ----------------------------------------------------------------------------
function parseConfig(segment) {
  const m = String(segment || "").match(/^cfg-([a-z.]*)-([a-z.]*)$/);
  const cats = m ? m[1].split(".") : [], srcs = m ? m[2].split(".") : [];
  const catalogs = CATALOGS.filter((c) => cats.includes(c.key));
  const sources = SOURCE_ORDER.filter((s) => srcs.includes(s));
  return { catalogs: catalogs.length ? catalogs : CATALOGS, sources: sources.length ? sources : SOURCE_ORDER };
}

function manifest(config) {
  const home = config.catalogs.map((c) => ({
    type: c.type, id: `th-${c.key}`, name: c.name,
    extra: [{ name: "skip" }, ...(c.genre ? [{ name: "genre", options: Object.keys(GENRES) }] : [])],
  }));
  // search bắt buộc => không hiện trên màn hình chính
  const search = [["movie", "Phim Lẻ"], ["series", "Phim Bộ"]].map(([type, name]) => ({
    type, id: `th-search-${type}`, name, extra: [{ name: "search", isRequired: true }],
  }));
  return {
    id: ADDON_ID, version: ADDON_VERSION, name: ADDON_NAME,
    description: "Tổng hợp KKPhim, VSMOV, NguonC",
    resources: ["catalog", "meta", "stream"], types: ["movie", "series"], idPrefixes: ["th:"],
    catalogs: [...home, ...search],
    behaviorHints: { configurable: true, configurationRequired: false },
  };
}

// ----------------------------------------------------------------------------
// Catalog + Search
// ----------------------------------------------------------------------------
function preview(info, fallbackType) {
  return {
    id: `th:${info.src}:${info.slug}`, type: info.kind || fallbackType, name: info.name,
    poster: info.poster || FALLBACK_IMG, background: info.background || undefined, posterShape: "poster",
    releaseInfo: info.year ? String(info.year) : undefined, description: info.origin,
  };
}

async function homeCatalog(cat, params) {
  const skip = Math.max(0, parseInt(params.get("skip") || "0", 10) || 0);
  const start = Math.floor(skip / 20) + 1;
  const genre = GENRES[params.get("genre")];
  const pages = await Promise.allSettled([start, start + 1].map((page) =>
    getJSON(`${KK_API}/v1/api/${cat.path}?page=${page}&limit=20${genre ? `&category=${genre}` : ""}`)));
  if (pages[0].status === "rejected") throw pages[0].reason;
  const items = pages.flatMap((p) => p.status === "fulfilled" ? list(p.value?.data?.items) : []);
  return items.slice(skip % 20, (skip % 20) + 40).map((x) => preview(toInfo("kk", x), cat.type));
}

async function searchCatalog(type, keyword, sources) {
  const results = await Promise.allSettled(sources.map((s) => searchSource(s, keyword)));
  const all = results.flatMap((r) => r.status === "fulfilled" ? r.value : []);
  // Kết quả tìm kiếm NguonC thường thiếu năm/loại: lấy thêm chi tiết (giới hạn để không quá tải)
  const missing = all.filter((x) => x.src === "nc" && (!x.year || !x.kind)).slice(0, 10);
  await Promise.allSettled(missing.map(async (x) => Object.assign(x, (await getDetail("nc", x.slug)).info)));
  const merged = [];
  for (const x of all) {
    if (x.kind && x.kind !== type) continue;
    if (!merged.some((y) => y.src !== x.src && sameMovie(x, y))) merged.push(x);
  }
  return merged.map((x) => preview(x, type));
}

// ----------------------------------------------------------------------------
// Meta
// ----------------------------------------------------------------------------
async function handleMeta(src, slug) {
  const { info, movie, servers } = await getDetail(src, slug);
  const nc = src === "nc" ? ncCategory(movie.category) : null;
  const names = (v) => list(v).map((x) => x?.name || x).filter((x) => typeof x === "string" && x !== "Đang cập nhật");
  const meta = {
    id: `th:${src}:${slug}`, type: info.kind, name: info.name,
    poster: info.poster || FALLBACK_IMG, background: info.background || info.poster || FALLBACK_IMG,
    description: plain(movie.content || movie.description),
    releaseInfo: info.year ? String(info.year) : undefined,
    genres: nc ? nc.genres : names(movie.category),
    country: (nc ? nc.countries : names(movie.country)).join(", "),
    runtime: movie.time ? String(movie.time) : undefined,
    cast: names(movie.actor || movie.casts), director: names(movie.director),
  };
  if (info.kind === "series") {
    const videos = new Map();
    for (const sv of servers) sv.items.forEach((ep, i) => {
      const n = epNumber(ep, i);
      if (!videos.has(n)) videos.set(n, {
        id: `th:${src}:${slug}:1:${n}`, title: /^\d+$/.test(ep.name) ? `Tập ${ep.name}` : ep.name || `Tập ${n}`,
        season: 1, episode: n, released: new Date(Date.UTC(2000, 0, 1 + n)).toISOString(),
      });
    });
    meta.videos = [...videos.values()].sort((a, b) => a.episode - b.episode);
  }
  return meta;
}

// ----------------------------------------------------------------------------
// Stream: tìm phim tương ứng ở các nguồn còn lại
// ----------------------------------------------------------------------------
async function findInSource(src, target) {
  const keywords = [...new Set([target.origin, target.name].filter(Boolean))];
  const tried = new Set();
  for (const keyword of keywords) {
    const found = await searchSource(src, keyword).catch(() => []);
    const candidates = found.filter((x) =>
      (x.baseOrigin && x.baseOrigin === target.baseOrigin) || (x.baseName && x.baseName === target.baseName));
    for (const c of candidates) {
      if (tried.size >= 3) return null;
      if (tried.has(c.slug) || c.season !== target.season) continue;
      tried.add(c.slug);
      const d = await getDetail(src, c.slug).catch(() => null);
      if (d && sameMovie(target, d.info)) return d;
    }
  }
  return null;
}

function pickEpisodes(detail, episode) {
  return detail.servers.map((sv) => ({
    server: sv.name,
    entry: episode === null ? sv.items[0] : sv.items.find((ep, i) => epNumber(ep, i) === episode),
  })).filter((x) => x.entry);
}

function makeStream(src, server, entry, url, notWebReady) {
  return {
    name: `${SOURCES[src]}`, title: `${SOURCES[src]} - ${server}${entry.name ? ` - ${entry.name}` : ""}`,
    url, behaviorHints: { notWebReady, bingeGroup: `th-${src}-${normTitle(server)}` },
  };
}

async function kkStream({ server, entry }, base) {
  const url = entry.link_m3u8 || await extractM3u8FromEmbed(entry.link_embed);
  if (!url) return null;
  return makeStream("kk", server, entry, `${base}/kk/proxy.m3u8?v=3&url=${encodeURIComponent(url)}`, false);
}

async function vsStream({ server, entry }, base) {
  const embed = entry.link_embed || "";
  const url = entry.link_m3u8 || embedToMaster(embed);
  if (!url) return null;
  const stream = makeStream("vs", server, entry, vsProxyUrl(base, url, `${new URL(url).origin}/`), true);
  if (embed.includes("/video/")) {
    const subs = await vsSubtitles(embed, base).catch(() => []);
    if (subs.length) stream.subtitles = subs;
  }
  return stream;
}

async function ncStream({ server, entry }, base) {
  const raw = entry.embed || entry.m3u8 || entry.link || entry.file;
  if (!raw) return null;
  const info = await resolveNguonC(raw);
  const u = new URL("/nc/playlist", base);
  if (info.playlist) u.searchParams.set("u", info.playlist);
  if (info.inline) u.searchParams.set("t", toB64Url(info.inline));
  u.searchParams.set("r", info.embed || "");
  u.searchParams.set("o", info.origin || "");
  if (info.videoHash) u.searchParams.set("v", info.videoHash);
  return makeStream("nc", server, entry, u.toString(), false);
}

const BUILDERS = { kk: kkStream, vs: vsStream, nc: ncStream };

async function handleStream(src, slug, episode, sources, base) {
  const primary = await getDetail(src, slug);
  const results = await Promise.allSettled(sources.map(async (s) => {
    const detail = s === src ? primary : await findInSource(s, primary.info);
    if (!detail) return [];
    // Giới hạn 4 server mỗi nguồn để không vượt giới hạn subrequest
    const built = await Promise.allSettled(pickEpisodes(detail, episode).slice(0, 4).map((e) => BUILDERS[s](e, base)));
    return built.flatMap((r) => r.status === "fulfilled" && r.value ? [r.value] : []);
  }));
  return results.flatMap((r) => r.status === "fulfilled" ? r.value : []);
}

// ----------------------------------------------------------------------------
// KKPhim: lấy m3u8 + lọc quảng cáo
// ----------------------------------------------------------------------------
async function extractM3u8FromEmbed(embed) {
  if (!embed) return null;
  const u = new URL(embed);
  const q = u.searchParams.get("url");
  if (q && q.includes(".m3u8")) return q;
  const html = (await (await request(embed, { headers: { Referer: `${KK_API}/` } })).text()).replace(/\\\//g, "/");
  return html.match(/https?:\/\/[^\s"'<>\\]+\.m3u8[^\s"'<>\\]*/)?.[0] || null;
}

// Mẫu URL quảng cáo (giống add-on Kodi)
const KK_AD_RE = /convertv\d*\/|\/v\d+\/.*segment_|segment_\d{4}/i;
const KK_MAX_REMOVED = 0.35; // cắt quá tỷ lệ này => nghi nhận diện sai, giữ nguyên

// Bộ header thử lần lượt khi tải playlist
const KK_HEADERS = [
  { Referer: "https://player.phimapi.com/", Origin: "https://player.phimapi.com" },
  { Referer: "https://kkphim.com/" },
  {},
];

async function kkFetch(url) {
  const log = [];
  // CDN trả 404 lúc được lúc không với Cloudflare => thử nhiều vòng
  for (let round = 0; round < 4; round++) {
    if (round) await new Promise((r) => setTimeout(r, 400 * round));
    const u = new URL(url);
    if (round) u.searchParams.set("_", `${Date.now()}${round}`); // tránh dính bản 404 bị cache
    for (const headers of KK_HEADERS) {
      try {
        const res = await request(u.href, { headers, signal: AbortSignal.timeout(5000) });
        const body = await res.text();
        if (res.ok && body.includes("#EXTM3U")) return { body, base: res.url || url };
        log.push(res.status);
      } catch (e) { log.push(e?.name || "error"); }
    }
  }
  throw new Error(`Không tải được ${new URL(url).pathname} (${log.join(",")})`);
}

function kkClean(body, base) {
  // Chỉ lọc playlist VOD hoàn chỉnh; live playlist phải phát nguyên bản.
  if (!body.includes('#EXT-X-ENDLIST')) throw new Error('Playlist không có ENDLIST (có thể là live), bỏ qua lọc');

  const abs = (u) => new URL(u, base).href;
  const fix = (t) => t.replace(/URI="([^"]+)"/g, (_, u) => `URI="${abs(u)}"`);
  const headerRe = /^#(EXTM3U|EXT-X-VERSION|EXT-X-TARGETDURATION|EXT-X-MEDIA-SEQUENCE|EXT-X-DISCONTINUITY-SEQUENCE|EXT-X-PLAYLIST-TYPE|EXT-X-ALLOW-CACHE|EXT-X-INDEPENDENT-SEGMENTS)/;
  const adRe = /convertv\d*\/|\/v\d+\/.*segment_|segment_\d{4}/i;
  const MAX_AD_BLOCK_SECONDS = 150;
  const MAX_BLOCK_VS_MAIN = 0.2;
  const MAX_REMOVED_RATIO = 0.35;

  // Chữ ký segment: host + thư mục + dạng tên file sau khi chuẩn hóa ID/số.
  const signature = (uri) => {
    const u = new URL(uri);
    const parts = u.pathname.split('/');
    const filename = parts.pop() || '';
    const directory = parts.join('/');
    const normalize = (v) => v.replace(/[0-9a-f]{16,}/gi, 'H').replace(/\d+/g, '#');
    return `${u.host.toLowerCase()}|${normalize(directory)}|${normalize(filename)}`;
  };

  const header = [], entries = [];
  let pending = [], tail = [];
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      if (!entries.length && headerRe.test(line)) header.push(line);
      else pending.push(line);
      continue;
    }
    const uri = abs(line);
    let dur = 0;
    for (const tag of pending) {
      if (tag.startsWith('#EXTINF')) {
        const m = tag.match(/^#EXTINF:([\d.]+)/);
        dur = m ? Number.parseFloat(m[1]) || 0 : 0;
      }
    }
    const disc = pending.some((tag) => tag.startsWith('#EXT-X-DISCONTINUITY') && !tag.startsWith('#EXT-X-DISCONTINUITY-SEQUENCE'));
    entries.push({ tags: pending, uri, dur, disc, sig: signature(uri), ad: false });
    pending = [];
  }
  tail = pending;

  if (!entries.length) throw new Error('Playlist không có segment media');

  // (a) Nhận diện các URL quảng cáo đã biết.
  const total = entries.reduce((n, e) => n + (e.dur || 1), 0);
  const known = entries.filter((e) => adRe.test(new URL(e.uri).pathname));
  const knownTime = known.reduce((n, e) => n + (e.dur || 1), 0);
  if (knownTime / total <= MAX_REMOVED_RATIO) known.forEach((e) => { e.ad = true; });

  // (b) Nhận diện khối ngắn có chữ ký khác luồng phim chính.
  const blocks = [];
  entries.forEach((e, i) => {
    const prev = blocks.length ? entries[blocks[blocks.length - 1][blocks[blocks.length - 1].length - 1]] : null;
    if (!blocks.length || e.disc || prev.sig !== e.sig) blocks.push([i]);
    else blocks[blocks.length - 1].push(i);
  });

  const sigTime = new Map();
  for (const e of entries) {
    if (!e.ad) sigTime.set(e.sig, (sigTime.get(e.sig) || 0) + (e.dur || 1));
  }
  if (sigTime.size && blocks.length > 1) {
    let mainSig = null, mainTime = -1;
    for (const [sig, duration] of sigTime) {
      if (duration > mainTime) { mainSig = sig; mainTime = duration; }
    }
    for (const block of blocks) {
      const segmentBlock = block.map((i) => entries[i]);
      if (segmentBlock.every((e) => e.ad)) continue;
      const duration = segmentBlock.reduce((n, e) => n + (e.dur || 1), 0);
      const foreign = segmentBlock.every((e) => e.sig !== mainSig);
      if (foreign && duration <= MAX_AD_BLOCK_SECONDS && duration < mainTime * MAX_BLOCK_VS_MAIN) {
        segmentBlock.forEach((e) => { e.ad = true; });
      }
    }
  }

  let removed = entries.reduce((n, e) => n + (e.ad ? (e.dur || 1) : 0), 0);
  if (removed / total > MAX_REMOVED_RATIO) {
    entries.forEach((e) => { e.ad = false; });
    removed = 0;
  }
  const removedCount = entries.filter((e) => e.ad).length;
  if (!removedCount) return body; // Không đủ bằng chứng quảng cáo: giữ playlist gốc.

  const out = header.map(fix);
  if (!out.length || !out[0].startsWith('#EXTM3U')) out.unshift('#EXTM3U');
  let afterAd = false, emitted = 0;
  for (const e of entries) {
    if (e.ad) { afterAd = true; continue; }
    let tags = e.tags;
    if (afterAd) {
      tags = tags.filter((t) => t.startsWith('#EXT-X-DISCONTINUITY-SEQUENCE') ||
        !(t.startsWith('#EXT-X-DISCONTINUITY') || t.startsWith('#EXT-X-KEY:METHOD=NONE')));
      if (emitted > 0) tags = ['#EXT-X-DISCONTINUITY', ...tags];
      afterAd = false;
    }
    out.push(...tags.map(fix), e.uri);
    emitted++;
  }
  out.push(...tail.map(fix));
  if (!out.some((line) => line.startsWith('#EXT-X-ENDLIST'))) out.push('#EXT-X-ENDLIST');
  return out.join('\n') + '\n';
}

async function kkProxy(target, depth = 0) {
  try {
    const { body, base } = await kkFetch(target);
    if (depth < 3 && body.includes("#EXT-X-STREAM-INF")) {
      const lines = body.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      let best = null, bandwidth = -1;
      lines.forEach((l, i) => {
        if (!l.startsWith("#EXT-X-STREAM-INF") || !lines[i + 1]) return;
        const bw = Number(l.match(/[:,]BANDWIDTH=(\d+)/)?.[1] || 0);
        if (bw > bandwidth) { bandwidth = bw; best = lines[i + 1]; }
      });
      if (best) return kkProxy(new URL(best, base).href, depth + 1);
    }
    return m3u8Response(kkClean(body, base));
  } catch (e) {
    // Lỗi => phát link gốc (còn quảng cáo); xem lý do ở header X-AdFilter-Error
    return new Response(null, { status: 302, headers: { ...CORS, Location: target, "Cache-Control": "no-store",
      "X-AdFilter-Error": encodeURIComponent(String(e?.message || e)) } });
  }
}

// ----------------------------------------------------------------------------
// VSMOV: phụ đề + proxy
// ----------------------------------------------------------------------------
function vsProxyUrl(base, target, ref) {
  return `${base}/vs/proxy?url=${encodeURIComponent(target)}&ref=${encodeURIComponent(ref)}`;
}
function embedToMaster(embed) {
  try {
    const u = new URL(embed);
    if (!u.pathname.includes("/video/") || embed.includes(".m3u8")) return null;
    const id = u.pathname.split("/video/").pop().replace(/^\/+|\/+$/g, "");
    return id ? `${u.origin}/stream/${id}/master.m3u8` : null;
  } catch { return null; }
}
async function vsSubtitles(embed, base) {
  const origin = new URL(embed).origin, ref = `${origin}/`;
  const res = await request(embed, { headers: { Referer: ref, Origin: origin } });
  if (!res.ok) return [];
  const html = (await res.text()).replace(/\\\//g, "/");
  const found = new Map();
  const matches = [
    ...[...html.matchAll(/https?:\/\/[^\s"'<>\\]+\.vtt[^\s"'<>\\]*/g)].map((m) => m[0]),
    ...[...html.matchAll(/["']([^"']*subtitle\/[^"']+\.vtt[^"']*)["']/g)].map((m) => m[1]),
  ];
  for (const raw of matches) {
    const u = new URL(raw, ref).href;
    const lang = u.includes("vie_") ? "vie" : u.includes("eng_") ? "eng" : null;
    if (lang && !found.has(lang)) found.set(lang, u);
  }
  return [...found].map(([lang, u]) => ({ id: `vsmov-${lang}`, lang, url: vsProxyUrl(base, u, ref) }));
}
async function vsProxy(req, url) {
  const target = url.searchParams.get("url"), ref = url.searchParams.get("ref") || "";
  if (!/^https?:\/\//i.test(target || "")) return text("Bad url", 400);
  const t = new URL(target);
  const headers = {};
  if (ref) { headers.Referer = ref; headers.Origin = new URL(ref).origin; }
  const range = req.headers.get("Range");
  if (range) headers.Range = range;
  const up = await fetch(target, { headers: { "User-Agent": UA, Accept: "*/*", ...headers } });
  if (!up.ok) return text(`Upstream error: ${up.status}`, up.status);
  const path = t.pathname.toLowerCase(), type = (up.headers.get("content-type") || "").toLowerCase();
  const rewrite = (body) => {
    const wrap = (u) => vsProxyUrl(url.origin, new URL(u, up.url || target).href, ref);
    return m3u8Response(body.split(/\r?\n/).map((l) => {
      const s = l.trim();
      return !s ? "" : s.startsWith("#") ? s.replace(/URI="([^"]+)"/g, (_, u) => `URI="${wrap(u)}"`) : wrap(s);
    }).join("\n"));
  };
  if (path.endsWith(".m3u8") || type.includes("mpegurl")) return rewrite(await up.text());
  let body = up.body;
  // CDN có thể trả sai Content-Type cho playlist: kiểm tra nội dung
  if (body && !range) {
    const [a, b] = body.tee();
    const reader = a.getReader();
    const first = await reader.read();
    reader.cancel().catch(() => {});
    if (first.value && new TextDecoder().decode(first.value.subarray(0, 7)) === "#EXTM3U") return rewrite(await new Response(b).text());
    body = b;
  }
  const out = new Headers(CORS);
  const contentType = path.endsWith(".vtt") || path.includes("/subtitle/") ? "text/vtt; charset=utf-8"
    : path.endsWith(".key") || path.includes("/key/") ? "application/octet-stream"
    : path.endsWith(".m4s") || path.endsWith(".mp4") ? "video/mp4"
    : path.endsWith(".aac") ? "audio/aac"
    : path.endsWith(".srt") ? "text/plain; charset=utf-8" : "video/mp2t";
  out.set("Content-Type", contentType);
  out.set("Cache-Control", "max-age=3600");
  for (const k of ["content-length", "content-range", "accept-ranges"]) if (up.headers.get(k)) out.set(k, up.headers.get(k));
  return new Response(body, { status: up.status, headers: out });
}

// ----------------------------------------------------------------------------
// NguonC: giải mã + proxy
// ----------------------------------------------------------------------------
function fromHex(hex) {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex || "")) throw new Error("Hex IV không hợp lệ");
  return Uint8Array.from(hex.match(/.{2}/g), (b) => parseInt(b, 16));
}
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
function toB64Url(s) {
  let bin = "";
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function fromB64Url(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return new TextDecoder().decode(fromB64(s));
}
async function aesGcm(keyBytes, iv, data, aad) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["decrypt"]);
  const alg = { name: "AES-GCM", iv };
  if (aad) alg.additionalData = aad;
  return new TextDecoder().decode(await crypto.subtle.decrypt(alg, key, data));
}
async function upstreamText(url, headers = {}, method = "GET", body) {
  const res = await request(url, { method, headers, body });
  const t = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} (${new URL(url).hostname})`);
  return t;
}
async function resolveNguonC(raw) {
  const parsed = new URL(raw);
  if (!/^https?:$/.test(parsed.protocol)) throw new Error("Giao thức không hợp lệ");
  const origin = parsed.origin;
  if (/\.m3u8(?:$|\?)/i.test(raw) && !/embed\.php/i.test(parsed.pathname)) return { playlist: raw, embed: `${NC_WEB}/`, origin };
  const html = await upstreamText(raw, {
    Referer: `${NC_WEB}/`, Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.7", "Upgrade-Insecure-Requests": "1",
    "Sec-Fetch-Dest": "iframe", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Site": "cross-site",
  });
  if (html.trimStart().startsWith("#EXTM3U")) return { playlist: null, inline: html, embed: raw, origin };
  const script = html.match(/<script\b(?=[^>]*\bid=["']stream-bootstrap["'])[^>]*>([\s\S]*?)<\/script>/i);
  if (!script) {
    const obf = html.match(/data-obf=["']([^"']+)["']/i);
    if (!obf) throw new Error("Không tìm thấy dữ liệu stream");
    const data = JSON.parse(new TextDecoder().decode(fromB64(obf[1])));
    return { playlist: `${origin}/${data.sUb}.m3u8`, embed: raw, origin };
  }
  const boot = JSON.parse(script[1].trim());
  if (!boot.api) throw new Error("Thiếu API bootstrap");
  const response = await upstreamText(boot.api, { "Content-Type": "application/json", Origin: origin, Referer: raw }, "POST", JSON.stringify({
    action: "bootstrap", referrer: `${NC_WEB}/`, frame_origins: [NC_WEB], request_grant: true,
    playlist_format: "aesgcm-v2", pretty_url: true, path_chunks: true, bootstrap_format: "aesgcm-v1",
  }));
  let opened = JSON.parse(response);
  if (opened.format === "aesgcm-v1") {
    const aad = new TextEncoder().encode(`stream-bootstrap-v1\n${boot.api}`);
    const key = new Uint8Array(await crypto.subtle.digest("SHA-256", aad));
    opened = JSON.parse(await aesGcm(key, fromHex(opened.iv), fromB64(opened.data), aad));
  }
  if (opened.turnstileEnabled && !opened.preissued) throw new Error("NguonC yêu cầu CAPTCHA");
  const playlist = opened.preissued?.playlist;
  if (!playlist) throw new Error("Không có playlist");
  return { playlist, embed: raw, origin, videoHash: opened.video || "" };
}
async function ncPlaylistText(info) {
  if (info.inline) return info.inline;
  const body = await upstreamText(info.playlist, { Referer: info.embed, Origin: info.origin });
  if (!body.includes("#ENC-AESGCM")) return body;
  if (!info.videoHash) throw new Error("Thiếu video hash");
  const lines = body.trim().split(/\r?\n/);
  const iv = body.match(/#ENC-AESGCM[^\n]*iv=([0-9a-f]+)/i)?.[1];
  const payload = lines.filter((l) => l.trim() && !l.trim().startsWith("#")).pop()?.trim();
  if (!iv || !payload) throw new Error("Playlist thiếu IV hoặc payload");
  const hmac = await crypto.subtle.importKey("raw", new TextEncoder().encode("stream-derive-v1"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const key = new Uint8Array(await crypto.subtle.sign("HMAC", hmac, new TextEncoder().encode(info.videoHash)));
  return aesGcm(key, fromHex(iv), fromB64(payload));
}
function ncRewrite(body, baseUrl, workerOrigin, referer, origin) {
  if (!body.includes("#EXTM3U")) throw new Error("Playlist không hợp lệ");
  const wrap = (target) => {
    const u = new URL("/nc/proxy", workerOrigin);
    u.searchParams.set("u", new URL(target, baseUrl).href);
    if (referer) u.searchParams.set("r", referer);
    if (origin) u.searchParams.set("o", origin);
    return u.toString();
  };
  return body.split(/\r?\n/).map((l) => {
    const s = l.trim();
    return !s ? l : s.startsWith("#") ? l.replace(/URI=(['"])(.*?)\1/gi, (_, q, u) => `URI=${q}${wrap(u)}${q}`) : wrap(s);
  }).join("\n") + "\n";
}
function pngStrip(b) {
  if (b.length < 16 || ![137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => b[i] === v)) return b;
  for (let i = 8; i < Math.min(b.length - 8, 2097152); i++)
    if (b[i] === 73 && b[i + 1] === 69 && b[i + 2] === 78 && b[i + 3] === 68 && b[i + 8] === 0x47) return b.slice(i + 8);
  for (let i = 8; i < Math.min(b.length - 376, 1048576); i++)
    if (b[i] === 0x47 && b[i + 188] === 0x47 && b[i + 376] === 0x47) return b.slice(i);
  return b;
}
async function ncPlaylist(url) {
  const info = {
    playlist: url.searchParams.get("u"), inline: url.searchParams.get("t") ? fromB64Url(url.searchParams.get("t")) : null,
    embed: url.searchParams.get("r") || `${NC_WEB}/`, origin: url.searchParams.get("o") || NC_WEB, videoHash: url.searchParams.get("v") || "",
  };
  if (!info.playlist && !info.inline) return text("Missing source", 400);
  return m3u8Response(ncRewrite(await ncPlaylistText(info), info.playlist || info.embed, url.origin, info.embed, info.origin));
}
async function ncProxy(req, url) {
  const target = url.searchParams.get("u"), r = url.searchParams.get("r"), o = url.searchParams.get("o");
  if (!/^https?:\/\//i.test(target || "")) return text("Bad url", 400);
  const headers = { "User-Agent": UA, Accept: "*/*" };
  if (r) headers.Referer = r;
  if (o) headers.Origin = o;
  if (req.headers.get("Range")) headers.Range = req.headers.get("Range");
  const up = await fetch(target, { method: req.method === "HEAD" ? "HEAD" : "GET", headers });
  if (!up.ok) return text(`Upstream HTTP ${up.status}`, up.status);
  const type = up.headers.get("Content-Type") || "", path = new URL(target).pathname;
  if (req.method === "HEAD") return new Response(null, { status: up.status, headers: { ...CORS, "Content-Type": type || "application/octet-stream" } });
  if (/mpegurl|\.m3u8/i.test(type) || /\.m3u8$/i.test(path)) return m3u8Response(ncRewrite(await up.text(), up.url || target, url.origin, r, o));
  const bytes = new Uint8Array(await up.arrayBuffer()), cleaned = pngStrip(bytes);
  const out = { ...CORS, "Cache-Control": "no-store", "Accept-Ranges": "bytes",
    "Content-Type": cleaned !== bytes || path.endsWith(".ts") ? "video/mp2t" : type || "application/octet-stream" };
  if (up.headers.get("Content-Range") && cleaned === bytes) out["Content-Range"] = up.headers.get("Content-Range");
  return new Response(cleaned, { status: up.status, headers: out });
}
// ----------------------------------------------------------------------------
// Trang cấu hình
// ----------------------------------------------------------------------------
function configurePage() {
  const box = (group, key, label) => `<label><input type="checkbox" name="${group}" value="${key}" checked> ${label}</label>`;
  return text(`<!DOCTYPE html><html lang="vi"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Cấu hình ${ADDON_NAME}</title>
<style>body{font-family:sans-serif;background:#121212;color:#fff;max-width:480px;margin:auto;padding:20px}
label{display:block;padding:7px 0}button,a.btn{display:block;width:100%;box-sizing:border-box;padding:13px;margin-top:16px;background:#ff9800;color:#000;border:0;border-radius:8px;font-weight:bold;text-align:center;text-decoration:none}
#result{display:none;word-break:break-all}a{color:#64b5f6}</style></head><body>
<h2>${ADDON_NAME}</h2><h3>Danh mục màn hình chính</h3>${CATALOGS.map((c) => box("cat", c.key, c.name)).join("")}
<h3>Nguồn tìm kiếm và link xem</h3>${SOURCE_ORDER.map((s) => box("src", s, SOURCES[s])).join("")}
<button id="go">Tạo link cài đặt</button>
<div id="result"><p id="link"></p><a class="btn" id="install">Mở trong Stremio</a></div>
<script>
document.getElementById("go").onclick = () => {
  const pick = (n) => [...document.querySelectorAll('input[name="' + n + '"]:checked')].map((x) => x.value);
  const c = pick("cat"), s = pick("src");
  if (!c.length || !s.length) return alert("Chọn ít nhất 1 danh mục và 1 nguồn");
  const url = location.origin + "/cfg-" + c.join(".") + "-" + s.join(".") + "/manifest.json";
  document.getElementById("link").textContent = url;
  document.getElementById("install").href = url.replace(/^https?:/, "stremio:");
  document.getElementById("result").style.display = "block";
};
</script></body></html>`, 200, "text/html; charset=utf-8");
}

// ----------------------------------------------------------------------------
// Router
// ----------------------------------------------------------------------------
async function router(req) {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const url = new URL(req.url);
  let path = url.pathname;
  const prefix = path.match(/^\/(cfg-[a-z.]*-[a-z.]*)(\/.*)$/);
  const config = parseConfig(prefix?.[1]);
  if (prefix) path = prefix[2];

  if (path === "/" || path === "/configure") return configurePage();
  if (path === "/manifest.json") return json(manifest(config), 200, "no-store");
  if (path === "/kk/proxy.m3u8") {
    const target = url.searchParams.get("url");
    return /^https?:\/\//i.test(target || "") ? kkProxy(target) : text("Bad url", 400);
  }
  if (path === "/vs/proxy") return vsProxy(req, url);
  if (path === "/nc/playlist") return ncPlaylist(url);
  if (path === "/nc/proxy") return ncProxy(req, url);

  let m = path.match(/^\/catalog\/(movie|series)\/([^/]+?)(?:\/([^/]+))?\.json$/);
  if (m) {
    const [, type, id, extra] = m;
    const params = new URLSearchParams(extra || url.search);
    if (id.startsWith("th-search-")) {
      const keyword = params.get("search");
      return json({ metas: keyword ? await searchCatalog(type, keyword, config.sources) : [] });
    }
    const cat = CATALOGS.find((c) => `th-${c.key}` === id);
    return json({ metas: cat ? await homeCatalog(cat, params) : [] });
  }

  m = path.match(/^\/(meta|stream)\/(movie|series)\/(.+)\.json$/);
  if (m) {
    const id = decodeURIComponent(m[3]).match(/^th:(kk|vs|nc):([^:]+)(?::\d+:(\d+))?$/);
    if (id) {
      if (m[1] === "meta") return json({ meta: await handleMeta(id[1], id[2]) });
      const episode = id[3] ? Number(id[3]) : null;
      return json({ streams: await handleStream(id[1], id[2], episode, config.sources, url.origin) }, 200, "no-store");
    }
  }
  return text("Not Found", 404);
}

export default {
  async fetch(req) {
    try {
      return await router(req);
    } catch (e) {
      return json({ error: String(e?.message || e) }, 500, "no-store");
    }
  },
};
