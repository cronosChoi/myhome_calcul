// 환영님 미니홈피(/hwanyeong) 공개 프로필 저장소 API
// GET  /api/hwanyeong  → { ok: true, profile: {...} | null }
// POST /api/hwanyeong  → { password: "0918", profile: {...} } → { ok: true, updatedAt }
const PROFILE_KEY = "myhome:hwanyeong:profile";
const EDIT_PASS = "0918";
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_CHARS = 900000; // 이미지 dataURL 한 장당 최대 길이(약 675KB)
const MAX_STICKERS = 80;
const THEME_KEYS = ["bg", "card", "text", "accent", "border"];
const FONT_WEIGHTS = ["default", "400", "500", "700"];
const CURSOR_MODES = ["none", "sparkle", "heart", "star", "image"];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
function empty(status = 200) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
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

function isHex(v) { return typeof v === "string" && /^#[0-9A-Fa-f]{6}$/.test(v); }
function isImage(v) { return typeof v === "string" && v.length <= MAX_IMAGE_CHARS && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v); }
function num(v, lo, hi, dflt) { if (v === null || v === undefined || v === "") return dflt; const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt; }

function cleanProfile(src) {
  const p = {};

  if (typeof src.title === "string") p.title = src.title.replace(/\s+/g, " ").trim().slice(0, 30);
  if (typeof src.momdi === "string") p.momdi = src.momdi.replace(/\s+/g, " ").trim().slice(0, 30);

  if (src.visitManual && typeof src.visitManual === "object") {
    const vm = {};
    const t = typeof src.visitManual.today === "number" ? src.visitManual.today : NaN;
    const tot = typeof src.visitManual.total === "number" ? src.visitManual.total : NaN;
    if (Number.isFinite(t) && t >= 0) vm.today = Math.min(999999999, Math.floor(t));
    if (Number.isFinite(tot) && tot >= 0) vm.total = Math.min(999999999, Math.floor(tot));
    p.visitManual = Object.keys(vm).length ? vm : null;
  } else p.visitManual = null;

  if (src.theme && typeof src.theme === "object") {
    const th = {};
    for (const k of THEME_KEYS) {
      if (!isHex(src.theme[k])) return { error: "테마 색상 값이 올바르지 않습니다." };
      th[k] = src.theme[k].toUpperCase();
    }
    p.theme = th;
  } else p.theme = null;

  p.font = (typeof src.font === "string" && /^[A-Za-z0-9_-]{1,30}$/.test(src.font)) ? src.font : "dahyeon";
  p.fontScale = num(src.fontScale, 80, 135, 100);
  p.fontWeight = FONT_WEIGHTS.includes(src.fontWeight) ? src.fontWeight : "default";
  p.fontItalic = !!src.fontItalic;

  for (const k of ["titleImage", "minimiImage", "cursorImage"]) {
    if (src[k] === "" || src[k] == null) p[k] = "";
    else if (isImage(src[k])) p[k] = src[k];
    else return { error: "이미지 형식이 올바르지 않거나 한 장이 너무 큽니다. (" + k + ")" };
  }

  if (!Array.isArray(src.stickers)) p.stickers = [];
  else {
    if (src.stickers.length > MAX_STICKERS) return { error: "스티커가 너무 많습니다. (최대 " + MAX_STICKERS + "개)" };
    const list = [];
    for (const s of src.stickers) {
      if (!s || typeof s !== "object" || !isImage(s.src)) return { error: "스티커 이미지 형식이 올바르지 않거나 너무 큽니다." };
      const id = String(s.id || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || ("s" + list.length);
      list.push({
        id,
        src: s.src,
        x: num(s.x, 0, 1, 0.5),
        y: num(s.y, 0, 1, 0.4),
        size: num(s.size, 40, 320, 120),
        rot: num(s.rot, -45, 45, 0),
        opacity: num(s.opacity, 0.2, 1, 1),
      });
    }
    p.stickers = list;
  }

  if (typeof src.bgmUrl === "string") {
    const u = src.bgmUrl.trim();
    if (!u) p.bgmUrl = "";
    else if (u.length <= 500 && (/^https?:\/\//i.test(u) || /^[A-Za-z0-9_-]{11}$/.test(u))) p.bgmUrl = u;
    else return { error: "BGM 주소가 올바르지 않습니다." };
  } else p.bgmUrl = "";

  p.cursorMode = CURSOR_MODES.includes(src.cursorMode) ? src.cursorMode : "sparkle";
  return p;
}

export async function onRequest(context) {
  const { request, env } = context;
  try {
    if (request.method === "GET") {
      const raw = await redis(["GET", PROFILE_KEY], env);
      if (!raw) return json({ ok: true, profile: null });
      let profile = null;
      try { profile = JSON.parse(raw); } catch (e) { profile = null; }
      return json({ ok: true, profile });
    }
    if (request.method !== "POST") return empty(405);

    const raw = await request.text();
    const bytes = new TextEncoder().encode(raw).length;
    if (bytes > MAX_BODY_BYTES) return fail(413, "꾸미기 데이터가 너무 커요 (최대 2MB). 사진·스티커를 줄인 뒤 다시 시도해 주세요.");

    let body = null;
    try { body = JSON.parse(raw); } catch (e) { return fail(400, "요청 형식이 올바르지 않습니다."); }
    if (!body || typeof body !== "object") return fail(400, "요청 형식이 올바르지 않습니다.");

    const pass = String(body.password != null ? body.password : body.pass != null ? body.pass : "");
    if (pass !== EDIT_PASS) return fail(401, "암호가 맞지 않습니다.");

    const src = (body.profile && typeof body.profile === "object" && !Array.isArray(body.profile)) ? body.profile : body;
    const cleaned = cleanProfile(src);
    if (cleaned.error) return fail(400, cleaned.error);

    cleaned.updatedAt = new Date().toISOString();
    await redis(["SET", PROFILE_KEY, JSON.stringify(cleaned)], env);
    return json({ ok: true, updatedAt: cleaned.updatedAt });
  } catch (e) {
    return fail(500, e.message || "저장 중 오류가 발생했습니다.");
  }
}
