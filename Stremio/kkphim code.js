// ============================================================================
// KKPhim Addon for Nuvio/Stremio - Cloudflare Worker
// API: phimapi.com | Web: kkphim.com
// Features: Ad Filter, Infinite Scroll (40 items), Configurable Catalogs (8 items)
// ============================================================================

const API_BASE = "https://phimapi.com";
const IMG_CDN = "https://phimimg.com";
const ADDON_ID = "org.hoang.kkphim";
const ADDON_VERSION = "1.2.0"; // Tăng version
const ADDON_NAME = "KKPHIM";
const LOGO = "https://phimapi.com/favicon.ico";

// ----------------------------------------------------------------------------
// Danh sách 8 Catalogs (Đúng thứ tự yêu cầu)
// ----------------------------------------------------------------------------
const ALL_CATALOGS = [
  { id: "phim-le", name: "KK Phim - Phim Lẻ", stremioType: "movie", path: "danh-sach/phim-le" },
  { id: "phim-bo", name: "KK Phim - Phim Bộ", stremioType: "series", path: "danh-sach/phim-bo" },
  { id: "viet-nam", name: "KK Phim - Việt Nam", stremioType: "movie", path: "quoc-gia/viet-nam" },
  { id: "han-quoc", name: "KK Phim - Hàn Quốc", stremioType: "movie", path: "quoc-gia/han-quoc" },
  { id: "trung-quoc", name: "KK Phim - Trung Quốc", stremioType: "movie", path: "quoc-gia/trung-quoc" },
  { id: "hong-kong", name: "KK Phim - Hồng Kông", stremioType: "movie", path: "quoc-gia/hong-kong" },
  { id: "kinh-di", name: "KK Phim - Kinh Dị", stremioType: "movie", path: "the-loai/kinh-di" },
  { id: "hinh-su", name: "KK Phim - Hình Sự", stremioType: "movie", path: "the-loai/hinh-su" }
];

// ----------------------------------------------------------------------------
// Genres (Dùng cho bộ lọc tìm kiếm nâng cao)
// ----------------------------------------------------------------------------
const GENRES = [
  { name: "Bí Ẩn", slug: "bi-an" }, { name: "Chiến Tranh", slug: "chien-tranh" },
  { name: "Chính Kịch", slug: "chinh-kich" }, { name: "Cổ Trang", slug: "co-trang" },
  { name: "Gia Đình", slug: "gia-dinh" }, { name: "Hài Hước", slug: "hai-huoc" },
  { name: "Hành Động", slug: "hanh-dong" }, { name: "Hình Sự", slug: "hinh-su" },
  { name: "Học Đường", slug: "hoc-duong" }, { name: "Khoa Học", slug: "khoa-hoc" },
  { name: "Kinh Dị", slug: "kinh-di" }, { name: "Kinh Điển", slug: "kinh-dien" },
  { name: "Lịch Sử", slug: "lich-su" }, { name: "Miền Tây", slug: "mien-tay" },
  { name: "Phim 18+", slug: "phim-18" }, { name: "Phim Ngắn", slug: "phim-ngan" },
  { name: "Phiêu Lưu", slug: "phieu-luu" }, { name: "Thần Thoại", slug: "than-thoai" },
  { name: "Thể Thao", slug: "the-thao" }, { name: "Trẻ Em", slug: "tre-em" },
  { name: "Tài Liệu", slug: "tai-lieu" }, { name: "Tâm Lý", slug: "tam-ly" },
  { name: "Tình Cảm", slug: "tinh-cam" }, { name: "Viễn Tưởng", slug: "vien-tuong" },
  { name: "Võ Thuật", slug: "vo-thuat" }, { name: "Âm Nhạc", slug: "am-nhac" },
];
const GENRE_SLUG_BY_NAME = Object.fromEntries(GENRES.map((g) => [g.name, g.slug]));

// ----------------------------------------------------------------------------
// CORS & Helpers
// ----------------------------------------------------------------------------
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

function json(data, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS, ...extraHeaders },
  });
}

function jsonNoCache(data) {
  return json(data, {
    "Cache-Control": "no-cache, no-store, must-revalidate",
    Pragma: "no-cache",
    Expires: "0",
  });
}

function notFound() {
  return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
}

function absImg(path) {
  if (!path) return "";
  if (path.startsWith("http://") || path.startsWith("https://")) return path;
  return `${IMG_CDN}/${path.replace(/^\/+/, "")}`;
}

async function fetchJSON(url) {
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      Referer: `${API_BASE}/`,
    },
  });
  if (!res.ok) throw new Error(`Fetch failed ${res.status}: ${url}`);
  return res.json();
}

// ----------------------------------------------------------------------------
// Manifest Builder (Hỗ trợ lọc danh mục)
// ----------------------------------------------------------------------------
function buildManifest(selectedCatalogIds = null) {
  let activeCatalogs = ALL_CATALOGS;
  if (selectedCatalogIds && Array.isArray(selectedCatalogIds) && selectedCatalogIds.length > 0) {
    activeCatalogs = ALL_CATALOGS.filter(c => selectedCatalogIds.includes(c.id));
  }

  return {
    id: ADDON_ID,
    version: ADDON_VERSION,
    name: ADDON_NAME,
    description: "Xem phim Vietsub/Thuyết Minh/Lồng Tiếng từ KKPHIM (phimapi.com)",
    logo: LOGO,
    resources: ["catalog", "meta", "stream"],
    types: ["movie", "series"],
    idPrefixes: ["kkphim:"],
    catalogs: activeCatalogs.map((c) => ({
      type: c.stremioType,
      id: `kkphim-${c.id}-${c.stremioType}`,
      name: c.name,
      extra: [
        { name: "search", isRequired: false },
        { name: "genre", isRequired: false, options: GENRES.map((g) => g.name) },
        { name: "skip", isRequired: false },
      ],
    })),
    behaviorHints: { 
      configurable: true, 
      configurationRequired: false 
    },
  };
}

// ----------------------------------------------------------------------------
// Catalog item preview & Handler
// ----------------------------------------------------------------------------
function itemToPreview(item, stremioType) {
  return {
    id: `kkphim:${item.slug}`,
    type: stremioType,
    name: item.name,
    poster: absImg(item.poster_url || item.thumb_url),
    posterShape: "poster",
    background: absImg(item.thumb_url || item.poster_url),
    releaseInfo: item.year ? String(item.year) : undefined,
    description: item.origin_name,
    genres: (item.category || []).map((c) => c.name),
  };
}

async function handleCatalog(catalogSlug, stremioType, searchParams) {
  const search = searchParams.get("search");
  const genreName = searchParams.get("genre");
  const genreSlug = genreName ? GENRE_SLUG_BY_NAME[genreName] : null;
  const skip = parseInt(searchParams.get("skip") || "0", 10);
  
  // Load 40 phim (2 trang API)
  const itemsPerPage = 20;
  const pagesToLoad = 2; 
  const totalItemsToReturn = itemsPerPage * pagesToLoad;
  const startPage = Math.floor(skip / itemsPerPage) + 1;
  
  const urls = [];
  for (let i = 0; i < pagesToLoad; i++) {
    const currentPage = startPage + i;
    let url;
    
    // Lấy path tương ứng từ ALL_CATALOGS
    const catalogConfig = ALL_CATALOGS.find(c => c.id === catalogSlug);
    const basePath = catalogConfig ? catalogConfig.path : "danh-sach/phim-le";

    if (search) {
      url = `${API_BASE}/v1/api/tim-kiem?keyword=${encodeURIComponent(search)}&page=${currentPage}&limit=${itemsPerPage}`;
      if (genreSlug) url += `&category=${genreSlug}`;
    } else if (genreSlug) {
      url = `${API_BASE}/v1/api/the-loai/${genreSlug}?page=${currentPage}&limit=${itemsPerPage}`;
    } else {
      url = `${API_BASE}/v1/api/${basePath}?page=${currentPage}&limit=${itemsPerPage}`;
    }
    urls.push(url);
  }

  try {
    const responses = await Promise.all(urls.map(u => fetchJSON(u)));
    let allItems = [];
    for (const data of responses) {
      const pageItems = data?.data?.items || [];
      allItems = allItems.concat(pageItems);
    }

    let items = allItems.map((it) => itemToPreview(it, stremioType));
    const offset = skip % itemsPerPage;
    items = items.slice(offset, offset + totalItemsToReturn);

    return json({ metas: items });
  } catch (e) {
    return json({ metas: [], error: String(e) });
  }
}

// ----------------------------------------------------------------------------
// Meta handler
// ----------------------------------------------------------------------------
async function handleMeta(slug) {
  const data = await fetchJSON(`${API_BASE}/phim/${slug}`);
  if (!data?.status || !data.movie) return notFound();

  const movie = data.movie;
  const episodesRaw = data.episodes || [];
  const isSeries = movie.type === "series" || episodesRaw.some((s) => (s.server_data || []).length > 1);

  const meta = {
    id: `kkphim:${slug}`,
    type: isSeries ? "series" : "movie",
    name: movie.name,
    poster: absImg(movie.poster_url || movie.thumb_url),
    background: absImg(movie.thumb_url || movie.poster_url),
    description: (movie.content || "").replace(/<[^>]+>/g, ""),
    releaseInfo: movie.year ? String(movie.year) : undefined,
    imdbRating: movie.imdb?.vote_average || undefined,
    genres: (movie.category || []).map((c) => c.name),
    country: (movie.country || []).map((c) => c.name).join(", "),
    runtime: movie.time,
    cast: movie.actor || [],
    director: (movie.director || []).filter((d) => d && d !== "Đang cập nhật"),
  };

  if (isSeries) {
    const firstServer = episodesRaw[0];
    const epCount = firstServer ? firstServer.server_data.length : 0;
    meta.videos = Array.from({ length: epCount }, (_, i) => ({
      id: `kkphim:${slug}:1:${i + 1}`,
      title: firstServer.server_data[i]?.name || `Tập ${i + 1}`,
      season: 1,
      episode: i + 1,
      released: data.movie.created?.time || undefined,
    }));
  }

  return json({ meta });
}

// ----------------------------------------------------------------------------
// Stream handler
// ----------------------------------------------------------------------------
async function resolveStreamUrl(entry) {
  if (entry.link_m3u8) return entry.link_m3u8;
  return extractM3u8FromEmbed(entry.link_embed);
}

async function handleStream(slug, season, episode, request) {
  const data = await fetchJSON(`${API_BASE}/phim/${slug}`);
  if (!data?.status || !data.episodes) return json({ streams: [] });

  const epIndex = episode ? episode - 1 : 0;
  const streams = [];

  for (const server of data.episodes) {
    const entry = server.server_data?.[epIndex];
    if (!entry) continue;

    const m3u8 = await resolveStreamUrl(entry);
    if (!m3u8) continue;

    const host = request.headers.get('host') || 'localhost';
    const protocol = host.includes('localhost') ? 'http' : 'https';
    const proxyUrl = `${protocol}://${host}/proxy.m3u8?url=${encodeURIComponent(m3u8)}`;

    streams.push({
      name: "KKPHIM",
      title: `${server.server_name}${entry.filename ? " - " + entry.filename : ""}`,
      url: proxyUrl,
      behaviorHints: {
        notWebReady: false,
        bingeGroup: `kkphim-${slug}`,
      },
    });
  }

  return json({ streams });
}

// ----------------------------------------------------------------------------
// M3U8 Proxy & Ad Filter
// ----------------------------------------------------------------------------
async function proxyAndFilterM3u8(m3u8Url, request) {
  try {
    const res = await fetch(m3u8Url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        Referer: new URL(m3u8Url).origin
      }
    });
    if (!res.ok) throw new Error("Fetch M3U8 failed");
    
    let content = await res.text();
    
    if (content.includes("#EXT-X-STREAM-INF")) {
        const lines = content.split('\n');
        let bestUrl = null;
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].includes("#EXT-X-STREAM-INF")) {
                bestUrl = lines[i + 1].trim();
                break;
            }
        }
        if (bestUrl) {
           if (!bestUrl.startsWith("http")) {
               const baseUrl = new URL(m3u8Url);
               const baseDir = baseUrl.href.substring(0, baseUrl.href.lastIndexOf("/") + 1);
               bestUrl = baseDir + bestUrl;
           }
           return proxyAndFilterM3u8(bestUrl, request);
        }
    }

    const lines = content.split('\n');
    let filteredLines = [];
    let skipNext = false;

    for (let i = 0; i < lines.length; i++) {
      let line = lines[i].trim();
      if (!line) continue;

      if (line.startsWith('#EXTINF:')) {
        let duration = parseFloat(line.split(':')[1].split(',')[0]);
        let nextLine = lines[i + 1] ? lines[i + 1].trim() : '';

        if (duration < 2.0 || nextLine.includes('convertv9') || nextLine.includes('/v9/')) {
          skipNext = true; 
          continue;
        } else {
          skipNext = false;
        }
      }

      if (skipNext && !line.startsWith('#')) {
        skipNext = false;
        continue;
      }

      if (line === '#EXT-X-DISCONTINUITY' && filteredLines.length > 0 && filteredLines[filteredLines.length - 1] === '#EXT-X-DISCONTINUITY') {
        continue;
      }

      if (!line.startsWith('#') && !line.startsWith('http')) {
          const baseUrl = new URL(m3u8Url);
          const baseDir = baseUrl.href.substring(0, baseUrl.href.lastIndexOf("/") + 1);
          line = baseDir + line;
      }

      filteredLines.push(line);
    }

    return new Response(filteredLines.join('\n'), {
      headers: {
        "Content-Type": "application/vnd.apple.mpegurl",
        "Access-Control-Allow-Origin": "*"
      }
    });

  } catch (error) {
    return fetch(m3u8Url); 
  }
}

// ----------------------------------------------------------------------------
// Router
// ----------------------------------------------------------------------------
async function router(request) {
  const url = new URL(request.url);
  const path = decodeURIComponent(url.pathname);

  if (request.method === "OPTIONS") {
    return new Response(null, { headers: CORS_HEADERS });
  }

  // === TRANG CẤU HÌNH (CONFIGURE) ===
  if (path === "/configure") {
    const checkboxes = ALL_CATALOGS.map(c => `
      <label style="display: flex; align-items: center; margin-bottom: 12px; cursor: pointer;">
        <input type="checkbox" name="catalog" value="${c.id}" checked style="margin-right: 10px; width: 18px; height: 18px;">
        <span style="font-size: 16px;">${c.name}</span>
      </label>
    `).join('');

    const html = `
      <!DOCTYPE html>
      <html lang="vi">
      <head>
          <meta charset="UTF-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Cấu hình KKPhim Addon</title>
          <style>
              body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; background: #121212; color: #fff; padding: 20px; max-width: 500px; margin: auto; }
              h1 { text-align: center; color: #ff9800; }
              .container { background: #1e1e1e; padding: 20px; border-radius: 12px; box-shadow: 0 4px 12px rgba(0,0,0,0.5); }
              button { width: 100%; padding: 14px; background: #ff9800; color: #000; border: none; border-radius: 8px; font-size: 16px; font-weight: bold; cursor: pointer; margin-top: 20px; transition: 0.2s; }
              button:hover { background: #e68a00; }
              #result { margin-top: 20px; padding: 15px; background: #2a2a2a; border-left: 4px solid #4caf50; border-radius: 4px; display: none; word-break: break-all; }
              a { color: #64b5f6; text-decoration: none; }
              a:hover { text-decoration: underline; }
          </style>
      </head>
      <body>
          <div class="container">
              <h1>⚙️ Cấu hình Danh mục</h1>
              <p style="color: #aaa; font-size: 14px; margin-bottom: 20px;">Chọn các danh mục bạn muốn hiển thị trên màn hình chính của Stremio.</p>
              <form id="configForm">
                  ${checkboxes}
                  <button type="submit">Tạo Link Cài Đặt</button>
              </form>
              <div id="result">
                  <p style="margin-top: 0; font-weight: bold; color: #4caf50;">✅ Link cài đặt của bạn:</p>
                  <a id="installLink" href="#" target="_blank"></a>
                  <p style="font-size: 12px; color: #aaa; margin-bottom: 0; margin-top: 10px;">Copy link trên và dán vào ô "Addon Repository" trong Stremio.</p>
              </div>
          </div>
          <script>
              document.getElementById('configForm').addEventListener('submit', function(e) {
                  e.preventDefault();
                  const selected = Array.from(document.querySelectorAll('input[name="catalog"]:checked')).map(cb => cb.value);
                  if (selected.length === 0) {
                      alert("Vui lòng chọn ít nhất 1 danh mục!");
                      return;
                  }
                  const baseUrl = window.location.origin;
                  const newManifestUrl = baseUrl + '/manifest.json?catalogs=' + selected.join(',');
                  
                  const resultDiv = document.getElementById('result');
                  const linkEl = document.getElementById('installLink');
                  resultDiv.style.display = 'block';
                  linkEl.href = newManifestUrl;
                  linkEl.textContent = newManifestUrl;
              });
          </script>
      </body>
      </html>
    `;
    return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  }

  // === PROXY M3U8 ===
  if (path === "/proxy.m3u8") {
    const m3u8Url = url.searchParams.get("url");
    if (!m3u8Url) return notFound();
    return await proxyAndFilterM3u8(m3u8Url, request);
  }

  // === TRANG CHỦ ===
  if (path === "/" || path === "") {
    return new Response(
      `<h1>${ADDON_NAME} Stremio Addon</h1>
       <p>Cài đặt: <a href="${url.origin}/manifest.json">${url.origin}/manifest.json</a></p>
       <p>Cấu hình danh mục: <a href="${url.origin}/configure">${url.origin}/configure</a></p>`,
      { headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }

  // === MANIFEST ===
  if (path === "/manifest.json") {
    const urlParams = new URLSearchParams(url.search);
    const catalogsParam = urlParams.get('catalogs');
    const selectedCatalogs = catalogsParam ? catalogsParam.split(',') : null;
    return jsonNoCache(buildManifest(selectedCatalogs));
  }

  // === DEBUG ===
  if (path === "/debug") {
    return jsonNoCache({
      version: ADDON_VERSION,
      catalogs: buildManifest().catalogs,
      timestamp: new Date().toISOString(),
    });
  }

  // === CATALOG ===
  let m = path.match(/^\/catalog\/(movie|series)\/(.+)\.json$/);
  if (m) {
    const stremioType = m[1];
    const rawId = m[2];
    const slashIdx = rawId.indexOf("/");
    const catalogId = slashIdx === -1 ? rawId : rawId.slice(0, slashIdx);
    const extraPath = slashIdx === -1 ? "" : rawId.slice(slashIdx + 1);
    const prefix = "kkphim-";
    const suffix = `-${stremioType}`;

    if (catalogId.startsWith(prefix) && catalogId.endsWith(suffix)) {
      const catalogSlug = catalogId.slice(prefix.length, catalogId.length - suffix.length);
      const params = new URLSearchParams(url.search);
      if (extraPath) {
        for (const pair of extraPath.split("&")) {
          const [k, v] = pair.split("=");
          if (k) params.set(k, v ? decodeURIComponent(v) : "");
        }
      }
      try {
        return await handleCatalog(catalogSlug, stremioType, params);
      } catch (e) {
        return json({ metas: [], error: String(e) });
      }
    }
  }

  // === META ===
  m = path.match(/^\/meta\/(movie|series)\/kkphim:([^/]+)\.json$/);
  if (m) {
    try {
      return await handleMeta(m[2]);
    } catch (e) {
      return json({ meta: null, error: String(e) });
    }
  }

  // === STREAM ===
  m = path.match(/^\/stream\/(movie|series)\/kkphim:([^/:]+)(?::(\d+):(\d+))?\.json$/);
  if (m) {
    const slug = m[2];
    const episode = m[4];
    try {
      return await handleStream(slug, 1, episode ? parseInt(episode, 10) : undefined, request);
    } catch (e) {
      return json({ streams: [], error: String(e) });
    }
  }

  return notFound();
}

// ----------------------------------------------------------------------------
// Export
// ----------------------------------------------------------------------------
export default {
  async fetch(request) {
    try {
      return await router(request);
    } catch (e) {
      return json({ error: String(e) }, {});
    }
  },
};