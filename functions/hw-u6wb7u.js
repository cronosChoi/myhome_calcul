// 환영님 전용 계산기 페이지 — /hw-u6wb7u (Cloudflare Pages Function)
//
// 정적 HTML(hw-u6wb7u.html)을 그대로 쓰되, <head> 의 링크 공유 미리보기 메타를
// 지금 공개 프로필(myhome:hwanyeong:profile)에 맞춰 동적으로 바꿔 응답한다.
//   · og:title / twitter:title / <title>      ← 공개 프로필 제목 + " · 놀러와! 마이홈"
//   · og:description / twitter:description    ← 공개 프로필 한마디
//   · og:image / twitter:image                ← https://myhome-calculator.pages.dev/api/hw-og-image?v=<updatedAt ms>
//                                                 (ogImage 저장 전에는 ?v=default → 기본 미리보기 이미지)
//   · og:image:type                           ← 저장된 ogImage 의 mime (없으면 image/png)
//   · og:image:width / og:image:height / twitter:card 는 정적 HTML 값(1200×630 / summary_large_image) 그대로
//
// HTML 응답은 Cache-Control: no-store — 프로필을 저장한 직후 링크 미리보기가 바로 새 og:image 주소를 보도록 한다.
// (?v=<updatedAt> 이 바뀌므로 이미지 자체는 오래 캐시돼도 안전)
const PROFILE_KEY = "myhome:hwanyeong:profile";
const SITE_ORIGIN = "https://myhome-calculator.pages.dev";
const STATIC_HTML_PATH = "/hw-u6wb7u.html";
const OG_IMAGE_API = SITE_ORIGIN + "/api/hw-og-image";
const PAGE_URL = SITE_ORIGIN + "/hw-u6wb7u";
const DEFAULT_TITLE = "환영이꺼";
const TITLE_SUFFIX = " · 놀러와! 마이홈";
const DEFAULT_DESC = "환영이의 마이홈에 놀러와 주세요 ♡";
const OG_MIME = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp" };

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
  const m = /^data:image\/(png|jpeg|webp);base64,/.exec(String(dataUrl || ""));
  return m ? OG_MIME[m[1]] : "";
}

function cacheVersion(profile, customOg) {
  if (!customOg) return "default";
  const raw = profile && profile.updatedAt ? String(profile.updatedAt) : "";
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
    return new Response("<!DOCTYPE html><meta charset=\"utf-8\"><title>환영이꺼 · 놀러와! 마이홈</title><p>페이지를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.</p>", {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  // 2) 공개 프로필 읽기 (실패해도 기본값으로 페이지는 정상 동작)
  let profile = null;
  try {
    const raw = await redis(["GET", PROFILE_KEY], env);
    if (raw) profile = JSON.parse(raw);
  } catch (e) { profile = null; }

  const title = cleanText(profile && profile.title, 30) || DEFAULT_TITLE;
  const desc = cleanText(profile && profile.momdi, 30) || DEFAULT_DESC;
  const fullTitle = title + TITLE_SUFFIX;
  const customOg = !!(profile && typeof profile.ogImage === "string" && ogMimeOf(profile.ogImage));
  const v = cacheVersion(profile, customOg);
  const ogImageUrl = OG_IMAGE_API + "?v=" + encodeURIComponent(v);
  const ogImageType = customOg ? ogMimeOf(profile.ogImage) : "image/png";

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
