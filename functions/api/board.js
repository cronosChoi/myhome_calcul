// 마이홈 계산기 품목 교환 게시판 API (Cloudflare Pages Function + Upstash Redis)
//
// GET    /api/board?status=open|reserved|done|all&limit=100
//   공개 조회(인증 없음 · 최신순). pinHash 등 비밀 정보는 응답에 절대 포함하지 않는다.
//   · status=open      완료되지 않은 글(모집 중 open + 진행 중 reserved)
//   · status=reserved  진행 중인 글만
//   · status=done      완료된 글만
//   · status=all(기본) 전체
//   → 200 { ok: true, total, count, items: [{ id, created, ts, nickname, priceBasis, rateMode, ratePercent, offers, wants, note, status, updated }] }
//
// POST   /api/board               공개 등록 (인증 없음)
//   body(JSON): {
//     nickname:    "필수(≤24)",
//     priceBasis:  "normal" | "high"            (표준가 / 상한가),
//     rateMode:    "even" | "plus" | "minus"    (정가 / 이익 허용 / 손해 허용),
//     ratePercent: 숫자 (-50~50, 허용 비율),
//     offers:      [{ name, qty }] (제공 품목, 1~10종),
//     wants:       [{ name, qty }] (희망 품목, 1~10종),
//     note:        "선택(≤200)",
//     pin:         "필수 · 글 관리용 암호(4자리 이상, 평문 저장 안 함 — SHA-256 해시로만 저장)"
//   }
//   → 201 { ok: true, item: { ...공개 필드 } }
//   · 서버는 입력을 plain text 그대로 저장한다. 화면 표시는 프런트에서 textContent 로만 한다(HTML 해석 없음).
//   · 스팸 방어: 같은 글 연속 중복 차단 · IP 해시 기준 분당 요청 제한 · 전체 보관 상한(오래된 글부터 정리)
//
// PATCH  /api/board               교환 상태 변경 (open ↔ reserved ↔ done)
//   body(JSON): { id, status: "open" | "reserved" | "done", pin?: "작성자 암호" }
//   · 인증: 작성자 pin 또는 관리자 ADMIN_PASSWORD(Authorization: Bearer <ADMIN_PASSWORD>) 일치 필수. 불일치/누락 401.
//   → 200 { ok: true, item: { ...공개 필드 } }
//
// DELETE /api/board?id={id}       게시글 삭제
//   · 인증: 작성자 pin(body { pin } / ?pin= / Authorization: Bearer <pin>) 또는 관리자 ADMIN_PASSWORD.
//     불일치/누락 401, 없는 글 404.
//   → 200 { ok: true, deleted: id, removedIndex: n }
//
// Redis 키 구조
//   myhome:board:ids              최신순 ID 목록 (LPUSH → index 0 이 가장 최신)
//   myhome:board:item:{id}        게시글 JSON (pinHash 포함 — 공개 응답에서 제외)
//   myhome:board:rl:{ipHash}      작성 요청 제한 카운터 (원본 IP 는 저장하지 않음)
//
// 환경변수: KV_REST_API_URL / KV_REST_API_TOKEN (또는 UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN),
//           ADMIN_PASSWORD (관리자 인증, /api/market·/api/feedback 과 동일 · 있으면 함께 허용)

const IDS_KEY = "myhome:board:ids";
const ITEM_PREFIX = "myhome:board:item:";
const RATE_PREFIX = "myhome:board:rl:";

// ── 임시 잠금 스위치 ───────────────────────────────────────────────
// true 이면 모든 쓰기(POST/PATCH/DELETE/PUT)를 503으로 차단한다.
// 기존 Redis 데이터(myhome:board:*)는 삭제·수정하지 않으며 GET 조회만 그대로 유지한다.
// 게시판을 다시 열 때는 board.html 의 BOARD_LOCKED 와 이 값을 함께 false 로 바꾼다.
const BOARD_LOCKED = true;
const BOARD_LOCKED_ERROR = "품목 교환 게시판은 현재 임시 잠금 상태예요.";

const MAX_BODY_BYTES = 16 * 1024;       // POST 본문 상한 16KB
const MAX_NICK_LEN = 24;
const MAX_NAME_LEN = 32;
const MAX_NOTE_LEN = 200;
const MAX_ITEM_KINDS = 10;               // 제공/희망 각각 최대 10종
const MAX_QTY = 999999;
const MAX_RATE_PERCENT = 50;             // 허용 비율 절댓값 상한(%)
const MIN_PIN_LEN = 4;
const MAX_PIN_LEN = 32;
const LIST_LIMIT_DEFAULT = 100;
const LIST_LIMIT_MAX = 200;
const MAX_KEEP = 500;                    // 보관 상한 — 넘으면 가장 오래된 글부터 정리
const RATE_WINDOW_MS = 60 * 1000;        // 요청 제한 창
const RATE_MAX_PER_WINDOW = 10;          // 한 창 안에서 한 IP 가 등록할 수 있는 최대 글 수
const DUPLICATE_WINDOW_MS = 120 * 1000;  // 같은 글 연속 중복으로 보는 시간 창

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const PRICE_BASES = ["normal", "high"];
const RATE_MODES = ["even", "plus", "minus"];
const STATUSES = ["open", "reserved", "done"];
const STATUS_QUERY = ["open", "reserved", "done", "all"];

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
  // 제어문자 제거 · 줄바꿈/연속 공백을 한 칸으로 · 앞뒤 공백 제거 · 길이 제한
  return String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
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
async function sha256Hex(str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}
async function hashPin(pin) {
  return sha256Hex("myhome-board-pin:" + String(pin));
}
async function ipHash(ip) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("board:" + ip));
  return Array.from(new Uint8Array(buf)).slice(0, 12).map(b => b.toString(16).padStart(2, "0")).join("");
}
function bearerToken(request) {
  const h = request.headers.get("authorization") || "";
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : "";
}
function isAdminToken(token, env) {
  const adminPw = (env.ADMIN_PASSWORD || "").trim();
  return !!adminPw && !!token && safeEqual(token, adminPw);
}

function normOffers(raw) {
  const list = [];
  if (!Array.isArray(raw)) return list;
  for (const x of raw) {
    if (!x || typeof x !== "object") continue;
    const name = cleanLine(x.name, MAX_NAME_LEN);
    const qty = Number(x.qty);
    if (!name || !Number.isInteger(qty) || qty < 1) continue;
    list.push({ name, qty: Math.min(MAX_QTY, qty) });
  }
  return list.slice(0, MAX_ITEM_KINDS);
}

function cleanItems(raw, label) {
  if (!Array.isArray(raw)) return { error: label + " 품목 목록 형식이 올바르지 않습니다." };
  if (!raw.length) return { error: label + " 품목을 1개 이상 선택해 주세요." };
  if (raw.length > MAX_ITEM_KINDS) return { error: label + " 품목은 최대 " + MAX_ITEM_KINDS + "종까지 등록할 수 있습니다." };
  const merged = new Map();
  for (const x of raw) {
    if (!x || typeof x !== "object" || Array.isArray(x)) return { error: label + " 품목 형식이 올바르지 않습니다." };
    const name = cleanLine(x.name, MAX_NAME_LEN);
    if (!name) return { error: label + " 품목 이름을 입력해 주세요." };
    const qty = Number(x.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) return { error: label + " 품목 수량은 1~" + MAX_QTY + " 사이의 정수여야 합니다." };
    merged.set(name, Math.min(MAX_QTY, (merged.get(name) || 0) + qty));
  }
  return { items: Array.from(merged, ([name, qty]) => ({ name, qty })) };
}

// 공개 필드만 내려보낸다 — pinHash 등 비밀 값은 절대 포함하지 않음.
function publicItem(item) {
  if (!item || typeof item !== "object") return null;
  return {
    id: String(item.id || ""),
    created: String(item.created || ""),
    ts: Number(item.ts) || 0,
    nickname: String(item.nickname || ""),
    priceBasis: PRICE_BASES.includes(item.priceBasis) ? item.priceBasis : "normal",
    rateMode: RATE_MODES.includes(item.rateMode) ? item.rateMode : "even",
    ratePercent: Number.isFinite(Number(item.ratePercent)) ? Math.abs(Math.round(Number(item.ratePercent))) : 0,
    offers: normOffers(item.offers),
    wants: normOffers(item.wants),
    note: String(item.note || ""),
    status: STATUSES.includes(item.status) ? item.status : "open",
    updated: String(item.updated || ""),
  };
}

export async function onRequest(context) {
  const { request, env } = context;
  const method = request.method;
  const url = new URL(request.url);

  if (method === "OPTIONS") return empty(204, { Allow: "GET, POST, PATCH, DELETE, OPTIONS" });

  // 임시 잠금 중에는 모든 쓰기 요청을 503으로 차단 (데이터는 그대로 보존)
  if (BOARD_LOCKED && (method === "POST" || method === "PATCH" || method === "DELETE" || method === "PUT")) {
    return json({ ok: false, locked: true, error: BOARD_LOCKED_ERROR }, 503);
  }

  try {
    if (method === "GET") return await handleGet(url, env);
    if (method === "POST") return await handlePost(request, env);
    if (method === "PATCH") return await handlePatch(request, env);
    if (method === "DELETE") return await handleDelete(request, url, env);
    return empty(405, { Allow: "GET, POST, PATCH, DELETE, OPTIONS" });
  } catch (e) {
    return fail(500, "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.");
  }
}

async function handleGet(url, env) {
  const limitRaw = Number(url.searchParams.get("limit"));
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(LIST_LIMIT_MAX, Math.floor(limitRaw)) : LIST_LIMIT_DEFAULT;
  const statusFilter = (url.searchParams.get("status") || "all").trim().toLowerCase();
  if (!STATUS_QUERY.includes(statusFilter)) return fail(400, "status는 open, reserved, done, all 중 하나여야 합니다.");

  const total = Number(await redis(["LLEN", IDS_KEY], env)) || 0;
  if (!total) return json({ ok: true, locked: BOARD_LOCKED, total: 0, count: 0, items: [] });

  const ids = (await redis(["LRANGE", IDS_KEY, "0", String(limit - 1)], env)) || [];
  if (!ids.length) return json({ ok: true, locked: BOARD_LOCKED, total, count: 0, items: [] });

  const raws = (await redis(["MGET", ...ids.map(x => ITEM_PREFIX + x)], env)) || [];
  const items = [];
  for (let i = 0; i < ids.length; i++) {
    const raw = raws[i];
    if (!raw) continue; // 삭제된 글 등 — 건너뜀
    let item = null;
    try { item = JSON.parse(raw); } catch (e) { continue; }
    if (!item || typeof item !== "object") continue;
    const pub = publicItem(item);
    if (!pub) continue;
    if (statusFilter === "open" && pub.status === "done") continue;
    if (statusFilter === "reserved" && pub.status !== "reserved") continue;
    if (statusFilter === "done" && pub.status !== "done") continue;
    items.push(pub);
  }
  return json({ ok: true, locked: BOARD_LOCKED, total, count: items.length, items });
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

  let priceBasis = body.priceBasis == null ? "normal" : String(body.priceBasis).trim().toLowerCase();
  if (!PRICE_BASES.includes(priceBasis)) return fail(400, "priceBasis는 normal 또는 high 여야 합니다.");

  let rateMode = body.rateMode == null ? "even" : String(body.rateMode).trim().toLowerCase();
  if (!RATE_MODES.includes(rateMode)) return fail(400, "rateMode는 even, plus, minus 중 하나여야 합니다.");

  const rateRaw = body.ratePercent == null ? 0 : Number(body.ratePercent);
  if (!Number.isFinite(rateRaw) || Math.abs(rateRaw) > MAX_RATE_PERCENT) {
    return fail(400, "교환 조건 비율은 -" + MAX_RATE_PERCENT + "~" + MAX_RATE_PERCENT + "% 사이의 숫자여야 합니다.");
  }
  let ratePercent = 0;
  if (rateMode !== "even") {
    ratePercent = Math.abs(Math.round(rateRaw));
    if (ratePercent < 1 || ratePercent > MAX_RATE_PERCENT) { rateMode = "even"; ratePercent = 0; }
  }

  const offersRes = cleanItems(body.offers, "제공");
  if (offersRes.error) return fail(400, offersRes.error);
  const wantsRes = cleanItems(body.wants, "희망");
  if (wantsRes.error) return fail(400, wantsRes.error);

  const note = body.note == null ? "" : cleanLine(body.note, MAX_NOTE_LEN);

  const pin = String(body.pin == null ? "" : body.pin).trim();
  if (pin.length < MIN_PIN_LEN || pin.length > MAX_PIN_LEN) {
    return fail(400, "글 관리용 암호는 " + MIN_PIN_LEN + "자리 이상 입력해 주세요.");
  }

  const now = new Date();
  const ts = now.getTime();
  const created = now.toISOString();
  const offers = offersRes.items;
  const wants = wantsRes.items;

  // ── 요청 제한 (IP 원본은 저장하지 않고 해시만 카운터에 씀)
  const ip = (request.headers.get("cf-connecting-ip") || "").trim();
  if (ip) {
    try {
      const rateKey = RATE_PREFIX + (await ipHash(ip));
      const n = Number(await redis(["INCR", rateKey], env)) || 0;
      if (n === 1) await redis(["PEXPIRE", rateKey, String(RATE_WINDOW_MS)], env);
      if (n > RATE_MAX_PER_WINDOW) return fail(429, "게시글을 너무 자주 등록하고 있어요. 잠시 후 다시 시도해 주세요.");
    } catch (e) { /* 제한 카운터 오류가 등록을 막지는 않음 */ }
  }

  // ── 같은 글 연속 중복 방어 (최근 글 5개 안에서 2분 이내 동일 닉네임·제공·희망·조건)
  const samePayload = JSON.stringify({ nickname, priceBasis, rateMode, ratePercent, offers, wants, note });
  try {
    const recentIds = (await redis(["LRANGE", IDS_KEY, "0", "4"], env)) || [];
    if (recentIds.length) {
      const recentRaw = (await redis(["MGET", ...recentIds.map(x => ITEM_PREFIX + x)], env)) || [];
      for (const r of recentRaw) {
        if (!r) continue;
        let it = null;
        try { it = JSON.parse(r); } catch (e) { continue; }
        if (!it || typeof it !== "object") continue;
        const within = Math.abs(ts - (Number(it.ts) || 0)) <= DUPLICATE_WINDOW_MS;
        const pub = publicItem(it);
        const other = JSON.stringify({ nickname: pub.nickname, priceBasis: pub.priceBasis, rateMode: pub.rateMode, ratePercent: pub.ratePercent, offers: pub.offers, wants: pub.wants, note: pub.note });
        if (within && other === samePayload) return fail(429, "방금 같은 글을 등록했어요. 잠시 후 다시 시도해 주세요.");
      }
    }
  } catch (e) { /* 중복 확인 실패는 등록을 막지 않음 */ }

  const id = makeId(ts);
  const pinHash = await hashPin(pin);
  const item = {
    id,
    created,
    ts,
    nickname,
    priceBasis,
    rateMode,
    ratePercent,
    offers,
    wants,
    note,
    status: "open",
    updated: "",
    pinHash,
  };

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
    return json({ ok: true, item: publicItem(item) }, 201);
  } catch (e) {
    try {
      await redis(["DEL", ITEM_PREFIX + id], env);
      await redis(["LREM", IDS_KEY, "0", id], env);
    } catch (_) {}
    throw e;
  }
}

async function readJsonBody(request) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > 8192) return { error: "요청이 너무 커요." };
  let raw = "";
  try { raw = await request.text(); } catch (e) { return { error: "요청을 읽지 못했습니다." }; }
  if (new TextEncoder().encode(raw).length > 8192) return { error: "요청이 너무 커요." };
  if (!raw) return { body: {} };
  let body = null;
  try { body = JSON.parse(raw); } catch (e) { return { error: "요청 형식이 올바르지 않습니다." }; }
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "요청 형식이 올바르지 않습니다." };
  return { body };
}

// 작성자 암호(pin) 또는 관리자 토큰이 맞는지 확인. 맞지 않으면 null, 맞으면 "admin" | "pin".
async function authorize(token, pin, item, env) {
  if (isAdminToken(token, env)) return "admin";
  const candidate = (pin != null ? String(pin) : "").trim() || (token && !isAdminToken(token, env) ? token : "");
  if (!candidate) return null;
  if (!item || !item.pinHash) return null;
  const h = await hashPin(candidate);
  return safeEqual(h, String(item.pinHash)) ? "pin" : null;
}

async function handlePatch(request, env) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return fail(parsed.error === "요청이 너무 커요." ? 413 : 400, parsed.error);
  const body = parsed.body;

  const id = String(body.id || "").trim();
  if (!ID_RE.test(id)) return fail(400, "게시글 ID가 필요합니다.");
  const status = String(body.status || "").trim().toLowerCase();
  if (!STATUSES.includes(status)) return fail(400, "status는 open, reserved, done 중 하나여야 합니다.");

  const raw = await redis(["GET", ITEM_PREFIX + id], env);
  if (!raw) return fail(404, "게시글을 찾을 수 없습니다.");
  let item = null;
  try { item = JSON.parse(raw); } catch (e) { return fail(500, "저장된 게시글을 읽지 못했습니다."); }
  if (!item || typeof item !== "object") return fail(500, "저장된 게시글을 읽지 못했습니다.");

  const token = bearerToken(request);
  const pin = body.pin != null ? body.pin : body.password;
  const who = await authorize(token, pin, item, env);
  if (!who) return fail(401, "암호가 맞지 않습니다.");

  item.status = status;
  item.updated = new Date().toISOString();
  await redis(["SET", ITEM_PREFIX + id, JSON.stringify(item)], env);
  return json({ ok: true, item: publicItem(item) });
}

async function handleDelete(request, url, env) {
  // body 는 { id, pin } — 없거나 잘못돼도 쿼리/헤더 인증은 가능
  const parsed = await readJsonBody(request);
  if (parsed.error && parsed.error === "요청이 너무 커요.") return fail(413, parsed.error);
  const body = parsed.body || {};

  let id = (url.searchParams.get("id") || "").trim();
  if (!id && body.id != null) id = String(body.id).trim();
  if (!ID_RE.test(id)) return fail(400, "게시글 ID가 필요합니다.");

  const raw = await redis(["GET", ITEM_PREFIX + id], env);
  if (!raw) return fail(404, "게시글을 찾을 수 없습니다.");
  let item = null;
  try { item = JSON.parse(raw); } catch (e) { return fail(500, "저장된 게시글을 읽지 못했습니다."); }

  const token = bearerToken(request);
  const pin = body.pin != null ? body.pin : (body.password != null ? body.password : url.searchParams.get("pin"));
  const who = await authorize(token, pin, item, env);
  if (!who) return fail(401, "암호가 맞지 않습니다.");

  await redis(["DEL", ITEM_PREFIX + id], env);
  const removed = Number(await redis(["LREM", IDS_KEY, "0", id], env)) || 0;
  return json({ ok: true, deleted: id, removedIndex: removed });
}
