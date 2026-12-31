// 환영님 링크 공유 미리보기(og:image) 이미지 — /api/hw-og-image
//
// GET /api/hw-og-image[?v=<updatedAt ms>]  →  200  image/jpeg | image/png | image/webp  (1200×630)
//   · 공개 프로필(myhome:hwanyeong:profile)에 저장된 ogImage(data URL)가 있으면 그 이미지를 그대로 바이너리로 반환
//     (클라이언트가 제목 상단 아이콘 + 현재 테마색으로 합성한 1200×630 이미지 · 저장 시점의 updatedAt 으로 ?v= 캐시 버스팅)
//   · ogImage 가 없으면(아직 아이콘을 등록하지 않았거나 삭제한 경우) 기본 미리보기 /assets/hw-og-default.png 반환
//   · HTML(/hw-u6wb7u)의 <meta property="og:image"> 는 functions/hw-u6wb7u.js 가 이 주소(?v= 포함)로 바꿔 준다.
//
// 응답 헤더
//   Cache-Control : ?v=값이 있으면 하루(updatedAt 이 바뀌면 주소가 바뀌므로 안전), 기본값은 1시간, v 없으면 5분
//   X-Hw-Og-Source: custom | default  (지금 어떤 이미지가 나가는지 진단용)
const PROFILE_KEY = "myhome:hwanyeong:profile";
const DEFAULT_ASSET_PATH = "/assets/hw-og-default.png";
const MIME = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp" };
// ASSETS 조회까지 실패했을 때를 위한 최소한의 안전판(1×1 분홍 PNG) — 실제 배포에서는 쓰이지 않는다.
const FALLBACK_PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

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

function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// "data:image/jpeg;base64,...." → { mime, bytes }
function dataUrlToImage(dataUrl) {
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!m) return null;
  try {
    const bytes = base64ToBytes(m[2]);
    return bytes.length ? { mime: MIME[m[1]], bytes } : null;
  } catch (e) {
    return null;
  }
}

async function defaultImage(env, origin) {
  try {
    if (env && env.ASSETS && typeof env.ASSETS.fetch === "function") {
      const assetUrl = new URL(DEFAULT_ASSET_PATH, origin);
      const r = await env.ASSETS.fetch(new Request(assetUrl.toString(), { method: "GET" }));
      if (r && r.ok) {
        const buf = await r.arrayBuffer();
        const bytes = new Uint8Array(buf);
        if (bytes.length) return { mime: r.headers.get("content-type") || "image/png", bytes };
      }
    }
  } catch (e) { /* 아래 fallback 사용 */ }
  return { mime: "image/png", bytes: base64ToBytes(FALLBACK_PNG_B64) };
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
  const v = (url.searchParams.get("v") || "").trim();

  // 1) 공개 프로필의 ogImage 우선
  let image = null;
  let source = "default";
  try {
    const raw = await redis(["GET", PROFILE_KEY], env);
    if (raw) {
      let profile = null;
      try { profile = JSON.parse(raw); } catch (e) { profile = null; }
      if (profile && typeof profile.ogImage === "string") {
        const got = dataUrlToImage(profile.ogImage);
        if (got) { image = got; source = "custom"; }
      }
    }
  } catch (e) { /* Redis 오류 시 기본 이미지로 응답 */ }

  // 2) 없으면 정적 기본 미리보기
  if (!image) image = await defaultImage(env, url.origin);

  const cache = v
    ? (v === "default" ? "public, max-age=3600" : "public, max-age=86400")
    : "public, max-age=300";
  const headers = new Headers({
    "Content-Type": image.mime,
    "Content-Length": String(image.bytes.length),
    "Cache-Control": cache,
    "X-Content-Type-Options": "nosniff",
    "X-Hw-Og-Source": source,
  });
  if (method === "HEAD") return new Response(null, { status: 200, headers });
  return new Response(image.bytes, { status: 200, headers });
}
