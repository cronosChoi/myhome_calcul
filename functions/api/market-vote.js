// 마이홈 시세 토의·투표 API — /api/market-vote (Cloudflare Pages Function + Upstash Redis)
//
// 방원 누구나 닉네임만 입력해 참여하는 비공개 링크(/market-vote-mh8q2w)의 백엔드.
// 시세 수정안을 올리고 👍/👎 투표·댓글을 남긴다. 기존 계산기 데이터와는 완전히 분리된
// 전용 Redis 키(myhome:marketvote:proposals)만 쓰고, 라이브 시세(myhome:catalog · myhome:machine)는
// 검증을 위해 읽기(GET)만 한다 — 절대 쓰지 않는다.
//
// 권한
//   · 제안 생성 · 찬반 투표 · 댓글 : 닉네임만 있으면 누구나
//   · 제안 삭제 : 작성자 본인(닉네임 일치) 또는 관리자(Authorization: Bearer ADMIN_PASSWORD)
//   · 댓글 삭제 : 댓글 작성자 본인 또는 관리자
//   · 상태(토의중 ↔ 확정) 변경 : 관리자(Authorization: Bearer ADMIN_PASSWORD) 전용
//
// Redis 키 구조
//   myhome:marketvote:proposals   Hash — field = 제안 id(mv_<hex 16>), value = 제안 JSON
//     { id, itemName, category, type: "normal"|"period", curNormal, curHigh,
//       newNormal: number|null, newHigh: number|null, reason, author,
//       created, ts, status: "open"|"confirmed", statusBy, statusAt,
//       votes: [{ k, nick, v: "up"|"down", ts }],           // k = 닉네임 해시(내부용)
//       comments: [{ id, nick, text, ts }],
//       updated }
//
// GET /api/market-vote
//   → 200 { ok: true, count, updatedAt, admin, proposals: [Pub] }
//     Pub.votes = { up: [{ nick, ts }], down: [{ nick, ts }] }  (k 는 노출하지 않음)
//     admin = 요청에 유효한 관리자 Bearer 가 실려 왔는지 여부(프런트의 관리자 UI 표시용).
//
// POST /api/market-vote   (생성 · 최대 32KB)
//   { action: "create", itemName, author, type: "normal"|"period", newNormal?, newHigh?, reason }
//   → 200 { ok: true, proposal: Pub, count }
//
// PATCH /api/market-vote  (투표·댓글·확정)
//   { id, action: "vote", nick, value: "up"|"down" }     // 같은 방향 재클릭 → 취소, 반대 → 전환
//   { id, action: "comment", nick, text }
//   { id, action: "deleteComment", nick, commentId }      // 댓글 작성자 본인 또는 관리자
//   { id, action: "status", nick, status: "open"|"confirmed" }   // 관리자 Bearer 필수
//   → 200 { ok: true, proposal: Pub }
//
// DELETE /api/market-vote  (제안 삭제 — 작성자 본인 또는 ADMIN_PASSWORD Bearer)
//   본문 { id, nick }  (또는 ?id=...)
//   → 200 { ok: true, deleted: id, count }
//
// 안전 규칙
//   · 닉네임 1~20자 · 이유 1~240자 · 댓글 1~200자 · 제안 최대 300건 · 제안당 댓글 최대 200건
//   · 서버는 입력을 plain text 로만 저장하고, 화면 표시는 프런트에서 textContent 로만 한다.
//   · 같은 닉네임(대소문자·앞뒤/연속 공백 무시, NFC 정규화)은 같은 사람으로 본다.
//   · 인증 없음(비공개 전용 링크 · noindex). 관리자 삭제만 ADMIN_PASSWORD Bearer 로 허용.

import baseCatalog from "../../catalog-base.json";

const KEY = "myhome:marketvote:proposals";
const MAX_PROPOSALS = 300;
const MAX_COMMENTS = 200;
const MAX_NICK_LEN = 20;
const MAX_REASON_LEN = 240;
const MAX_COMMENT_LEN = 200;
const MAX_BODY_BYTES = 32 * 1024;
const ID_RE = /^mv_[0-9a-f]{16}$/;
const CID_RE = /^c_[0-9a-f]{12}$/;
const TYPES = ["normal", "period"];
const STATUSES = ["open", "confirmed"];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}
function fail(status, error) {
  return json({ ok: false, error }, status);
}
function methodNotAllowed(allow) {
  return new Response(JSON.stringify({ ok: false, error: "Method Not Allowed" }), {
    status: 405,
    headers: { "Content-Type": "application/json; charset=utf-8", Allow: allow, "Cache-Control": "no-store" },
  });
}

async function redis(cmd, env) {
  const url = (env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL || env.STORAGE_KV_REST_API_URL || "").trim();
  const token = (env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN || env.STORAGE_KV_REST_API_TOKEN || "").trim();
  if (!url || !token) throw Error("Redis 환경변수 누락");
  if (!/^https:\/\//i.test(url)) throw Error("Redis REST 주소 형식 오류");
  const r = await fetch(url, { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(cmd) });
  if (!r.ok) throw Error("저장소 연결 실패");
  const d = await r.json();
  if (d.error) throw Error("저장소 오류");
  return d.result;
}

function isAdmin(request, env) {
  const pw = env.ADMIN_PASSWORD;
  return !!pw && request.headers.get("authorization") === "Bearer " + pw;
}

// ── 텍스트 정리 ────────────────────────────────────────────────
function cleanNick(v) {
  if (typeof v !== "string" && typeof v !== "number") return "";
  let s = String(v);
  try { s = s.normalize("NFC"); } catch (e) {}
  return s.replace(/[\u0000-\u001f\u007f\u200b-\u200d\ufeff]+/g, "").replace(/\s+/g, " ").trim().slice(0, MAX_NICK_LEN);
}
function normKey(nick) {
  let s = String(nick == null ? "" : nick);
  try { s = s.normalize("NFC"); } catch (e) {}
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}
function cleanLine(v, max) {
  if (typeof v !== "string" && typeof v !== "number") return "";
  return String(v).replace(/[\u0000-\u001f\u007f\u200b-\u200d\ufeff]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
async function sha16(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}
function randHex(bytes) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function voteKey(nick) {
  return sha16("myhome-marketvote:" + normKey(nick));
}

// ── 시세 기준표(읽기 전용) ──────────────────────────────────────
function round4(n) { return Math.round(Number(n) * 10000) / 10000; }

// 현재 기준표: catalog-base.json + 라이브 myhome:catalog 덮어쓰기 (계산기와 같은 병합 규칙)
async function loadCatalog(env) {
  const map = new Map();
  for (const b of baseCatalog) map.set(b.name, { name: b.name, category: b.category, normal: Number(b.normal), high: Number(b.high) });
  let live = null;
  try {
    const raw = await redis(["GET", "myhome:catalog"], env);
    if (raw) live = JSON.parse(raw);
  } catch (e) { live = null; }
  if (Array.isArray(live)) {
    for (const c of live) {
      if (!c || typeof c.name !== "string") continue;
      const prev = map.get(c.name) || {};
      map.set(c.name, { name: c.name, category: c.category || prev.category || "", normal: Number(c.normal), high: Number(c.high) });
    }
  }
  return map;
}
// 진행 중인 기간 시세(한시 인하) — 계산기와 같은 규칙: until 이 미래일 때만, normal/high 에 1-p/100 배율
async function loadActiveRates(env, nowMs) {
  try {
    const raw = await redis(["GET", "myhome:machine"], env);
    if (!raw) return {};
    const m = JSON.parse(raw);
    if (!m || typeof m !== "object") return {};
    if (!m.until || !(Date.parse(m.until) > nowMs)) return {};
    const out = {};
    for (const [k, v] of Object.entries(m.rates || {})) {
      const p = Number(v);
      if (p > 0 && p <= 50) out[k] = p;
    }
    return out;
  } catch (e) { return {}; }
}
function currentFor(item, type, rates) {
  const pct = type === "period" ? Number(rates[item.name] || 0) : 0;
  const f = 1 - pct / 100;
  return { normal: round4(item.normal * f), high: item.high == null ? null : round4(item.high * f), pct };
}

// ── 저장된 제안 → 공개 형태 ────────────────────────────────────
function pub(it) {
  if (!it || typeof it !== "object") return null;
  const up = [], down = [];
  for (const v of Array.isArray(it.votes) ? it.votes : []) {
    if (!v || typeof v !== "object") continue;
    const rec = { nick: String(v.nick || ""), ts: Number(v.ts) || 0 };
    if (v.v === "up") up.push(rec);
    else if (v.v === "down") down.push(rec);
  }
  up.sort((a, b) => a.ts - b.ts);
  down.sort((a, b) => a.ts - b.ts);
  const comments = (Array.isArray(it.comments) ? it.comments : [])
    .filter((c) => c && typeof c === "object" && c.id)
    .map((c) => ({ id: String(c.id), nick: String(c.nick || ""), text: String(c.text || ""), ts: Number(c.ts) || 0 }));
  return {
    id: String(it.id || ""),
    itemName: String(it.itemName || ""),
    category: String(it.category || ""),
    type: TYPES.includes(it.type) ? it.type : "normal",
    curNormal: it.curNormal == null ? null : Number(it.curNormal),
    curHigh: it.curHigh == null ? null : Number(it.curHigh),
    newNormal: it.newNormal == null ? null : Number(it.newNormal),
    newHigh: it.newHigh == null ? null : Number(it.newHigh),
    reason: String(it.reason || ""),
    author: String(it.author || ""),
    created: String(it.created || ""),
    ts: Number(it.ts) || 0,
    status: STATUSES.includes(it.status) ? it.status : "open",
    statusBy: String(it.statusBy || ""),
    statusAt: String(it.statusAt || ""),
    votes: { up, down },
    comments,
    updated: String(it.updated || ""),
  };
}

// HGETALL 결과는 Upstash REST 버전에 따라 [f,v,f,v…] 배열 또는 {f:v} 객체로 온다.
function hashEntries(res) {
  const out = [];
  if (!res) return out;
  if (Array.isArray(res)) {
    for (let i = 0; i + 1 < res.length; i += 2) out.push([String(res[i]), res[i + 1]]);
  } else if (typeof res === "object") {
    for (const k of Object.keys(res)) out.push([k, res[k]]);
  }
  return out;
}
async function loadAll(env) {
  const res = await redis(["HGETALL", KEY], env);
  const items = [];
  for (const [, raw] of hashEntries(res)) {
    if (typeof raw !== "string") continue;
    try {
      const p = pub(JSON.parse(raw));
      if (p && p.id) items.push(p);
    } catch (e) { /* 깨진 값은 건너뜀 */ }
  }
  items.sort((a, b) => (b.ts - a.ts) || String(b.id).localeCompare(String(a.id)));
  return items;
}
async function countAll(env) {
  return Number(await redis(["HLEN", KEY], env)) || 0;
}

// 낙관적 동시성: 읽어 둔 값(oldRaw)이 그대로일 때만 HSET — 다른 사람의 투표를 덮어쓰지 않는다.
async function casSave(env, id, oldRaw, nextObj) {
  const ok = await redis(["EVAL", "local v=redis.call('HGET',KEYS[1],ARGV[1]); if (v or '') ~= ARGV[2] then return 0 end; redis.call('HSET',KEYS[1],ARGV[1],ARGV[3]); return 1", 1, KEY, id, oldRaw, JSON.stringify(nextObj)], env);
  return Number(ok) === 1;
}

async function readBody(request) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return { error: "요청이 너무 커요.", status: 413 };
  let raw = "";
  try { raw = await request.text(); } catch (e) { return { error: "요청을 읽지 못했습니다.", status: 400 }; }
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return { error: "요청이 너무 커요.", status: 413 };
  if (!raw) return { body: {} };
  let body = null;
  try { body = JSON.parse(raw); } catch (e) { return { error: "요청 형식이 올바르지 않습니다.", status: 400 }; }
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "요청 형식이 올바르지 않습니다.", status: 400 };
  return { body };
}

function parsePrice(v) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "number" && typeof v !== "string") return NaN;
  const n = Number(v);
  if (!Number.isFinite(n)) return NaN;
  return Math.round(n * 10000) / 10000;
}

// ── 제안 생성 ──────────────────────────────────────────────────
async function handleCreate(request, env, body) {
  const author = cleanNick(body.author);
  if (!author) return fail(400, "닉네임을 입력해 주세요.");
  const itemName = cleanLine(body.itemName, 40);
  if (!itemName) return fail(400, "품목을 선택해 주세요.");
  const type = String(body.type == null ? "normal" : body.type).trim().toLowerCase();
  if (!TYPES.includes(type)) return fail(400, "구분은 기본값 수정(normal) 또는 기간 시세 수정(period) 중 하나여야 합니다.");
  const reason = cleanLine(body.reason, MAX_REASON_LEN + 1);
  if (!reason) return fail(400, "한 줄 이유를 입력해 주세요.");
  if (reason.length > MAX_REASON_LEN) return fail(400, "이유는 " + MAX_REASON_LEN + "자까지 입력할 수 있어요.");

  const newNormal = parsePrice(body.newNormal);
  const newHigh = parsePrice(body.newHigh);
  if (Number.isNaN(newNormal) || Number.isNaN(newHigh)) return fail(400, "제안 시세는 숫자로 입력해 주세요.");
  if (newNormal === null && newHigh === null) return fail(400, "제안할 일반 또는 최상 시세를 하나 이상 입력해 주세요.");
  for (const [label, v] of [["일반", newNormal], ["최상", newHigh]]) {
    if (v !== null && !(v > 0 && v <= 100000)) return fail(400, label + " 제안 시세는 0보다 크고 100000 이하여야 해요.");
  }

  const nowMs = Date.now();
  const catalog = await loadCatalog(env);
  const item = catalog.get(itemName);
  if (!item) return fail(400, "기준표에 없는 품목입니다. 기준표를 새로고침한 뒤 다시 시도해 주세요.");
  const rates = await loadActiveRates(env, nowMs);
  const cur = currentFor(item, type, rates);

  if (newNormal !== null && newHigh !== null && newHigh < newNormal) return fail(400, "최상 시세는 일반 시세보다 낮을 수 없어요.");
  if (newNormal !== null && newHigh === null && cur.high != null && newNormal > cur.high + 1e-9) return fail(400, "최상 시세는 그대로인데 일반 시세가 그보다 높아요. 최상 시세도 함께 입력해 주세요.");
  if (newHigh !== null && newNormal === null && newHigh < cur.normal - 1e-9) return fail(400, "일반 시세는 그대로인데 최상 시세가 그보다 낮아요. 일반 시세도 함께 입력해 주세요.");
  const sameNormal = newNormal === null || Math.abs(newNormal - cur.normal) < 1e-9;
  const sameHigh = newHigh === null || cur.high == null || Math.abs(newHigh - cur.high) < 1e-9;
  if (sameNormal && sameHigh) return fail(400, "현재 시세와 다른 값을 하나 이상 입력해 주세요.");

  const count = await countAll(env);
  if (count >= MAX_PROPOSALS) return fail(400, "제안은 최대 " + MAX_PROPOSALS + "건까지 등록할 수 있어요.");

  // 같은 사람이 같은 내용의 제안을 중복 등록하지 못하게 (열린 제안만 비교)
  const existing = await loadAll(env);
  const mine = normKey(author);
  const dup = existing.find((p) => p.status === "open" && p.itemName === itemName && p.type === type && normKey(p.author) === mine
    && (p.newNormal === null ? newNormal === null : newNormal !== null && Math.abs(p.newNormal - newNormal) < 1e-9)
    && (p.newHigh === null ? newHigh === null : newHigh !== null && Math.abs(p.newHigh - newHigh) < 1e-9));
  if (dup) return fail(409, "같은 내용의 제안을 이미 올리셨어요. 그 제안에 의견을 남겨 주세요.");

  const createdIso = new Date(nowMs).toISOString();
  let id = "mv_" + randHex(8);
  const rec = {
    id, itemName, category: item.category || "",
    type, curNormal: cur.normal, curHigh: cur.high,
    newNormal, newHigh, reason, author,
    created: createdIso, ts: nowMs + count, // 같은 ms 충돌 방지용 슬롯
    status: "open", statusBy: "", statusAt: "",
    votes: [], comments: [], updated: createdIso,
  };
  let okSet = 0;
  for (let attempt = 0; attempt < 3 && !okSet; attempt++) {
    id = "mv_" + randHex(8);
    rec.id = id;
    okSet = Number(await redis(["HSETNX", KEY, id, JSON.stringify(rec)], env)) || 0;
  }
  if (!okSet) return fail(500, "제안을 저장하지 못했어요. 다시 시도해 주세요.");
  return json({ ok: true, proposal: pub(rec), count: count + 1 });
}

// ── 제안 수정(투표 · 댓글 · 확정) ──────────────────────────────
async function mutate(env, id, fn) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const raw = await redis(["HGET", KEY, id], env);
    if (!raw) return { status: 404, error: "제안을 찾을 수 없습니다. 이미 삭제되었을 수 있어요." };
    let it = null;
    try { it = JSON.parse(raw); } catch (e) { it = null; }
    if (!it || typeof it !== "object") return { status: 500, error: "저장된 제안을 읽지 못했어요." };
    const res = await fn(it);
    if (res && res.error) return { status: res.status || 400, error: res.error };
    it.id = id;
    it.updated = new Date().toISOString();
    if (await casSave(env, id, raw, it)) return { proposal: pub(it) };
  }
  return { status: 409, error: "다른 사람이 먼저 수정했어요. 잠시 후 다시 시도해 주세요." };
}

async function handlePatch(request, env, body) {
  const id = String(body.id || "").trim();
  if (!ID_RE.test(id)) return fail(400, "제안 ID가 올바르지 않습니다.");
  const action = String(body.action || "").trim().toLowerCase();
  const admin = isAdmin(request, env);
  const nowMs = Date.now();

  if (action === "vote") {
    const nick = cleanNick(body.nick);
    if (!nick) return fail(400, "닉네임을 입력해 주세요.");
    const value = String(body.value || "").trim().toLowerCase();
    if (value !== "up" && value !== "down") return fail(400, "투표는 up 또는 down 중 하나여야 합니다.");
    const k = await voteKey(nick);
    const r = await mutate(env, id, async (it) => {
      if (!Array.isArray(it.votes)) it.votes = [];
      const idx = it.votes.findIndex((v) => v && v.k === k);
      if (idx >= 0 && it.votes[idx].v === value) it.votes.splice(idx, 1); // 같은 버튼 재클릭 → 취소
      else if (idx >= 0) { it.votes[idx].v = value; it.votes[idx].ts = nowMs; it.votes[idx].nick = nick; } // 반대 → 전환
      else it.votes.push({ k, nick, v: value, ts: nowMs });
    });
    if (r.error) return fail(r.status, r.error);
    return json({ ok: true, proposal: r.proposal });
  }

  if (action === "comment") {
    const nick = cleanNick(body.nick);
    if (!nick) return fail(400, "닉네임을 입력해 주세요.");
    const text = cleanLine(body.text, MAX_COMMENT_LEN + 1);
    if (!text) return fail(400, "의견 내용을 입력해 주세요.");
    if (text.length > MAX_COMMENT_LEN) return fail(400, "의견은 " + MAX_COMMENT_LEN + "자까지 입력할 수 있어요.");
    const cid = "c_" + randHex(6);
    const r = await mutate(env, id, async (it) => {
      if (!Array.isArray(it.comments)) it.comments = [];
      if (it.comments.length >= MAX_COMMENTS) return { status: 400, error: "이 제안에는 의견이 너무 많아요(최대 " + MAX_COMMENTS + "개)." };
      it.comments.push({ id: cid, nick, text, ts: nowMs });
    });
    if (r.error) return fail(r.status, r.error);
    return json({ ok: true, proposal: r.proposal, commentId: cid });
  }

  if (action === "deletecomment") {
    const commentId = String(body.commentId || "").trim();
    if (!CID_RE.test(commentId)) return fail(400, "댓글 ID가 올바르지 않습니다.");
    const nick = cleanNick(body.nick);
    if (!nick && !admin) return fail(400, "닉네임을 입력해 주세요.");
    const mine = normKey(nick);
    const r = await mutate(env, id, async (it) => {
      const list = Array.isArray(it.comments) ? it.comments : [];
      const ci = list.findIndex((c) => c && c.id === commentId);
      if (ci < 0) return { status: 404, error: "댓글을 찾을 수 없습니다." };
      if (!admin && normKey(list[ci].nick) !== mine) return { status: 403, error: "내가 쓴 의견만 삭제할 수 있어요." };
      list.splice(ci, 1);
      it.comments = list;
    });
    if (r.error) return fail(r.status, r.error);
    return json({ ok: true, proposal: r.proposal });
  }

  if (action === "status") {
    if (!admin) return fail(401, "확정 표시는 관리자만 바꿀 수 있어요.");
    const nick = cleanNick(body.nick);
    const status = String(body.status || "").trim().toLowerCase();
    if (!STATUSES.includes(status)) return fail(400, "상태는 open(토의중) 또는 confirmed(확정) 중 하나여야 합니다.");
    const r = await mutate(env, id, async (it) => {
      it.status = status;
      it.statusBy = status === "confirmed" ? (nick || "관리자") : "";
      it.statusAt = status === "confirmed" ? new Date(nowMs).toISOString() : "";
    });
    if (r.error) return fail(r.status, r.error);
    return json({ ok: true, proposal: r.proposal });
  }

  return fail(400, "action은 vote, comment, deleteComment, status 중 하나여야 합니다.");
}

async function handleDelete(request, env, body, url) {
  const id = String(body.id || url.searchParams.get("id") || "").trim();
  if (!ID_RE.test(id)) return fail(400, "제안 ID가 올바르지 않습니다.");
  const raw = await redis(["HGET", KEY, id], env);
  if (!raw) return fail(404, "제안을 찾을 수 없습니다. 이미 삭제되었을 수 있어요.");
  let it = null;
  try { it = JSON.parse(raw); } catch (e) { it = null; }
  if (!it || typeof it !== "object") return fail(500, "저장된 제안을 읽지 못했어요.");
  const admin = isAdmin(request, env);
  if (!admin) {
    const nick = cleanNick(body.nick || url.searchParams.get("nick"));
    if (!nick) return fail(400, "닉네임을 입력해 주세요.");
    if (normKey(it.author) !== normKey(nick)) return fail(403, "작성자 본인만 삭제할 수 있어요.");
  }
  const removed = Number(await redis(["HDEL", KEY, id], env)) || 0;
  if (!removed) return fail(404, "제안을 찾을 수 없습니다. 이미 삭제되었을 수 있어요.");
  const count = await countAll(env);
  return json({ ok: true, deleted: id, count });
}

export async function onRequest(context) {
  const { request, env } = context;
  const method = request.method.toUpperCase();
  const url = new URL(request.url);
  try {
    if (method === "OPTIONS") return new Response(null, { status: 204, headers: { Allow: "GET, POST, PATCH, DELETE, OPTIONS", "Cache-Control": "no-store" } });
    if (method === "GET") {
      const proposals = await loadAll(env);
      const updatedAt = proposals.reduce((m, p) => ((p.updated || p.created) > m ? (p.updated || p.created) : m), "");
      return json({ ok: true, count: proposals.length, updatedAt, admin: isAdmin(request, env), proposals });
    }
    if (method === "POST") {
      const rb = await readBody(request);
      if (rb.error) return fail(rb.status || 400, rb.error);
      const action = String(rb.body.action || "create").trim().toLowerCase();
      if (action !== "create" && action !== "propose") return fail(400, "POST action은 create 만 지원합니다.");
      return await handleCreate(request, env, rb.body);
    }
    if (method === "PATCH") {
      const rb = await readBody(request);
      if (rb.error) return fail(rb.status || 400, rb.error);
      return await handlePatch(request, env, rb.body);
    }
    if (method === "DELETE") {
      const rb = await readBody(request);
      if (rb.error) return fail(rb.status || 400, rb.error);
      return await handleDelete(request, env, rb.body, url);
    }
    return methodNotAllowed("GET, POST, PATCH, DELETE, OPTIONS");
  } catch (e) {
    return fail(500, "요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.");
  }
}
