// ============================================================================
// VSMOV Addon cho Stremio / Nuvio — Cloudflare Worker  (v1.5.0)
// Logic bám theo plugin Kodi plugin.video.vsmov (đang chạy tốt):
//  - Phim Lẻ / Phim Bộ lấy từ danh-sach/phim-le và danh-sach/phim-bo
//  - Stream: ưu tiên link_m3u8, nếu không có thì đổi link_embed /video/{uuid}
//    thành {origin}/stream/{uuid}/master.m3u8
//  - Header phát: User-Agent + Referer={origin}/ + Origin={origin}
//  - Phụ đề .vtt lấy từ trang embed
// Chỉ deploy file này (KHÔNG dán chung với các script KKPhim).
// ============================================================================

const VSMOV_API = "https://vsmov.com/api";
const ADDON_VERSION = "1.5.0";
const PAGE_SIZE = 24;
const FALLBACK_IMG = "https://raw.githubusercontent.com/kenvnm/kvn/main/kkphim.png";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const CATALOGS = [
  { id: "vsmov_phim_moi_le", type: "movie", name: "VSMOV - Phim Lẻ", path: "danh-sach/phim-le" },
  { id: "vsmov_phim_moi_bo", type: "series", name: "VSMOV - Phim Bộ", path: "danh-sach/phim-bo" },
];

const BASE_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Expose-Headers": "*",
};

function manifest() {
  return {
    id: "community.vsmov.addon",
    version: ADDON_VERSION,
    name: "VSMOV Stream",
    description: "Xem và duyệt phim từ nguồn VSMOV trực tiếp trên Stremio",
    resources: ["catalog", "meta", "stream"],
    types: ["movie", "series"],
    idPrefixes: ["vsmov:"],
    catalogs: CATALOGS.map((c) => ({
      type: c.type,
      id: c.id,
      name: c.name,
      extra: [
        { name: "skip", isRequired: false },
        { name: "search", isRequired: false },
      ],
    })),
  };
}

// ----------------------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------------------

function jsonResponse(data, { status = 200, cache = "max-age=600" } = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...BASE_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cache,
    },
  });
}

// poster_url có thể là {} hoặc chuỗi rỗng -> Stremio sẽ lỗi nếu đưa nguyên
function fixImage(u) {
  return typeof u === "string" && /^https?:\/\//i.test(u) ? u : undefined;
}

function pickImage(...candidates) {
  for (const c of candidates) {
    const f = fixImage(c);
    if (f) return f;
  }
  return FALLBACK_IMG;
}

async function apiGet(path, params = {}) {
  const u = new URL(`${VSMOV_API}/${path}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") u.searchParams.set(k, String(v));
  }
  const res = await fetch(u.toString(), {
    headers: {
      "User-Agent": UA,
      Accept: "application/json, text/plain, */*",
      "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8",
    },
  });
  if (!res.ok) throw new Error(`API ${res.status}: ${u.pathname}`);
  return res.json();
}

// true = phim bộ, false = phim lẻ, null = không xác định
function isSeriesItem(it) {
  if (it?.tmdb?.type === "tv") return true;
  if (it?.tmdb?.type === "movie") return false;
  if (it?.type === "series" || it?.type === "tvshows") return true;
  if (it?.type === "single") return false;
  return null;
}

function epNumber(ep, idx) {
  const n = parseInt(String(ep?.name ?? "").replace(/\D/g, ""), 10);
  return Number.isFinite(n) && n > 0 ? n : idx + 1;
}

function cleanServerName(s) {
  return String(s || "Server").replace(/\r?\n/g, " ").trim() || "Server";
}

function proxyUrl(workerOrigin, target, ref) {
  return `${workerOrigin}/proxy?url=${encodeURIComponent(target)}&ref=${encodeURIComponent(ref)}`;
}

// {origin}/video/{uuid}  ->  {origin}/stream/{uuid}/master.m3u8   (giống Kodi)
function embedToMaster(embedUrl) {
  try {
    const u = new URL(embedUrl);
    if (!u.pathname.includes("/video/") || embedUrl.includes(".m3u8")) return null;
    const uuid = u.pathname.split("/video/").pop().split("?")[0].replace(/^\/+|\/+$/g, "");
    return uuid ? `${u.origin}/stream/${uuid}/master.m3u8` : null;
  } catch {
    return null;
  }
}

// ----------------------------------------------------------------------------
// Catalog
// ----------------------------------------------------------------------------

async function handleCatalog(catalogId, type, search, skip) {
  const page = Math.floor(skip / PAGE_SIZE) + 1;
  let data;
  if (search) {
    data = await apiGet("tim-kiem", { keyword: search, page, limit: PAGE_SIZE });
  } else {
    const cat = CATALOGS.find((c) => c.id === catalogId) || CATALOGS.find((c) => c.type === type);
    if (!cat) return [];
    data = await apiGet(cat.path, { page, limit: PAGE_SIZE });
  }

  let items = data?.items || data?.data?.items || [];

  // Chỉ cần lọc khi tìm kiếm (kết quả lẫn cả phim lẻ và phim bộ)
  if (search) {
    items = items.filter((it) => {
      const s = isSeriesItem(it);
      return s === null ? true : (type === "series") === s;
    });
  }

  return items
    .filter((it) => it?.slug)
    .map((it) => ({
      id: `vsmov:${it.slug}`,
      type,
      name: it.name || it.origin_name || it.slug,
      poster: pickImage(it.poster_url, it.thumb_url),
      background: pickImage(it.thumb_url, it.poster_url),
      releaseInfo: it.year ? String(it.year) : undefined,
      description: it.origin_name ? `Tên gốc: ${it.origin_name}` : "",
    }));
}

// ----------------------------------------------------------------------------
// Meta
// ----------------------------------------------------------------------------

async function handleMeta(type, id) {
  const slug = id.replace(/^vsmov:/, "").split(":")[0];
  const data = await apiGet(`phim/${slug}`);
  const movie = data?.movie;
  if (!movie) return null;

  const meta = {
    id,
    type,
    name: movie.name || movie.origin_name || slug,
    poster: pickImage(movie.poster_url, movie.thumb_url),
    background: pickImage(movie.thumb_url, movie.poster_url),
    description: (movie.content || "").replace(/<[^>]*>/g, ""),
    genres: (movie.category || []).map((c) => c.name),
    cast: Array.isArray(movie.actor) ? movie.actor : [],
    director: Array.isArray(movie.director) ? movie.director : [],
    runtime: movie.time ? String(movie.time) : undefined,
    releaseInfo: movie.year ? String(movie.year) : undefined,
  };

  if (type === "series") {
    const seen = new Set();
    const videos = [];
    for (const server of data.episodes || []) {
      (server.server_data || []).forEach((ep, idx) => {
        const n = epNumber(ep, idx);
        if (seen.has(n)) return;
        seen.add(n);
        videos.push({
          id: `vsmov:${slug}:1:${n}`,
          title: ep.filename || `Tập ${ep.name}`,
          season: 1,
          episode: n,
          // Stremio cần ngày phát hành để sắp xếp/hiển thị tập
          released: new Date(Date.UTC(2000, 0, 1 + n)).toISOString(),
        });
      });
    }
    videos.sort((a, b) => a.episode - b.episode);
    meta.videos = videos;
  }
  return meta;
}

// ----------------------------------------------------------------------------
// Stream (+ phụ đề)
// ----------------------------------------------------------------------------

async function extractSubtitles(embedUrl, workerOrigin) {
  const origin = new URL(embedUrl).origin;
  const ref = origin + "/";
  const res = await fetch(embedUrl, {
    headers: {
      "User-Agent": UA,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8",
      Referer: ref,
      Origin: origin,
    },
  });
  if (!res.ok) return [];
  const html = (await res.text()).replace(/\\\//g, "/");

  const found = new Map(); // lang -> url
  const add = (raw) => {
    let u = raw;
    if (u.startsWith("/")) u = origin + u;
    else if (!/^https?:\/\//i.test(u)) u = `${origin}/${u.replace(/^\/+/, "")}`;
    if (u.includes("vie_") && !found.has("vie")) found.set("vie", u);
    else if (u.includes("eng_") && !found.has("eng")) found.set("eng", u);
  };

  for (const m of html.matchAll(/https?:\/\/[^\s"'<>\\]+\.vtt[^\s"'<>\\]*/g)) add(m[0]);
  if (found.size === 0) {
    for (const m of html.matchAll(/["']([^"']*subtitle\/[^"']+\.vtt[^"']*)["']/g)) add(m[1]);
  }

  return [...found.entries()].map(([lang, url]) => ({
    id: `vsmov-${lang}`,
    lang,
    url: proxyUrl(workerOrigin, url, ref),
  }));
}

async function buildStream(ep, sName, type, workerOrigin) {
  const embed = ep.link_embed || "";
  // Giống Kodi: ưu tiên link_m3u8, không có mới đổi từ link_embed
  const m3u8 = ep.link_m3u8 || embedToMaster(embed);
  if (!m3u8) return null;

  let origin;
  try {
    origin = new URL(m3u8).origin;
  } catch {
    return null;
  }

  let subtitles = [];
  if (embed.includes("/video/")) {
    try {
      subtitles = await extractSubtitles(embed, workerOrigin);
    } catch {
      /* bỏ qua lỗi phụ đề */
    }
  }

  const stream = {
    name: "VSMOV",
    title: type === "movie" ? sName : `${sName} - Tập ${ep.name}`,
    url: proxyUrl(workerOrigin, m3u8, origin + "/"),
    behaviorHints: {
      notWebReady: true,
      bingeGroup: `vsmov-${sName}`,
    },
  };
  if (subtitles.length) stream.subtitles = subtitles;
  return stream;
}

async function handleStream(type, rawId, workerOrigin) {
  const parts = rawId.replace(/^vsmov:/, "").split(":");
  const slug = parts[0];
  const targetEp = parts[2] ? parseInt(parts[2], 10) : null;

  const data = await apiGet(`phim/${slug}`);
  const jobs = [];
  for (const server of data?.episodes || []) {
    const sName = cleanServerName(server.server_name);
    (server.server_data || []).forEach((ep, i) => {
      const include =
        type === "movie" || !targetEp ? i === 0 : epNumber(ep, i) === targetEp;
      if (include) jobs.push(buildStream(ep, sName, type, workerOrigin));
    });
  }
  return (await Promise.all(jobs)).filter(Boolean);
}

// ----------------------------------------------------------------------------
// Proxy HLS (thêm Referer/Origin như Kodi + viết lại playlist)
// ----------------------------------------------------------------------------

function rewritePlaylist(text, baseUrl, workerOrigin, ref) {
  const wrap = (u) => {
    try {
      return proxyUrl(workerOrigin, new URL(u, baseUrl).href, ref);
    } catch {
      return u;
    }
  };
  return text
    .split(/\r?\n/)
    .map((line) => {
      const t = line.trim();
      if (!t) return "";
      if (t.startsWith("#")) return t.replace(/URI="([^"]+)"/g, (_, u) => `URI="${wrap(u)}"`);
      return wrap(t);
    })
    .join("\n");
}

function segmentContentType(pathLower, upstreamType) {
  if (pathLower.endsWith(".vtt") || pathLower.includes("/subtitle/")) return "text/vtt; charset=utf-8";
  if (pathLower.endsWith(".key") || pathLower.includes("/key/")) return "application/octet-stream";
  if (pathLower.endsWith(".m4s") || pathLower.endsWith(".mp4")) return "video/mp4";
  if (pathLower.endsWith(".aac")) return "audio/aac";
  if (pathLower.endsWith(".srt")) return "text/plain; charset=utf-8";
  // .ts, hoặc segment "ngụy trang" đuôi ảnh -> coi là MPEG-TS
  return upstreamType && /mp2t|mpeg/i.test(upstreamType) ? upstreamType : "video/mp2t";
}

function upstreamHeaders(request, ref) {
  const h = {
    "User-Agent": UA,
    Accept: "*/*",
    "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8",
  };
  if (ref) {
    h.Referer = ref;
    try {
      h.Origin = new URL(ref).origin;
    } catch {
      /* ignore */
    }
  }
  const range = request.headers.get("Range");
  if (range) h.Range = range;
  return h;
}

async function handleProxy(request, url, workerOrigin) {
  const target = url.searchParams.get("url");
  const ref = url.searchParams.get("ref") || "";
  if (!target) return new Response("Missing url", { status: 400, headers: BASE_HEADERS });

  let t;
  try {
    t = new URL(target);
    if (t.protocol !== "http:" && t.protocol !== "https:") throw new Error("bad scheme");
  } catch {
    return new Response("Bad url", { status: 400, headers: BASE_HEADERS });
  }

  const up = await fetch(t.toString(), { headers: upstreamHeaders(request, ref) });
  if (!up.ok && up.status !== 206) {
    return new Response(`Upstream error: ${up.status}`, {
      status: up.status,
      headers: { ...BASE_HEADERS, "Cache-Control": "no-store" },
    });
  }

  const pathLower = t.pathname.toLowerCase();
  const ct = (up.headers.get("content-type") || "").toLowerCase();
  let isPlaylist = pathLower.endsWith(".m3u8") || ct.includes("mpegurl");
  let playlistText = null;
  let bodyStream = up.body;

  // Nhiều CDN trả sai Content-Type cho playlist (Kodi phải bật ignore_manifest_content_type)
  // -> nhìn vào nội dung: playlist luôn bắt đầu bằng "#EXTM3U".
  if (!isPlaylist && up.body && !request.headers.get("Range")) {
    const reader = up.body.getReader();
    const first = await reader.read();
    const head = first.value ? new TextDecoder().decode(first.value.subarray(0, 7)) : "";
    if (head === "#EXTM3U") {
      isPlaylist = true;
      const chunks = [first.value];
      for (;;) {
        const r = await reader.read();
        if (r.done) break;
        chunks.push(r.value);
      }
      playlistText = await new Blob(chunks).text();
    } else {
      bodyStream = new ReadableStream({
        start(c) {
          if (first.value) c.enqueue(first.value);
          if (first.done) c.close();
        },
        async pull(c) {
          const r = await reader.read();
          if (r.done) c.close();
          else c.enqueue(r.value);
        },
        cancel(reason) {
          return reader.cancel(reason);
        },
      });
    }
  }

  if (isPlaylist) {
    if (playlistText === null) playlistText = await up.text();
    const rewritten = rewritePlaylist(playlistText, up.url || t.toString(), workerOrigin, ref);
    return new Response(rewritten, {
      status: 200,
      headers: {
        ...BASE_HEADERS,
        "Content-Type": "application/vnd.apple.mpegurl",
        "Cache-Control": "no-cache",
      },
    });
  }

  const headers = new Headers(BASE_HEADERS);
  headers.set("Content-Type", segmentContentType(pathLower, ct));
  headers.set("Cache-Control", "max-age=3600");
  for (const k of ["content-length", "content-range", "accept-ranges"]) {
    const v = up.headers.get(k);
    if (v) headers.set(k, v);
  }
  return new Response(bodyStream, { status: up.status, headers });
}

// ----------------------------------------------------------------------------
// Debug:  /debug            -> kiểm tra gọi API vsmov từ Worker
//         /debug?url=...&ref=...  -> thử tải 1 URL (vd master.m3u8) từ Worker
// ----------------------------------------------------------------------------

async function handleDebug(request, url, workerOrigin) {
  const out = { version: ADDON_VERSION, worker: workerOrigin, time: new Date().toISOString() };
  try {
    const d = await apiGet("danh-sach/phim-le", { page: 1, limit: 1 });
    const it = (d.items || d.data?.items || [])[0];
    out.api = {
      ok: true,
      keys: Object.keys(d),
      sample: it && {
        slug: it.slug,
        type: it.type,
        tmdb: it.tmdb,
        poster_url: it.poster_url,
        thumb_url: it.thumb_url,
      },
    };
  } catch (e) {
    out.api = { ok: false, error: String(e) };
  }

  const test = url.searchParams.get("url");
  if (test) {
    try {
      const r = await fetch(test, { headers: upstreamHeaders(request, url.searchParams.get("ref") || "") });
      const body = await r.text();
      out.fetch = {
        status: r.status,
        contentType: r.headers.get("content-type"),
        head: body.slice(0, 400),
      };
    } catch (e) {
      out.fetch = { error: String(e) };
    }
  }
  return jsonResponse(out, { cache: "no-store" });
}

// ----------------------------------------------------------------------------
// Router
// ----------------------------------------------------------------------------

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") return new Response(null, { headers: BASE_HEADERS });

    const url = new URL(request.url);
    const path = url.pathname;
    const workerOrigin = url.origin; // tự lấy domain Worker, không hard-code nữa

    try {
      if (path === "/" || path === "/manifest.json") {
        return jsonResponse(manifest(), { cache: "no-cache" });
      }
      if (path === "/debug") return await handleDebug(request, url, workerOrigin);
      if (path === "/proxy") return await handleProxy(request, url, workerOrigin);

      // /catalog/{type}/{id}[/{extra}].json
      let m = path.match(/^\/catalog\/(movie|series)\/([^/]+)(?:\/(.+))?\.json$/);
      if (m) {
        const [, type, catalogId, extraRaw] = m;
        const extra = new URLSearchParams(extraRaw ? decodeURIComponent(extraRaw) : "");
        const metas = await handleCatalog(
          decodeURIComponent(catalogId),
          type,
          extra.get("search"),
          parseInt(extra.get("skip") || "0", 10) || 0
        );
        return jsonResponse({ metas });
      }

      // /meta/{type}/{id}.json
      m = path.match(/^\/meta\/(movie|series)\/(.+)\.json$/);
      if (m) {
        const meta = await handleMeta(m[1], decodeURIComponent(m[2]));
        return jsonResponse({ meta });
      }

      // /stream/{type}/{id}.json
      m = path.match(/^\/stream\/(movie|series)\/(.+)\.json$/);
      if (m) {
        const streams = await handleStream(m[1], decodeURIComponent(m[2]), workerOrigin);
        return jsonResponse({ streams }, { cache: "no-store" });
      }

      return jsonResponse({ error: "Not Found" }, { status: 404, cache: "no-store" });
    } catch (err) {
      // Không cache lỗi, để lần sau thử lại được
      return jsonResponse(
        { metas: [], streams: [], meta: null, error: String(err && err.message ? err.message : err) },
        { status: 500, cache: "no-store" }
      );
    }
  },
};
