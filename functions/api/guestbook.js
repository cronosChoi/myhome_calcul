// 환영님 미니홈피(/hwanyeong) 💌 방명록 API (Cloudflare Pages Function + Upstash Redis)
//
// GET    /api/guestbook?limit=50   공개 조회 (최신순 · 공개 정보만)
//   → 200 { ok: true, total: N, count: n, items: [{ id, nickname, message, created, ts }] }
//
// POST   /api/guestbook            공개 작성 (인증 불필요)
//   body(JSON): { nickname: "필수(≤24)", message: "필수(≤200)" }
//   → 201 { ok: true, item: { id, nickname, message, created, ts } }
//   · 서버는 입력을 plain text 그대로 저장한다(줄바꿈 \n 은 그대로 보존). 화면 표시는 프런트에서 textContent 로만 한다(HTML 해석 없음).
//   · 스팸 방어: 같은 내용 연속 중복 차단 · IP 해시 기준 분당 요청 제한 · 전체 보관 상한(오래된 글부터 정리)
//
// DELETE /api/guestbook?id={id}    환영님 편집 코드(비밀번호) 또는 ADMIN_PASSWORD 인증 필요
//   · 편집 코드는 Redis myhome:hwanyeong:pin 의 해시(v1:<salt>:<sha256 hex>)로 검증하고, 키가 없으면 기본 코드 0918
//     (hwanyeong.js 의 ?action=change-pin 으로 바꾼 새 코드가 방명록 관리자 삭제에도 바로 적용된다)
//   body(JSON): { id, password }  또는 헤더 Authorization: Bearer <pw>
//   → 200 { ok: true, deleted: id, removedIndex: n } / 401 인증 실패 / 404 없음
//
// Redis 키 구조
//   myhome:hwanyeong:guestbook:ids            최신순 ID 목록 (LPUSH → index 0 이 가장 최신)
//   myhome:hwanyeong:guestbook:item:{id}      방명록 JSON { id, nickname, message, created, ts }
//   myhome:hwanyeong:guestbook:rl:{ipHash}    작성 요청 제한 카운터 (원본 IP 는 저장하지 않음)
//
// 환경변수: KV_REST_API_URL / KV_REST_API_TOKEN (또는 UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN),
//           ADMIN_PASSWORD (관리자 인증, /api/feedback·/api/market 과 동일 · 있으면 함께 허용)

const IDS_KEY = "myhome:hwanyeong:guestbook:ids";
const ITEM_PREFIX = "myhome:hwanyeong:guestbook:item:";
const RATE_PREFIX = "myhome:hwanyeong:guestbook:rl:";

const PIN_KEY = "myhome:hwanyeong:pin";           // hwanyeong.js 와 같은 편집 코드 해시 키 (v1:<salt>:<sha256 hex>)
const DEFAULT_PIN = "0918";                        // Redis 키 myhome:hwanyeong:pin 이 없을 때의 기본 편집 코드
const MAX_BODY_BYTES = 8 * 1024;                  // POST 본문 상한 8KB
const MAX_NICK_LEN = 24;
const MAX_MESSAGE_LEN = 200;
const LIST_LIMIT_DEFAULT = 50;
const LIST_LIMIT_MAX = 100;
const MAX_KEEP = 300;                              // 보관 상한 — 넘으면 가장 오래된 글부터 정리
const DUPLICATE_WINDOW_MS = 120 * 1000;           // 같은 내용 연속 중복으로 보는 시간 창
const RATE_WINDOW_MS = 60 * 1000;                  // 요청 제한 창
const RATE_MAX_PER_WINDOW = 12;                    // 한 창 안에서 한 IP 가 남길 수 있는 최대 글 수 (일반 사용자는 충분)
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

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

async function redis(cmd, env) {
  const url = (env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL || env.STORAGE_KV_REST_API_URL || "").trim();
  const token = (env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN || env.STORAGE_KV_REST_API_TOKEN || "").trim();
  if (!url || !token) throw Error("Redis 환경변수 누락: " + [!url ? "KV_REST_API_URL" : "", !token ? "KV_REST_API_TOKEN" : ""].filter(Boolean).join(", "));
  if (!/^https:\/\//i.test(url)) throw Error("Redis REST 주소 형식 오류");
  const r = await fetch(url, { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(cmd) });
  if (!r.ok) throw Error("저장소 연결 실패");
  const d = await r.json();
  if (d.error) throw Error("저장소 오류");
  return d.result;
}

function cleanLine(v, max) {
  // 제어문자 제거 · 줄바꿈/연속 공백을 한 칸으로 · 앞뒤 공백 제거 · 길이 제한 (닉네임 같은 한 줄 입력용)
  return String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
// 방명록 내용: 줄바꿈(\n)을 살린다. \r\n/\r → \n, 탭 → 공백, 제어문자 제거,
// 줄 끝 공백 정리, 3줄 이상 연속 빈 줄은 2줄까지로만 부드럽게 줄임, 앞뒤 공백 제거, 길이 제한.
function cleanGuestMessage(v, max) {
  let s = String(v == null ? "" : v)
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
  s = s.split("\n").map((line) => line.replace(/[ ]+$/g, "")).join("\n");
  s = s.replace(/\n{3,}/g, "\n\n").replace(/^\n+/g, "").replace(/\n+$/g, "").trim();
  if (!s) return "";
  s = s.slice(0, max).replace(/[ \n]+$/g, "");
  return s;
}
function makeId(ts) {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const rand = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return ts + "_" + rand;
}
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ab = new TextEncoder().encode(a), bb = new TextEncoder().encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}
function publicItem(item) {
  return {
    id: String(item.id || ""),
    nickname: String(item.nickname || ""),
    message: String(item.message || ""),
    created: String(item.created || ""),
    ts: Number(item.ts) || 0,
  };
}
function bearerToken(request) {
  const h = request.headers.get("authorization") || "";
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : "";
}
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}
// 환영님 편집 코드 검증 — hwanyeong.js 와 같은 형식(v1:<salt>:<sha256 hex>), 키가 없으면 기본 코드 0918
async function isHwPin(candidate, env) {
  const pw = typeof candidate === "string" ? candidate.trim() : "";
  if (!pw) return false;
  const raw = await redis(["GET", PIN_KEY], env);
  if (raw == null || raw === "") return safeEqual(pw, DEFAULT_PIN);
  const m = /^v1:([0-9a-f]{16,64}):([0-9a-f]{64})$/.exec(String(raw).trim());
  if (!m) return false; // 저장 값이 깨졌으면 통과시키지 않는다
  const h = await sha256Hex(m[1] + ":" + pw);
  return safeEqual(h, m[2]);
}
async function isAllowedPassword(candidate, env) {
  const pw = typeof candidate === "string" ? candidate.trim() : "";
  if (!pw) return false;
  try { if (await isHwPin(pw, env)) return true; } catch (e) { /* 저장소 조회 실패 시에도 관리자 암호는 허용 */ }
  const adminPw = (env.ADMIN_PASSWORD || "").trim();
  return !!adminPw && safeEqual(pw, adminPw);
}
async function ipHash(ip) {
  const data = new TextEncoder().encode("guestbook:" + ip);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf)).slice(0, 12).map(b => b.toString(16).padStart(2, "0")).join("");
}

export async function onRequest(context) {
  const { request, env } = context;
  const method = request.method;
  const url = new URL(request.url);

  if (method === "OPTIONS") return empty(204, { Allow: "GET, POST, DELETE, OPTIONS" });

  try {
    if (method === "GET") return await handleGet(url, env);
    if (method === "POST") return await handlePost(request, env);
    if (method === "DELETE") return await handleDelete(request, url, env);
    return empty(405, { Allow: "GET, POST, DELETE, OPTIONS" });
  } catch (e) {
    return fail(500, "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.");
  }
}

async function handleGet(url, env) {
  const limitRaw = Number(url.searchParams.get("limit"));
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(LIST_LIMIT_MAX, Math.floor(limitRaw)) : LIST_LIMIT_DEFAULT;

  const total = Number(await redis(["LLEN", IDS_KEY], env)) || 0;
  if (!total) return json({ ok: true, total: 0, count: 0, items: [] });

  const ids = (await redis(["LRANGE", IDS_KEY, "0", String(limit - 1)], env)) || [];
  if (!ids.length) return json({ ok: true, total, count: 0, items: [] });

  const raws = (await redis(["MGET", ...ids.map(x => ITEM_PREFIX + x)], env)) || [];
  const items = [];
  for (let i = 0; i < ids.length; i++) {
    const raw = raws[i];
    if (!raw) continue; // 삭제된 글 등 — 건너뜀
    let item = null;
    try { item = JSON.parse(raw); } catch (e) { continue; }
    if (!item || typeof item !== "object") continue;
    items.push(publicItem(item)); // 공개 필드만 내려보냄
  }
  return json({ ok: true, total, count: items.length, items });
}

async function handlePost(request, env) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return fail(413, "요청이 너무 커요.");
  let raw = "";
  try { raw = await request.text(); } catch (e) { return fail(400, "요청을 읽지 못했습니다."); }
  const bytes = new TextEncoder().encode(raw).length;
  if (bytes > MAX_BODY_BYTES) return fail(413, "요청이 너무 커요.");

  let body = null;
  try { body = JSON.parse(raw); } catch (e) { return fail(400, "요청 형식이 올바르지 않습니다."); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail(400, "요청 형식이 올바르지 않습니다.");

  const nickname = cleanLine(body.nickname != null ? body.nickname : body["닉네임"], MAX_NICK_LEN);
  if (!nickname) return fail(400, "닉네임을 입력해 주세요.");

  const message = cleanGuestMessage(body.message != null ? body.message : body["내용"], MAX_MESSAGE_LEN);
  if (!message) return fail(400, "방명록 내용을 입력해 주세요.");

  const now = new Date();
  const ts = now.getTime();

  // ── 요청 제한 (IP 원본은 저장하지 않고 해시만 카운터에 씀)
  const ip = (request.headers.get("cf-connecting-ip") || "").trim();
  let rateKey = "";
  if (ip) {
    try {
      rateKey = RATE_PREFIX + (await ipHash(ip));
      const n = Number(await redis(["INCR", rateKey], env)) || 0;
      if (n === 1) await redis(["PEXPIRE", rateKey, String(RATE_WINDOW_MS)], env);
      if (n > RATE_MAX_PER_WINDOW) return fail(429, "방명록을 너무 자주 남기고 있어요. 잠시 후 다시 남겨 주세요.");
    } catch (e) {
      rateKey = ""; // 제한 카운터 오류가 글 작성을 막지는 않음
    }
  }

  // ── 같은 내용 연속 중복 방어 (최근 글 5개 안에서 2분 이내 동일 닉네임·내용)
  try {
    const recentIds = (await redis(["LRANGE", IDS_KEY, "0", "4"], env)) || [];
    if (recentIds.length) {
      const recentRaw = (await redis(["MGET", ...recentIds.map(x => ITEM_PREFIX + x)], env)) || [];
      for (const r of recentRaw) {
        if (!r) continue;
        let it = null;
        try { it = JSON.parse(r); } catch (e) { continue; }
        if (!it || typeof it !== "object") continue;
        const sameText = String(it.nickname || "") === nickname && String(it.message || "") === message;
        const within = Math.abs(ts - (Number(it.ts) || 0)) <= DUPLICATE_WINDOW_MS;
        if (sameText && within) return fail(429, "방금 같은 방명록을 남겼어요. 잠시 후 다시 남겨 주세요.");
      }
    }
  } catch (e) { /* 중복 확인 실패는 작성을 막지 않음 */ }

  const id = makeId(ts);
  const created = now.toISOString();
  const item = { id, nickname, message, created, ts };

  try {
    await redis(["SET", ITEM_PREFIX + id, JSON.stringify(item)], env);
    await redis(["LPUSH", IDS_KEY, id], env);
    // 보관 상한: 넘친 오래된 글 정리
    const len = Number(await redis(["LLEN", IDS_KEY], env)) || 0;
    if (len > MAX_KEEP) {
      const oldIds = (await redis(["LRANGE", IDS_KEY, String(MAX_KEEP), "-1"], env)) || [];
      if (oldIds.length) await redis(["DEL", ...oldIds.map(x => ITEM_PREFIX + x)], env);
      await redis(["LTRIM", IDS_KEY, "0", String(MAX_KEEP - 1)], env);
    }
    return json({ ok: true, item }, 201);
  } catch (e) {
    try {
      await redis(["DEL", ITEM_PREFIX + id], env);
      await redis(["LREM", IDS_KEY, "0", id], env);
    } catch (_) {}
    throw e;
  }
}

async function handleDelete(request, url, env) {
  // body 는 { id, password } — 없거나 잘못돼도 헤더/쿼리 인증은 가능
  let body = null;
  try {
    const raw = await request.text();
    if (raw) body = JSON.parse(raw);
  } catch (e) { body = null; }
  if (body && (typeof body !== "object" || Array.isArray(body))) body = null;

  // 1) 인증 먼저 — 환영님 편집 코드(Redis 해시, 없으면 0918) 또는 ADMIN_PASSWORD
  const candidate = bearerToken(request) || (body && body.password != null ? String(body.password).trim() : "");
  if (!(await isAllowedPassword(candidate, env))) return fail(401, "암호가 맞지 않습니다.");

  // 2) 대상 ID
  let id = (url.searchParams.get("id") || "").trim();
  if (!id && body && body.id != null) id = String(body.id).trim();
  if (!ID_RE.test(id)) return fail(400, "방명록 ID가 필요합니다.");

  const raw = await redis(["GET", ITEM_PREFIX + id], env);
  if (!raw) return fail(404, "방명록을 찾을 수 없습니다.");

  await redis(["DEL", ITEM_PREFIX + id], env);
  const removed = Number(await redis(["LREM", IDS_KEY, "0", id], env)) || 0;
  return json({ ok: true, deleted: id, removedIndex: removed });
}
