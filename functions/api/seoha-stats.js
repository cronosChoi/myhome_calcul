// 서하의 계산기(/seoha) — 실시간 계산 기록 횟수(TODAY · TOTAL) 카운터 API
// Cloudflare Pages Function + Upstash Redis
//
// GET  /api/seoha-stats   공개 조회
//   → 200 { ok: true, date: "YYYY-MM-DD", today: N, total: N }  (키가 없으면 0)
// POST /api/seoha-stats   공개 증가 (1회)
//   → 200 { ok: true, date, today, total }
//   → 429 { ok: false, error }  같은 IP에서 분당 60회 초과
// OPTIONS → 204, 그 외 메서드 → 405
//
// Redis 키 (날짜는 Asia/Seoul 기준)
//   myhome:seoha:calc:total              전체 누적 횟수
//   myhome:seoha:calc:day:{YYYY-MM-DD}   그날 횟수 (EXPIRE 40일)
//   myhome:seoha:calc:rl:{ipHash}        요청 제한 카운터 (원본 IP는 저장하지 않음)
//   ※ 기존 시세(myhome:catalog)·hwanyeong·feedback·guestbook·board 키는 건드리지 않습니다.

const TOTAL_KEY = "myhome:seoha:calc:total";
const DAY_PREFIX = "myhome:seoha:calc:day:";
const RATE_PREFIX = "myhome:seoha:calc:rl:";

const DAY_TTL_SEC = 40 * 24 * 60 * 60; // 40일
const RATE_WINDOW_MS = 60 * 1000;       // 1분
const RATE_MAX = 60;                    // 분당 60회까지 증가

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
function empty(status = 200, extraHeaders = {}) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store", ...extraHeaders } });
}
function fail(status, error) {
  return json({ ok: false, error }, status);
}

function toInt(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

// Asia/Seoul 기준 YYYY-MM-DD
function kstDate(d = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(d);
  const get = t => (parts.find(p => p.type === t) || {}).value || "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function redisConfig(env) {
  const url = (env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL || env.STORAGE_KV_REST_API_URL || "").trim();
  const token = (env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN || env.STORAGE_KV_REST_API_TOKEN || "").trim();
  if (!url || !token) throw Error("Redis 환경변수 누락: " + [!url ? "KV_REST_API_URL" : "", !token ? "KV_REST_API_TOKEN" : ""].filter(Boolean).join(", "));
  if (!/^https:\/\//i.test(url)) throw Error("Redis REST 주소 형식 오류");
  return { url, token };
}

async function redis(cmd, env) {
  const { url, token } = redisConfig(env);
  const r = await fetch(url, { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(cmd) });
  if (!r.ok) throw Error("저장소 연결 실패");
  const d = await r.json();
  if (d.error) throw Error("저장소 오류");
  return d.result;
}

// Upstash REST 파이프라인: 명령 배열을 한 번에 보내고 결과 배열을 받습니다.
async function redisPipe(cmds, env) {
  const { url, token } = redisConfig(env);
  const r = await fetch(url, { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(cmds) });
  if (!r.ok) throw Error("저장소 연결 실패");
  const arr = await r.json();
  if (!Array.isArray(arr)) throw Error("저장소 오류");
  return arr.map(x => {
    if (x && x.error) throw Error("저장소 오류");
    return x ? x.result : null;
  });
}

async function ipHash(ip) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("seoha-calc:" + ip));
  return Array.from(new Uint8Array(buf)).slice(0, 12).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function handleGet(env) {
  const date = kstDate();
  const dayKey = DAY_PREFIX + date;
  const [totalRaw, todayRaw] = (await redis(["MGET", TOTAL_KEY, dayKey], env)) || [];
  return json({ ok: true, date, today: toInt(todayRaw), total: toInt(totalRaw) });
}

async function handlePost(request, env) {
  // ── 요청 제한 (IP 원본은 저장하지 않고 해시만 카운터로 씀)
  const ip = (request.headers.get("cf-connecting-ip") || "").trim();
  if (ip) {
    try {
      const rateKey = RATE_PREFIX + (await ipHash(ip));
      const n = Number(await redis(["INCR", rateKey], env)) || 0;
      if (n === 1) await redis(["PEXPIRE", rateKey, String(RATE_WINDOW_MS)], env);
      if (n > RATE_MAX) return fail(429, "요청이 너무 많아요. 잠시 후 다시 시도해 주세요.");
    } catch (e) {
      // 제한 카운터 오류가 집계를 막지는 않음
    }
  }

  const date = kstDate();
  const dayKey = DAY_PREFIX + date;

  let total, today;
  try {
    const res = await redisPipe([
      ["INCR", TOTAL_KEY],
      ["INCR", dayKey],
      ["EXPIRE", dayKey, String(DAY_TTL_SEC)],
    ], env);
    total = toInt(res[0]);
    today = toInt(res[1]);
  } catch (e) {
    // 파이프라인이 안 되면 순차 호출로 폴백
    total = toInt(await redis(["INCR", TOTAL_KEY], env));
    today = toInt(await redis(["INCR", dayKey], env));
    await redis(["EXPIRE", dayKey, String(DAY_TTL_SEC)], env);
  }

  return json({ ok: true, date, today, total });
}

export async function onRequest(context) {
  const { request, env } = context;
  const method = request.method;

  if (method === "OPTIONS") return empty(204, { Allow: "GET, POST, OPTIONS" });

  try {
    if (method === "GET") return await handleGet(env);
    if (method === "POST") return await handlePost(request, env);
    return empty(405, { Allow: "GET, POST, OPTIONS" });
  } catch (e) {
    return fail(500, "계산 기록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.");
  }
}
