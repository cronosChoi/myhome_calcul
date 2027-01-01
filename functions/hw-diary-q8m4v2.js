// 환영님 전용 미니 다이어리 — /hw-diary-q8m4v2 (Cloudflare Pages Function)
//
// 정적 HTML(hw-diary-q8m4v2.html)을 그대로 쓰되, <head> 의 링크 공유 미리보기 메타를
// 지금 공개 위젯(myhome:hwdiary:public)에 맞춰 동적으로 바꿔 응답한다.
//   · og:title / twitter:title / <title>      ← 공개 프로필 제목 + " · 놀러와! 마이홈"
//   · og:description / twitter:description    ← 공개 프로필 한마디(상태 메시지)
//   · og:image / twitter:image                ← https://myhome-calculator.pages.dev/api/hw-diary-og-image?v=<updatedAt ms>
//                                                 (ogImage 저장 전에는 ?v=default → 기본 미리보기 이미지)
//   · og:image:type                           ← 저장된 ogImage 의 mime (없으면 image/png)
//   · og:image:width / og:image:height / twitter:card 는 정적 HTML 값(1200×630 / summary_large_image) 그대로
//
// HTML 응답은 Cache-Control: no-store — 공개 저장 직후 링크 미리보기가 바로 새 og:image 주소를 보도록 한다.
// (?v=<updatedAt> 이 바뀌므로 이미지 자체는 오래 캐시돼도 안전)
const PUBLIC_KEY = "myhome:hwdiary:public";
const SITE_ORIGIN = "https://myhome-calculator.pages.dev";
const STATIC_HTML_PATH = "/hw-diary-q8m4v2.html";
const OG_IMAGE_API = SITE_ORIGIN + "/api/hw-diary-og-image";
const PAGE_URL = SITE_ORIGIN + "/hw-diary-q8m4v2";
const DEFAULT_TITLE = "환영이의 미니 다이어리";
const TITLE_SUFFIX = " · 놀러와! 마이홈";
const DEFAULT_DESC = "환영이의 미니 다이어리에 놀러와 주세요 ♡";
const OG_MIME = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp" };
const OG_DATA_RE = /^data:image\/(png|jpeg|webp);base64,/;

async function redis(cmd, env) {
  const url = (env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL || env.STORAGE_KV_REST_API_URL || "").trim();
  const token = (env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN || env.STORAGE_KV_REST_API_TOKEN || "").trim();
  if (!url || !token) throw Error("Redis 환경변수 누락");
  if (!/^https:\/\//i.test(url)) throw Error("Redis REST 주소 형식 오류");
  const r = await fetch(url, {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
  });
  if (!r.ok) throw Error("저장소 연결 실패");
  const d = await r.json();
  if (d.error) throw Error("저장소 오류");
  return d.result;
}

function cleanText(v, max) {
  if (typeof v !== "string") return "";
  return v.replace(/\s+/g, " ").trim().slice(0, max);
}

function ogMimeOf(dataUrl) {
  const s = String(dataUrl || "");
  if (s.length > 420000) return "";
  const m = OG_DATA_RE.exec(s);
  return m ? OG_MIME[m[1]] : "";
}

function cacheVersion(pub, customOg) {
  if (!customOg) return "default";
  const raw = pub && pub.updatedAt ? String(pub.updatedAt) : "";
  const ms = Date.parse(raw);
  if (Number.isFinite(ms) && ms > 0) return String(ms);
  // updatedAt 이 없거나 이상하면 값 자체를 안전한 문자만 남겨 버전으로
  const safe = raw.replace(/[^0-9A-Za-z]/g, "");
  return safe || "custom";
}

export async function onRequest(context) {
  const { request, env } = context;
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return new Response(JSON.stringify({ ok: false, error: "Method Not Allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json; charset=utf-8", Allow: "GET, HEAD", "Cache-Control": "no-store" },
    });
  }
  const url = new URL(request.url);

  // 1) 정적 HTML 가져오기 — Pages 정적 자산 바인딩(ASSETS)
  let assetRes = null;
  const assetUrl = new URL(STATIC_HTML_PATH, url.origin).toString();
  try {
    if (env && env.ASSETS && typeof env.ASSETS.fetch === "function") {
      assetRes = await env.ASSETS.fetch(new Request(assetUrl, { method: "GET" }));
    }
  } catch (e) { assetRes = null; }
  if (!assetRes || !assetRes.ok) {
    try { assetRes = await fetch(assetUrl, { cf: { cacheTtl: 0 } }); } catch (e) { assetRes = null; }
  }
  if (!assetRes || !assetRes.ok) {
    return new Response("<!DOCTYPE html><meta charset=\"utf-8\"><title>환영이의 미니 다이어리 · 놀러와! 마이홈</title><p>페이지를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.</p>", {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  // 2) 공개 위젯 읽기 (실패해도 기본값으로 페이지는 정상 동작)
  let pub = null;
  try {
    const raw = await redis(["GET", PUBLIC_KEY], env);
    if (raw) pub = JSON.parse(raw);
  } catch (e) { pub = null; }

  const title = cleanText(pub && pub.title, 40) || DEFAULT_TITLE;
  const desc = cleanText(pub && pub.status, 30) || DEFAULT_DESC;
  const fullTitle = title + TITLE_SUFFIX;
  const customOg = !!(pub && typeof pub.ogImage === "string" && ogMimeOf(pub.ogImage));
  const v = cacheVersion(pub, customOg);
  const ogImageUrl = OG_IMAGE_API + "?v=" + encodeURIComponent(v);
  const ogImageType = customOg ? ogMimeOf(pub.ogImage) : "image/png";

  const rewriter = new HTMLRewriter()
    .on("head > title", { element(el) { el.setInnerContent(fullTitle); } })
    .on('meta[name="description"]', { element(el) { el.setAttribute("content", desc); } })
    .on('meta[property="og:title"]', { element(el) { el.setAttribute("content", fullTitle); } })
    .on('meta[property="og:description"]', { element(el) { el.setAttribute("content", desc); } })
    .on('meta[property="og:url"]', { element(el) { el.setAttribute("content", PAGE_URL); } })
    .on('meta[property="og:image"]', { element(el) { el.setAttribute("content", ogImageUrl); } })
    .on('meta[property="og:image:type"]', { element(el) { el.setAttribute("content", ogImageType); } })
    .on('meta[name="twitter:title"]', { element(el) { el.setAttribute("content", fullTitle); } })
    .on('meta[name="twitter:description"]', { element(el) { el.setAttribute("content", desc); } })
    .on('meta[name="twitter:image"]', { element(el) { el.setAttribute("content", ogImageUrl); } });

  const headers = new Headers(assetRes.headers);
  headers.delete("content-length");
  headers.delete("etag");
  headers.delete("last-modified");
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  const transformed = rewriter.transform(new Response(assetRes.body, { status: 200, headers }));
  if (method === "HEAD") {
    return new Response(null, { status: transformed.status, headers: transformed.headers });
  }
  return transformed;
}
