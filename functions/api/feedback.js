// 마이홈 계산기 건의/문의 함 API (Cloudflare Pages Function + Upstash Redis)
//
// POST   /api/feedback                 공개 제출 (인증 불필요)
//   body(JSON): { nickname, type, email, content, page, images:[{ name, data(dataURL) }] }
//   → 201 { ok: true, id, created }
//
// GET    /api/feedback                 관리자 인증 필요 (Authorization: Bearer <ADMIN_PASSWORD>)
//   ?limit=100&status=open|done        목록(최신순, 이미지 데이터 제외 메타데이터만)
//   ?include_images=1                  목록에 이미지 dataURL 포함
//   ?id={id}                           단건 상세(이미지 dataURL 포함)
//   → 200 { ok: true, total, count, items:[...] } 또는 { ok: true, item:{...} }
//
// PATCH  /api/feedback                 관리자 인증 필요
//   body(JSON): { id, status: "done" | "open" }
//   → 200 { ok: true, item }
//
// DELETE /api/feedback?id={id}         관리자 인증 필요 (JSON body { id } 도 허용)
//   → 200 { ok: true, deleted: id, removedIndex: n }
//
// Redis 키 구조
//   myhome:feedback:ids              최신순 ID 목록 (LPUSH → index 0 이 가장 최신)
//   myhome:feedback:item:{id}        건의 메타데이터 JSON (이미지 데이터 제외)
//   myhome:feedback:img:{id}:{i}     첨부 이미지 dataURL 문자열 (0-based)
//
// 환경변수: KV_REST_API_URL / KV_REST_API_TOKEN (또는 UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN),
//           ADMIN_PASSWORD (관리자 인증, /api/market 과 동일)

const IDS_KEY = "myhome:feedback:ids";
const ITEM_PREFIX = "myhome:feedback:item:";
const IMG_PREFIX = "myhome:feedback:img:";

const MAX_BODY_BYTES = 4 * 1024 * 1024;            // POST 본문 상한 4MB
const MAX_IMAGES = 8;                               // 첨부 이미지 최대 장수
const MAX_IMAGE_CHARS = 900000;                     // 이미지 1장 dataURL 최대 길이(약 675KB, Redis 값 1MB 미만)
const MAX_TOTAL_IMAGE_CHARS = Math.floor(3.2 * 1024 * 1024); // 전체 이미지 dataURL 합계 상한(약 3.2MB)
const MAX_NICK_LEN = 60;
const MAX_TYPE_LEN = 40;
const MAX_EMAIL_LEN = 120;
const MAX_CONTENT_LEN = 3000;
const MAX_NAME_LEN = 120;
const LIST_LIMIT_DEFAULT = 100;
const LIST_LIMIT_MAX = 200;

const FEEDBACK_TYPES = ["개선 요청", "기능 추가", "오류 신고", "시세 수정", "기타"];
const FEEDBACK_PAGES = ["index", "hwanyeong", "seoha"];
const DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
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

function isAdmin(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  return request.headers.get("authorization") === "Bearer " + env.ADMIN_PASSWORD;
}

function cleanLine(v, max) {
  return String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
function cleanText(v, max) {
  return String(v == null ? "" : v).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, "").trim().slice(0, max);
}
function cleanImageName(v, fallback) {
  const s = String(v == null ? "" : v).replace(/[\\/]+/g, "_").replace(/[\u0000-\u001f\u007f]+/g, "").trim().slice(0, MAX_NAME_LEN);
  return s || fallback;
}
function makeId(ts) {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const rand = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return ts + "_" + rand;
}
function stripImages(item) {
  if (!item || typeof item !== "object") return item;
  const images = Array.isArray(item.images) ? item.images.map(im => ({ name: im.name || "", type: im.type || "", size: im.size || 0 })) : [];
  return { ...item, images };
}

export async function onRequest(context) {
  const { request, env } = context;
  const method = request.method;
  const url = new URL(request.url);

  if (method === "OPTIONS") return empty(204, { Allow: "GET, POST, PATCH, DELETE, OPTIONS" });

  try {
    // ---------- 공개 제출 ----------
    if (method === "POST") return await handlePost(request, env);

    // ---------- 이하 관리자 전용 ----------
    if (!isAdmin(request, env)) return fail(401, "관리자 인증 실패");

    if (method === "GET") return await handleGet(url, env);
    if (method === "PATCH") return await handlePatch(request, env);
    if (method === "DELETE") return await handleDelete(request, url, env);

    return empty(405, { Allow: "GET, POST, PATCH, DELETE, OPTIONS" });
  } catch (e) {
    return fail(500, "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.");
  }
}

async function handlePost(request, env) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return fail(413, "첨부 용량이 너무 커요. 이미지를 줄여 다시 시도해 주세요. (요청 최대 4MB)");
  }
  let raw = "";
  try { raw = await request.text(); } catch (e) { return fail(400, "요청을 읽지 못했습니다."); }
  const bytes = new TextEncoder().encode(raw).length;
  if (bytes > MAX_BODY_BYTES) {
    return fail(413, "첨부 용량이 너무 커요. 이미지를 줄여 다시 시도해 주세요. (요청 최대 4MB)");
  }
  let body = null;
  try { body = JSON.parse(raw); } catch (e) { return fail(400, "요청 형식이 올바르지 않습니다."); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail(400, "요청 형식이 올바르지 않습니다.");

  const nickname = cleanLine(body.nickname != null ? body.nickname : body["닉네임"], MAX_NICK_LEN);
  if (!nickname) return fail(400, "닉네임을 꼭 입력해 주세요.");

  const rawType = cleanLine(body.type != null ? body.type : body["문의 유형"], MAX_TYPE_LEN);
  const type = FEEDBACK_TYPES.includes(rawType) ? rawType : "기타";

  const email = cleanLine(body.email != null ? body.email : body["답변_이메일"], MAX_EMAIL_LEN);
  if (email && !EMAIL_RE.test(email)) return fail(400, "이메일 주소 형식이 올바르지 않습니다.");

  const content = cleanText(body.content != null ? body.content : body["내용"], MAX_CONTENT_LEN);
  if (!content) return fail(400, "문의 내용을 입력해 주세요.");

  const rawPage = cleanLine(body.page, 20).toLowerCase();
  const page = FEEDBACK_PAGES.includes(rawPage) ? rawPage : "other";

  const rawImages = body.images == null ? [] : body.images;
  if (!Array.isArray(rawImages)) return fail(400, "이미지 목록 형식이 올바르지 않습니다.");
  if (rawImages.length > MAX_IMAGES) return fail(400, "이미지는 최대 " + MAX_IMAGES + "장까지 첨부할 수 있습니다.");

  const images = [];
  let totalChars = 0;
  for (let i = 0; i < rawImages.length; i++) {
    const entry = rawImages[i];
    let data = "", name = "";
    if (typeof entry === "string") data = entry;
    else if (entry && typeof entry === "object") {
      data = typeof entry.data === "string" ? entry.data : (typeof entry.dataUrl === "string" ? entry.dataUrl : "");
      name = entry.name;
    }
    const mimeMatch = typeof data === "string" ? DATA_URL_RE.exec(data) : null;
    if (!mimeMatch) return fail(400, "이미지 형식이 올바르지 않습니다. (PNG·JPG·WebP만 첨부할 수 있어요)");
    if (data.length > MAX_IMAGE_CHARS) return fail(413, "이미지 한 장이 너무 커요. (" + (i + 1) + "번째 이미지) 줄여서 다시 시도해 주세요.");
    totalChars += data.length;
    if (totalChars > MAX_TOTAL_IMAGE_CHARS) return fail(413, "첨부 이미지 합계 용량이 너무 커요. 이미지를 줄이거나 일부 삭제해 주세요.");
    images.push({
      name: cleanImageName(name, "image" + (i + 1)),
      type: "image/" + mimeMatch[1],
      size: data.length,
      data,
    });
  }

  const now = new Date();
  const ts = now.getTime();
  const id = makeId(ts);
  const created = now.toISOString();

  const writtenImageKeys = [];
  try {
    for (let i = 0; i < images.length; i++) {
      const key = IMG_PREFIX + id + ":" + i;
      await redis(["SET", key, images[i].data], env);
      writtenImageKeys.push(key);
    }
    const item = {
      id,
      created,
      ts,
      nickname,
      type,
      email,
      content,
      page,
      status: "open",
      imageCount: images.length,
      images: images.map(im => ({ name: im.name, type: im.type, size: im.size })),
    };
    await redis(["SET", ITEM_PREFIX + id, JSON.stringify(item)], env);
    await redis(["LPUSH", IDS_KEY, id], env);
    return json({ ok: true, id, created }, 201);
  } catch (e) {
    // 저장 도중 실패하면 남은 이미지 키를 정리한다.
    try {
      if (writtenImageKeys.length) await redis(["DEL", ...writtenImageKeys], env);
      await redis(["DEL", ITEM_PREFIX + id], env);
      await redis(["LREM", IDS_KEY, "0", id], env);
    } catch (_) {}
    throw e;
  }
}

async function handleGet(url, env) {
  const id = (url.searchParams.get("id") || "").trim();
  if (id) {
    if (!ID_RE.test(id)) return fail(400, "건의 ID가 올바르지 않습니다.");
    const raw = await redis(["GET", ITEM_PREFIX + id], env);
    if (!raw) return fail(404, "건의를 찾을 수 없습니다.");
    let item = null;
    try { item = JSON.parse(raw); } catch (e) { return fail(500, "저장된 건의를 읽지 못했습니다."); }
    const images = [];
    const count = Math.max(0, Math.min(MAX_IMAGES, Number(item.imageCount) || 0));
    for (let i = 0; i < count; i++) {
      const data = await redis(["GET", IMG_PREFIX + id + ":" + i], env);
      const meta = (Array.isArray(item.images) && item.images[i]) || {};
      if (data) images.push({ name: meta.name || ("image" + (i + 1)), type: meta.type || "", size: meta.size || data.length, data });
    }
    return json({ ok: true, item: { ...item, images } });
  }

  const limitRaw = Number(url.searchParams.get("limit"));
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(LIST_LIMIT_MAX, Math.floor(limitRaw)) : LIST_LIMIT_DEFAULT;
  const statusFilter = (url.searchParams.get("status") || "").trim().toLowerCase();
  const includeImages = ["1", "true", "yes", "on"].includes((url.searchParams.get("include_images") || "").trim().toLowerCase());

  const total = Number(await redis(["LLEN", IDS_KEY], env)) || 0;
  if (!total) return json({ ok: true, total: 0, count: 0, items: [] });

  const ids = (await redis(["LRANGE", IDS_KEY, "0", String(limit - 1)], env)) || [];
  if (!ids.length) return json({ ok: true, total, count: 0, items: [] });

  const raws = (await redis(["MGET", ...ids.map(x => ITEM_PREFIX + x)], env)) || [];
  const items = [];
  for (let i = 0; i < ids.length; i++) {
    const raw = raws[i];
    if (!raw) continue;
    let item = null;
    try { item = JSON.parse(raw); } catch (e) { continue; }
    const st = item.status === "done" ? "done" : "open";
    if ((statusFilter === "open" || statusFilter === "done") && st !== statusFilter) continue;
    items.push(stripImages(item));
  }

  if (includeImages) {
    for (const item of items) {
      const imgs = [];
      const count = Math.max(0, Math.min(MAX_IMAGES, Number(item.imageCount) || 0));
      for (let i = 0; i < count; i++) {
        const data = await redis(["GET", IMG_PREFIX + item.id + ":" + i], env);
        const meta = (Array.isArray(item.images) && item.images[i]) || {};
        if (data) imgs.push({ name: meta.name || ("image" + (i + 1)), type: meta.type || "", size: meta.size || data.length, data });
      }
      item.images = imgs;
    }
  }

  return json({ ok: true, total, count: items.length, items });
}

async function handlePatch(request, env) {
  let body = null;
  try { body = await request.json(); } catch (e) { return fail(400, "요청 형식이 올바르지 않습니다."); }
  if (!body || typeof body !== "object") return fail(400, "요청 형식이 올바르지 않습니다.");
  const id = String(body.id || "").trim();
  if (!ID_RE.test(id)) return fail(400, "건의 ID가 필요합니다.");
  const status = body.status;
  if (status !== "done" && status !== "open") return fail(400, "status는 done 또는 open 이어야 합니다.");

  const raw = await redis(["GET", ITEM_PREFIX + id], env);
  if (!raw) return fail(404, "건의를 찾을 수 없습니다.");
  let item = null;
  try { item = JSON.parse(raw); } catch (e) { return fail(500, "저장된 건의를 읽지 못했습니다."); }
  item.status = status;
  item.updated = new Date().toISOString();
  await redis(["SET", ITEM_PREFIX + id, JSON.stringify(item)], env);
  return json({ ok: true, item: stripImages(item) });
}

async function handleDelete(request, url, env) {
  let id = (url.searchParams.get("id") || "").trim();
  if (!id) {
    try {
      const body = await request.json();
      id = String((body && body.id) || "").trim();
    } catch (e) { id = ""; }
  }
  if (!ID_RE.test(id)) return fail(400, "건의 ID가 필요합니다.");

  const raw = await redis(["GET", ITEM_PREFIX + id], env);
  if (!raw) return fail(404, "건의를 찾을 수 없습니다.");
  let item = {};
  try { item = JSON.parse(raw) || {}; } catch (e) { item = {}; }

  const keys = [ITEM_PREFIX + id];
  const count = Math.max(0, Math.min(MAX_IMAGES, Number(item.imageCount) || 0));
  for (let i = 0; i < count; i++) keys.push(IMG_PREFIX + id + ":" + i);
  await redis(["DEL", ...keys], env);
  const removed = Number(await redis(["LREM", IDS_KEY, "0", id], env)) || 0;
  return json({ ok: true, deleted: id, removedIndex: removed });
}
