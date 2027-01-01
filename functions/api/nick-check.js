// 환영님 닉네임 일치/불일치 체크리스트 API — /api/nick-check (Cloudflare Pages Function + Upstash Redis)
//
// 환영님 전용 비공개 도구(/nick-check-hw9k3m)의 백엔드. 로그인 없이 전용 링크로 함께 쓰는 체크리스트이며,
// 기존 계산기·다이어리·게시판과는 완전히 분리된 전용 Redis 키(myhome:nickcheck:items)만 쓴다.
//
// Redis 키 구조
//   myhome:nickcheck:items      Hash — field = 항목 id(nk_<sha256 앞 20자리>), value = 항목 JSON
//                               { id, nickname, chat, trade, status, memo, created, ts, updated }
//   · 같은 닉네임(대소문자·앞뒤/연속 공백 무시, NFC 정규화)은 항상 같은 id 로 합쳐진다.
//     이미 수다방에 있던 사람을 거래방으로 또 넣으면 자동으로 둘 다(chat+trade)가 된다.
//
// GET  /api/nick-check
//   → 200 { ok: true, count, updatedAt, items: [{ id, nickname, chat, trade, status, memo, created, ts, updated }] }
//     · 최신 추가순(ts 내림차순). Cache-Control: no-store.
//
// POST /api/nick-check   (JSON 본문 · 최대 96KB)
//   { action: "add",    nickname, room: "chat"|"trade"|"both", memo? }
//   { action: "bulk",   room: "chat"|"trade"|"both", text: "줄\n줄…" }  (또는 nicknames: [...] 배열)
//   { action: "update", id, status?: "unknown"|"match"|"mismatch", room?: "chat"|"trade"|"both", chat?: bool, trade?: bool, memo?: string }
//   { action: "delete", id }
//   → 200 { ok: true, ... } — add/bulk 는 { kind|added, merged, dup, skipped, count } 를 돌려준다.
//
// 안전 규칙
//   · 닉네임 1~30자 · 메모 0~100자(한 줄) · 전체 최대 2,000명 · 방은 최소 하나(수다/거래) 필수
//   · 서버는 입력을 plain text 로만 저장하고, 화면 표시는 프런트에서 textContent 로만 한다(HTML 해석 없음).
//   · 인증 없음(비공개 전용 링크 · noindex). 관리자/다른 API 자격 증명과 무관.

const KEY = "myhome:nickcheck:items";
const MAX_ITEMS = 2000;
const MAX_NICK_LEN = 30;
const MAX_MEMO_LEN = 100;
const MAX_BODY_BYTES = 96 * 1024;
const MAX_BULK_LINES = 2500;
const ROOMS = ["chat", "trade", "both"];
const STATUSES = ["unknown", "match", "mismatch"];
const ID_RE = /^nk_[0-9a-f]{20}$/;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}
function fail(status, error) {
  return json({ ok: false, error }, status);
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

// 닉네임 정리: 제어문자 제거 · 앞뒤/연속 공백 한 칸 · NFC · 길이 제한
function cleanNick(v) {
  if (typeof v !== "string" && typeof v !== "number") return "";
  let s = String(v);
  try { s = s.normalize("NFC"); } catch (e) {}
  return s.replace(/[\u0000-\u001f\u007f\u200b-\u200d\ufeff]+/g, "").replace(/\s+/g, " ").trim().slice(0, MAX_NICK_LEN);
}
// 비교용 정규화 키: 대소문자·공백 차이를 같은 사람으로 취급
function normKey(nick) {
  return String(nick).normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
}
function cleanMemo(v) {
  if (typeof v !== "string" && typeof v !== "number") return "";
  return String(v).replace(/[\u0000-\u001f\u007f\u200b-\u200d\ufeff]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_MEMO_LEN);
}
async function itemId(nick) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("myhome-nickcheck:" + normKey(nick)));
  const hex = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return "nk_" + hex.slice(0, 20);
}

function pub(it) {
  if (!it || typeof it !== "object") return null;
  let chat = !!it.chat, trade = !!it.trade;
  if (!chat && !trade) chat = true;
  return {
    id: String(it.id || ""),
    nickname: String(it.nickname || ""),
    chat,
    trade,
    status: STATUSES.includes(it.status) ? it.status : "unknown",
    memo: typeof it.memo === "string" ? it.memo : "",
    created: String(it.created || ""),
    ts: Number(it.ts) || 0,
    updated: String(it.updated || ""),
  };
}

// HGETALL 결과는 Upstash REST 버전에 따라 [f,v,f,v…] 배열 또는 {f:v} 객체로 온다 — 둘 다 처리.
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
      const it = JSON.parse(raw);
      const p = pub(it);
      if (p && p.id) items.push(p);
    } catch (e) { /* 깨진 값은 건너뜀 */ }
  }
  items.sort((a, b) => (b.ts - a.ts) || String(b.id).localeCompare(String(a.id)));
  return items;
}

async function countAll(env) {
  return Number(await redis(["HLEN", KEY], env)) || 0;
}

// 한 명 추가(또는 방 병합). 결과: { kind: "added"|"merged"|"dup", item? }
async function addOne(env, nickname, room, nowMs, slot) {
  const id = await itemId(nickname);
  const raw = await redis(["HGET", KEY, id], env);
  const nowIsoStr = new Date(nowMs).toISOString();
  if (raw) {
    let it = null;
    try { it = JSON.parse(raw); } catch (e) { it = null; }
    if (it && typeof it === "object") {
      let hadChat = !!it.chat, hadTrade = !!it.trade;
      if (!hadChat && !hadTrade) hadChat = true;
      const nextChat = room === "trade" ? hadChat : true;
      const nextTrade = room === "chat" ? hadTrade : true;
      if (nextChat === hadChat && nextTrade === hadTrade) return { kind: "dup" };
      it.id = id;
      if (!it.nickname) it.nickname = nickname;
      it.chat = nextChat; it.trade = nextTrade;
      it.updated = nowIsoStr;
      await redis(["HSET", KEY, id, JSON.stringify(it)], env);
      return { kind: "merged", item: pub(it) };
    }
  }
  const it = {
    id,
    nickname,
    chat: room !== "trade",
    trade: room !== "chat",
    status: "unknown",
    memo: "",
    created: nowIsoStr,
    ts: nowMs + (slot || 0),
    updated: "",
  };
  await redis(["HSET", KEY, id, JSON.stringify(it)], env);
  return { kind: "added", item: pub(it) };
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

function normRoom(v) {
  const s = String(v == null ? "" : v).trim().toLowerCase();
  return ROOMS.includes(s) ? s : "";
}

export async function onRequest(context) {
  const { request, env } = context;
  const method = request.method.toUpperCase();
  try {
    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { Allow: "GET, POST, OPTIONS", "Cache-Control": "no-store" } });
    }
    if (method === "GET") {
      const items = await loadAll(env);
      const updatedAt = items.reduce((m, it) => ((it.updated || it.created) > m ? (it.updated || it.created) : m), "");
      return json({ ok: true, count: items.length, updatedAt, items });
    }
    if (method !== "POST") {
      return new Response(JSON.stringify({ ok: false, error: "Method Not Allowed" }), {
        status: 405,
        headers: { "Content-Type": "application/json; charset=utf-8", Allow: "GET, POST, OPTIONS", "Cache-Control": "no-store" },
      });
    }

    const rb = await readBody(request);
    if (rb.error) return fail(rb.status || 400, rb.error);
    const body = rb.body;
    const action = String(body.action || "").trim().toLowerCase();

    if (action === "add") {
      const nickname = cleanNick(body.nickname);
      if (!nickname) return fail(400, "닉네임을 입력해 주세요.");
      const room = normRoom(body.room) || "chat";
      const exists = Number(await redis(["HEXISTS", KEY, await itemId(nickname)], env)) || 0;
      if (!exists && (await countAll(env)) >= MAX_ITEMS) return fail(400, "최대 " + MAX_ITEMS + "명까지 등록할 수 있어요.");
      const res = await addOne(env, nickname, room, Date.now());
      const count = await countAll(env);
      return json({ ok: true, kind: res.kind, merged: res.kind === "merged", dup: res.kind === "dup", item: res.item || null, count });
    }

    if (action === "bulk") {
      const room = normRoom(body.room) || "chat";
      let lines = [];
      if (typeof body.text === "string") lines = body.text.split(/\r?\n/);
      else if (Array.isArray(body.nicknames)) lines = body.nicknames.map((x) => String(x == null ? "" : x));
      if (!lines.length) return fail(400, "붙여넣을 닉네임 목록이 비어 있어요.");
      if (lines.length > MAX_BULK_LINES) return fail(400, "한 번에 " + MAX_BULK_LINES + "줄까지 붙여넣을 수 있어요.");
      // 목록 번호·불릿(1. / - / • / ·)은 떼고 닉네임만
      const cleaned = lines.map((ln) => cleanNick(String(ln).replace(/^\s*(?:\d{1,3}[.)]|[-•·*])\s+/, ""))).filter(Boolean);
      if (!cleaned.length) return fail(400, "붙여넣은 내용에서 닉네임을 찾지 못했어요.");
      // 같은 붙여넣기 안의 중복은 한 번만
      const seen = new Set();
      const uniq = [];
      for (const nk of cleaned) {
        const k = normKey(nk);
        if (seen.has(k)) continue;
        seen.add(k);
        uniq.push(nk);
      }
      let count = await countAll(env);
      let added = 0, merged = 0, dup = 0, skipped = 0;
      const base = Date.now();
      let slot = 0;
      for (const nk of uniq) {
        const exists = Number(await redis(["HEXISTS", KEY, await itemId(nk)], env)) || 0;
        if (!exists && count >= MAX_ITEMS) { skipped++; continue; }
        const res = await addOne(env, nk, room, base, slot);
        if (res.kind === "added") { added++; count++; }
        else if (res.kind === "merged") merged++;
        else dup++;
        slot++;
      }
      return json({ ok: true, added, merged, dup, skipped, count });
    }

    if (action === "update") {
      const id = String(body.id || "").trim();
      if (!ID_RE.test(id)) return fail(400, "항목 ID가 올바르지 않습니다.");
      const raw = await redis(["HGET", KEY, id], env);
      if (!raw) return fail(404, "항목을 찾을 수 없습니다.");
      let it = null;
      try { it = JSON.parse(raw); } catch (e) { it = null; }
      if (!it || typeof it !== "object") return fail(500, "저장된 항목을 읽지 못했어요.");
      let changed = false;

      if (body.status !== undefined) {
        const st = String(body.status || "").trim().toLowerCase();
        if (!STATUSES.includes(st)) return fail(400, "status는 unknown, match, mismatch 중 하나여야 합니다.");
        it.status = st;
        changed = true;
      }
      if (body.memo !== undefined) {
        it.memo = cleanMemo(body.memo);
        changed = true;
      }
      if (body.room !== undefined) {
        const room = normRoom(body.room);
        if (!room) return fail(400, "room은 chat, trade, both 중 하나여야 합니다.");
        it.chat = room !== "trade";
        it.trade = room !== "chat";
        changed = true;
      } else if (body.chat !== undefined || body.trade !== undefined) {
        const chat = body.chat !== undefined ? !!body.chat : !!it.chat;
        const trade = body.trade !== undefined ? !!body.trade : !!it.trade;
        if (!chat && !trade) return fail(400, "수다방·거래방 중 하나는 선택되어 있어야 해요.");
        it.chat = chat;
        it.trade = trade;
        changed = true;
      }
      if (!changed) return fail(400, "바꿀 내용이 없어요.");
      if (!it.chat && !it.trade) it.chat = true;
      it.id = id;
      it.updated = new Date().toISOString();
      await redis(["HSET", KEY, id, JSON.stringify(it)], env);
      return json({ ok: true, item: pub(it) });
    }

    if (action === "delete") {
      const id = String(body.id || "").trim();
      if (!ID_RE.test(id)) return fail(400, "항목 ID가 올바르지 않습니다.");
      const removed = Number(await redis(["HDEL", KEY, id], env)) || 0;
      if (!removed) return fail(404, "항목을 찾을 수 없습니다.");
      const count = await countAll(env);
      return json({ ok: true, deleted: id, count });
    }

    return fail(400, "action은 add, bulk, update, delete 중 하나여야 합니다.");
  } catch (e) {
    return fail(500, "요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.");
  }
}
