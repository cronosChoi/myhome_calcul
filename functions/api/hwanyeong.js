// 환영님 미니홈피(/hw-u6wb7u) 공개 프로필 · 편집 코드(비밀번호) API
//
// GET  /api/hwanyeong                     → { ok: true, profile: {...} | null }   (공개 프로필 조회)
//        · 용량이 큰 ogImage(data URL)는 응답에서 빼고 profile.ogImageSet(boolean)만 알려준다. (실제 이미지는 /api/hw-og-image 가 제공)
// POST /api/hwanyeong                     → { password, profile: {...} } → { ok: true, updatedAt }  (공개 저장)
//        · profile.ogImage = 링크 공유 미리보기(1200×630 JPEG/PNG/WebP) data URL — 허용 용량 별도(MAX_OG_IMAGE_CHARS)
// POST /api/hwanyeong?action=verify       → { password } → 200 { ok: true } / 401 { ok: false, error }
// POST /api/hwanyeong?action=change-pin   → { currentPassword, newPassword } → 200 { ok: true }
//        · currentPassword 가 지금 편집 코드와 일치해야만 변경 (틀리면 401)
//        · newPassword 는 trim 후 4~32자, 현재 코드와 같으면 400
//
// 편집 코드(비밀번호) 저장 (Upstash Redis)
//   key   : myhome:hwanyeong:pin
//   value : v1:<랜덤 salt hex>:<SHA-256(salt + ":" + 코드) hex>
//   · 키가 없으면 기본 편집 코드 "0918" 로 동작 (기존 환영님 접근 유지)
//   · 긴급 복구: Redis 에서 myhome:hwanyeong:pin 키를 지우면 기본 코드 0918 로 돌아간다
//   · 공개 저장(POST) 인증: Redis 편집 코드(없으면 0918) 또는 서버 ADMIN_PASSWORD
//   · 방명록 관리자 삭제(DELETE /api/guestbook)도 같은 편집 코드를 쓴다 (guestbook.js)
//
// 요청 제한: verify · change-pin 은 IP 해시 기준 분당 20회 (myhome:hwanyeong:rl:pin:{ipHash})
const PROFILE_KEY = "myhome:hwanyeong:profile";
const PIN_KEY = "myhome:hwanyeong:pin";
const DEFAULT_PIN = "0918";
const PIN_MIN_LEN = 4;
const PIN_MAX_LEN = 32;
const RATE_PREFIX = "myhome:hwanyeong:rl:pin:";
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_PER_WINDOW = 20;

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_CHARS = 900000; // 이미지 dataURL 한 장당 최대 길이(약 675KB)
const MAX_OG_IMAGE_CHARS = 420000; // 링크 공유 미리보기(og:image · 1200×630) dataURL 최대 길이(약 307KB)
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

/* ---------- 편집 코드(비밀번호) 해시 · 비교 ---------- */

// 길이가 달라도 같은 횟수만큼 비교하는 타이밍 세이프 비교
function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ab = new TextEncoder().encode(a), bb = new TextEncoder().encode(b);
  let diff = ab.length ^ bb.length;
  const n = Math.max(ab.length, bb.length);
  for (let i = 0; i < n; i++) diff |= (ab[i] || 0) ^ (bb[i] || 0);
  return diff === 0;
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomSalt() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function parsePinRecord(raw) {
  const m = /^v1:([0-9a-f]{16,64}):([0-9a-f]{64})$/.exec(String(raw == null ? "" : raw).trim());
  return m ? { salt: m[1], hash: m[2] } : null;
}

async function makePinRecord(pin) {
  const salt = randomSalt();
  return "v1:" + salt + ":" + (await sha256Hex(salt + ":" + pin));
}

// 입력한 코드가 지금 편집 코드와 같은지 검증 (Redis 에 저장된 해시, 없으면 기본 0918)
async function checkPin(candidate, env) {
  const pw = typeof candidate === "string" ? candidate.trim() : "";
  if (!pw) return false;
  const raw = await redis(["GET", PIN_KEY], env);
  if (raw == null || raw === "") return timingSafeEqual(pw, DEFAULT_PIN);
  const rec = parsePinRecord(raw);
  if (!rec) return false; // 저장 값이 깨졌으면 통과시키지 않는다
  const h = await sha256Hex(rec.salt + ":" + pw);
  return timingSafeEqual(h, rec.hash);
}

async function ipHash(ip) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("hwanyeong-pin:" + ip));
  return Array.from(new Uint8Array(buf)).slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// 1분 창 안에서 verify · change-pin 요청 횟수 제한 (오답 브루트포스 방어). 제한을 넘으면 true
async function overRateLimit(request, env) {
  const ip = (request.headers.get("cf-connecting-ip") || "").trim();
  if (!ip) return false;
  try {
    const key = RATE_PREFIX + (await ipHash(ip));
    const n = Number(await redis(["INCR", key], env)) || 0;
    if (n === 1) await redis(["PEXPIRE", key, String(RATE_WINDOW_MS)], env);
    return n > RATE_MAX_PER_WINDOW;
  } catch (e) {
    return false; // 제한 카운터 오류가 인증을 막지는 않음
  }
}

function isHex(v) { return typeof v === "string" && /^#[0-9A-Fa-f]{6}$/.test(v); }
function isImage(v) { return typeof v === "string" && v.length <= MAX_IMAGE_CHARS && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v); }
function isOgImage(v) { return typeof v === "string" && v.length <= MAX_OG_IMAGE_CHARS && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v); }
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

  p.font = (typeof src.font === "string" && /^[A-Za-z0-9_-]{1,30}$/.test(src.font)) ? src.font : "kyobo2024";
  // 2027-01-01: 기본 폰트가 교보손글씨 2024 박서우(kyobo2024)로 바뀌면서, 예전 기본값 dahyeon 은 새 기본값으로 옮긴다.
  if (p.font === "dahyeon") p.font = "kyobo2024";
  p.fontScale = num(src.fontScale, 80, 135, 100);
  p.fontWeight = FONT_WEIGHTS.includes(src.fontWeight) ? src.fontWeight : "default";
  p.fontItalic = !!src.fontItalic;

  for (const k of ["titleImage", "minimiImage", "cursorImage"]) {
    if (src[k] === "" || src[k] == null) p[k] = "";
    else if (isImage(src[k])) p[k] = src[k];
    else return { error: "이미지 형식이 올바르지 않거나 한 장이 너무 큽니다. (" + k + ")" };
  }

  // 링크 공유 미리보기(og:image) — 미니미 사진 + 테마색으로 클라이언트가 합성한 1200×630 이미지
  if (src.ogImage === "" || src.ogImage == null) p.ogImage = "";
  else if (isOgImage(src.ogImage)) p.ogImage = src.ogImage;
  else return { error: "링크 공유 미리보기(og:image) 이미지 형식이 올바르지 않거나 너무 큽니다." }; 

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
    const url = new URL(request.url);
    if (request.method === "GET") {
      const raw = await redis(["GET", PROFILE_KEY], env);
      if (!raw) return json({ ok: true, profile: null });
      let profile = null;
      try { profile = JSON.parse(raw); } catch (e) { profile = null; }
      // ogImage 는 data URL 이라 용량이 커서(수백 KB) 공개 조회 응답에서만 덜어 낸다. 저장 값은 그대로 둔다.
      if (profile && typeof profile === "object" && !Array.isArray(profile)) {
        profile.ogImageSet = typeof profile.ogImage === "string" && profile.ogImage.length > 0;
        delete profile.ogImage;
      }
      return json({ ok: true, profile });
    }
    if (request.method !== "POST") return empty(405);

    const raw = await request.text();
    const bytes = new TextEncoder().encode(raw).length;
    if (bytes > MAX_BODY_BYTES) return fail(413, "꾸미기 데이터가 너무 커요 (최대 2MB). 사진·스티커를 줄인 뒤 다시 시도해 주세요.");

    let body = null;
    try { body = JSON.parse(raw); } catch (e) { return fail(400, "요청 형식이 올바르지 않습니다."); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return fail(400, "요청 형식이 올바르지 않습니다.");

    const action = (url.searchParams.get("action") || "").trim().toLowerCase();

    /* ---------- 편집 코드 검증 · 변경 ---------- */
    if (action === "verify" || action === "change-pin") {
      if (await overRateLimit(request, env)) return fail(429, "요청이 너무 많아요. 잠시 후 다시 시도해 주세요.");

      if (action === "verify") {
        const pw = String(body.password != null ? body.password : body.pass != null ? body.pass : "").trim();
        if (!pw) return fail(400, "암호를 입력해 주세요.");
        if (await checkPin(pw, env)) return json({ ok: true });
        return fail(401, "암호가 맞지 않습니다.");
      }

      // change-pin — 반드시 현재 편집 코드로 인증 (ADMIN_PASSWORD 는 복구용으로도 허용하지 않음)
      const current = String(body.currentPassword != null ? body.currentPassword : "").trim();
      if (!current) return fail(400, "현재 비밀번호를 입력해 주세요.");
      if (!(await checkPin(current, env))) return fail(401, "현재 비밀번호가 맞지 않습니다.");

      const next = String(body.newPassword != null ? body.newPassword : "").trim();
      if (!next) return fail(400, "새 비밀번호를 입력해 주세요.");
      if (next.length < PIN_MIN_LEN || next.length > PIN_MAX_LEN) return fail(400, "새 비밀번호는 " + PIN_MIN_LEN + "~" + PIN_MAX_LEN + "자로 입력해 주세요.");
      if (next === current) return fail(400, "현재 비밀번호와 다른 새 비밀번호를 입력해 주세요.");

      await redis(["SET", PIN_KEY, await makePinRecord(next)], env);
      return json({ ok: true });
    }

    /* ---------- 공개 프로필 저장 (기본 동작) ---------- */
    const pass = String(body.password != null ? body.password : body.pass != null ? body.pass : "").trim();
    if (!pass) return fail(401, "암호가 맞지 않습니다.");
    let allowed = await checkPin(pass, env);
    if (!allowed) {
      const adminPw = (env.ADMIN_PASSWORD || "").trim();
      allowed = !!adminPw && timingSafeEqual(pass, adminPw);
    }
    if (!allowed) return fail(401, "암호가 맞지 않습니다.");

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
