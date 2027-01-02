// 환영님 전용 미니홈피 다이어리(/hw-diary-q8m4v2) API — Cloudflare Pages Function + Upstash Redis
//
// ── 공개 (인증 없음) ─────────────────────────────────────────────────────────
// GET  /api/hw-diary?scope=public
//   → 200 { ok:true, likes: <하트 수>, public:{ title, status, moodText, ddayLabel, ddayDate, minimi, bgmUrl,
//                            bgmVolume, theme:{bg,card,text,accent,border}, dark, titleImage, visitManual, font,
//                            fontScale, fontWeight, fontItalic, stickers, cursorMode, cursorImage, ogImageSet,
//                            updatedAt, visit:{ today, total, date } } }
//   · ogImage(링크 공유 미리보기 이미지) 본문은 용량 절감을 위해 내려주지 않고 ogImageSet 불리언만 내려준다.
//
// ── 공개 하트(좋아요) (인증 없음) ─────────────────────────────────────────
// POST /api/hw-diary?action=like   body 없음 → 200 { ok:true, likes }  (Redis myhome:hwdiary:likes INCR)
//   · IP 해시 기준 분당 12회 제한 (myhome:hwdiary:like:rl:<ipHash>)
// GET  /api/hw-diary?scope=public 의 최상위 likes 로 현재 하트 수를 함께 내려준다.
//   · "문 앞 미니홈피" 위젯만 반환. 일기·일정·To-Do·메모·사진·가계부 데이터는 절대 포함하지 않는다.
//   · 방문자 수(TODAY/TOTAL)는 Asia/Seoul 날짜 기준으로 이 요청에서 1씩 증가한다.
//
// ── 다이어리 전용 방명록 (공개 — 인증 없음, 문 앞 미니홈피의 방명록 모달) ────────────
// GET    /api/hw-diary?scope=guestbook&category=guestbook&limit=50
//        → 200 { ok:true, category, total, count, items:[{ id, nickname, message, category, created, ts, hasPassword, updatedAt }] }
// POST   /api/hw-diary?scope=guestbook           body { nickname, message, category?, password? } → 201 { ok:true, item }
//        · category ∈ guestbook(기본 · 💌 방명록) | guild_seek(🏰 협회구해요) | member_seek(🙋 협회원구해요) | friend_seek(🤝 맞친구해요) | bobcha_list(🍱 밥차리스트)
//        · category 가 없거나 예전에 저장된 글(필드 없음)은 guestbook 으로 취급한다.
//        · plain text 로만 저장, 화면은 textContent 로만 렌더(XSS 방어). 줄바꿈(\n)은 그대로 보존한다.
//        · 분당 요청 제한 · 같은 내용 중복 차단 · 게시판별 보관 상한 300건
//        · password(선택 · 4~20자)를 정하면 작성자 비밀번호로 본인 글을 수정·삭제할 수 있다.
//          저장은 salted SHA-256 해시(editHash: v1:<salt>:<sha256>)로만 하고 응답에는 hasPassword 불리언만 내려준다(해시 비노출).
// PATCH  /api/hw-diary?scope=guestbook&id={id}   body { password?, nickname?, message? }
//        또는 Authorization: Bearer <다이어리 문 열린 세션 토큰 또는 ADMIN_PASSWORD(주인 관리)
//        → 200 { ok:true, item } / 403 비밀번호 불일치·비밀번호 없는 글 / 404 없음
// DELETE /api/hw-diary?scope=guestbook&id={id}   body { password? }  또는 Authorization: Bearer <세션 토큰 또는 ADMIN_PASSWORD>
//        → 200 { ok:true, deleted, removedIndex } / 401 세션 만료·관리자 인증 실패 / 403 작성자 비밀번호 불일치 / 404 없음
//        · 작성자 비밀번호(password) 일치 시 본인 글 삭제, 소유자 토큰(PIN 세션)·ADMIN_PASSWORD 는 모든 글 관리·삭제(기존 그대로).
//        · 예전 글(editHash 없음)은 작성자 비밀번호로 수정·삭제 불가(주인 PIN 세션으로만 가능), 안내 문구와 함께 403.
//
// ── 인증 ────────────────────────────────────────────────────────────────────
// POST /api/hw-diary?action=verify        body { pin }                 → 200 { ok:true, token }
// POST /api/hw-diary?action=logout        Authorization: Bearer <t>    → 200 { ok:true }
// POST /api/hw-diary?action=change-pin    body { currentPin, newPin }  → 200 { ok:true }
//   · 기본 PIN: "0918" (Redis myhome:hwdiary:pin 이 없을 때만). 저장 형식 v1:<salt>:<sha256>
//   · 세션: 랜덤 32바이트 토큰, Redis myhome:hwdiary:sess:<sha256(token)> TTL 24h
//   · 무차별 대입 방어: IP 해시 기준 분당 20회 (verify·change-pin·unlock-item·photo 공통) → 429
//
// ── 잠긴 내부 (전부 Authorization: Bearer <token> 필요, 없거나 틀리면 401) ──
// GET  /api/hw-diary?action=session  → 200 { ok:true }
// GET  /api/hw-diary?action=state    → 200 { ok:true, diary, todos, memos, events, ledger, folders, photos, usage, today }
// POST /api/hw-diary?action=save       body { type, items }
//        type ∈ diary | todos | memos | events | ledger | folders
// POST /api/hw-diary?action=save-public body { title, status, minimi, bgmUrl, bgmVolume, theme, dark,
//                                              titleImage, visitManual, font, fontScale, fontWeight, fontItalic,
//                                              stickers, cursorMode, cursorImage }
// POST /api/hw-diary?action=save-photo body { photo:{ folderId, date, caption, data } } → 200 { ok:true, photo, usage }
// POST /api/hw-diary?action=delete-photo body { id } → 200 { ok:true, usage }
// POST /api/hw-diary?action=photo       body { id, pin? } → 200 { ok:true, photo:{ ...meta, data } }
// POST /api/hw-diary?action=unlock-item body { kind, id, pin } → 200 { ok:true, item } | { ok:true, folder, photos }
//        kind ∈ diary | memo | photoFolder
// GET  /api/hw-diary?action=export   → 200 { ok:true, exportedAt, public, diary, ..., photos:[{ ...meta, data }] }
//
// ── 저장 구조 (Redis 네임스페이스: myhome:hwdiary:* 만 사용) ────────────────
//   myhome:hwdiary:public           공개 위젯 JSON (평문 — 화면에 공개되는 정보만)
//   myhome:hwdiary:pin              PIN 해시 v1:<salt>:<sha256>
//   myhome:hwdiary:sess:<hash>      세션 (TTL 24h)
//   myhome:hwdiary:rl:<ipHash>      요청 제한 카운터 (원본 IP 미저장)
//   myhome:hwdiary:visit:day        { date:"YYYY-MM-DD", count }  (Asia/Seoul)
//   myhome:hwdiary:visit:total      누적 방문자 수
//   myhome:hwdiary:items:<type>     AES-256-GCM 암호문 enc:v1:<iv>:<ciphertext> (JSON 배열)
//   myhome:hwdiary:photo:<id>       AES-256-GCM 암호문 (사진 dataURL JSON)
//   myhome:hwdiary:guestbook:ids    방명록(guestbook) 최신순 ID 목록 (LPUSH → index 0 이 가장 최신)
//   myhome:hwdiary:guestbook:ids:<category>  게시판(guild_seek·member_seek·friend_seek·bobcha_list) 최신순 ID 목록
//   myhome:hwdiary:guestbook:item:<id>  방명록·게시판 글 JSON { id, nickname, message, category, created, ts, editHash?, updatedAt? } (공개 글 · editHash 는 응답에 내보내지 않음)
//   myhome:hwdiary:guestbook:rl:<ipHash> 방명록·게시판 작성 요청 제한 카운터 (원본 IP 미저장 · 게시판 공통)
//   myhome:hwdiary:guestbook:pwrl:<ipHash> 작성자 비밀번호 검증 시도 제한 카운터 (PATCH·DELETE 비밀번호 시도, 분당 20회)
//
// ── 암호화 ──────────────────────────────────────────────────────────────────
//   AES-256-GCM (Web Crypto). 키 = SHA-256("hwdiary-enc-v1|" + env.ADMIN_PASSWORD)
//   본문(일기·메모·일정·가계부·To-Do·폴더·사진 메타) 및 사진 데이터 모두 암호화해 저장,
//   인증된 요청에서만 복호화해 반환.
//   비밀글/비밀폴더(secretPinHash)는 state 응답에서 본문을 빼고 locked:true 로만 내려주고,
//   unlock-item 으로 개별 PIN 검증에 성공한 뒤에만 본문을 반환한다.
//
// 환경변수: KV_REST_API_URL / KV_REST_API_TOKEN (또는 UPSTASH_REDIS_REST_URL / _TOKEN),
//           ADMIN_PASSWORD (암호화 키 파생)

const PUBLIC_KEY = "myhome:hwdiary:public";
const PIN_KEY = "myhome:hwdiary:pin";
const SESS_PREFIX = "myhome:hwdiary:sess:";
const RATE_PREFIX = "myhome:hwdiary:rl:";
const ITEM_PREFIX = "myhome:hwdiary:items:";
const PHOTO_PREFIX = "myhome:hwdiary:photo:";
const VISIT_DAY_KEY = "myhome:hwdiary:visit:day";
const VISIT_TOTAL_KEY = "myhome:hwdiary:visit:total";
const GUEST_IDS_KEY = "myhome:hwdiary:guestbook:ids";
const GUEST_ITEM_PREFIX = "myhome:hwdiary:guestbook:item:";
const GUEST_RATE_PREFIX = "myhome:hwdiary:guestbook:rl:";
const GUEST_CAT_DEFAULT = "guestbook";
const GUEST_CATS = ["guestbook", "guild_seek", "member_seek", "friend_seek", "bobcha_list"];
const LIKES_KEY = "myhome:hwdiary:likes";
const LIKE_RATE_PREFIX = "myhome:hwdiary:like:rl:";
const LIKE_RATE_WINDOW_MS = 60 * 1000;
const LIKE_RATE_MAX_PER_WINDOW = 12;

const DEFAULT_PIN = "0918";
const PIN_MIN_LEN = 4;
const PIN_MAX_LEN = 32;
const SESSION_TTL_SEC = 24 * 60 * 60;
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_PER_WINDOW = 20;
const MAX_BODY_BYTES = 2 * 1024 * 1024;

const MAX_PHOTOS = 120;
const MAX_PHOTO_BYTES = 250 * 1024;          // 사진 1장(디코딩 기준) 최대 250KB
const MAX_PHOTO_TOTAL_BYTES = 20 * 1024 * 1024; // 전체 사진 합계 상한 20MB
const MAX_MINIMI_CHARS = 900000;              // 공개 이미지(미니미·타이틀·스티커·커서) dataURL 한 장 최대 길이(약 675KB)
const MAX_STICKERS = 80;
const MAX_TITLE_LEN = 40;
const MAX_STATUS_LEN = 30;
const MAX_MOOD_LEN = 12;
const MAX_DDAY_LABEL_LEN = 16;
const MAX_OG_CHARS = 420000; // 링크 공유 미리보기(ogImage) dataURL 최대 길이 (대략 300KB JPEG 이하)
const DEFAULT_MOOD = "설렘";
const MAX_BGM_VOLUME = 100;
const FONT_WEIGHTS = ["default", "400", "500", "700"];
const CURSOR_MODES = ["none", "sparkle", "heart", "star", "image"];
const THEME_KEYS = ["bg", "card", "text", "accent", "border"];
const DEFAULT_THEME = { bg: "#FDEBF0", card: "#FFFDFB", text: "#5B4A54", accent: "#F6A9BC", border: "#F3D3DC" };

// 다이어리 전용 방명록 상한/제한 (계산기 /api/guestbook 과 같은 정책)
const GUEST_MAX_BODY_BYTES = 8 * 1024;
const GUEST_MAX_NICK_LEN = 24;
const GUEST_MAX_MESSAGE_LEN = 200;
const GUEST_LIST_LIMIT_DEFAULT = 50;
const GUEST_LIST_LIMIT_MAX = 100;
const GUEST_MAX_KEEP = 300;
const GUEST_DUPLICATE_WINDOW_MS = 120 * 1000;
const GUEST_RATE_WINDOW_MS = 60 * 1000;
const GUEST_RATE_MAX_PER_WINDOW = 12;
const GUEST_PW_MIN_LEN = 4;
const GUEST_PW_MAX_LEN = 20;
const GUEST_PW_RATE_PREFIX = "myhome:hwdiary:guestbook:pwrl:";
const GUEST_PW_RATE_WINDOW_MS = 60 * 1000;
const GUEST_PW_RATE_MAX_PER_WINDOW = 20;
const GUEST_PW_NO_HASH_MSG = "이 글은 비밀번호가 설정되어 있지 않아요(비밀번호 없이 쓴 예전 글). 다이어리 주인만 수정·삭제할 수 있어요.";
const GUEST_PW_MISMATCH_MSG = "비밀번호가 맞지 않아요.";
const MAX_ITEMS = { diary: 600, todos: 800, memos: 400, events: 400, ledger: 3000, folders: 80 };
const SAVE_TYPES = ["diary", "todos", "memos", "events", "ledger", "folders"];
const DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const DEFAULT_PUBLIC = {
  title: "환영이의 미니홈피",
  status: "거래보다 꾸미기에 진심인 편 ♡",
  moodText: DEFAULT_MOOD,
  ddayLabel: "",
  ddayDate: "",
  ogImage: "",
  minimi: "",
  bgmUrl: "",
  bgmVolume: 70,
  theme: { ...DEFAULT_THEME },
  dark: false,
  titleImage: "",
  visitManual: null,
  font: "kyobo2024",
  fontScale: 100,
  fontWeight: "default",
  fontItalic: false,
  stickers: [],
  cursorMode: "sparkle",
  cursorImage: "",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
function empty(status = 200, extra = {}) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store", ...extra } });
}
function fail(status, error) {
  return json({ ok: false, error }, status);
}

async function redis(cmd, env) {
  const url = (env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL || env.STORAGE_KV_REST_API_URL || "").trim();
  const token = (env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN || env.STORAGE_KV_REST_API_TOKEN || "").trim();
  if (!url || !token) throw Error("Redis 환경변수 누락: " + [!url ? "KV_REST_API_URL" : "", !token ? "KV_REST_API_TOKEN" : ""].filter(Boolean).join(", "));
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

/* ───────────────────────── 공통 유틸 ───────────────────────── */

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
function randomHex(nBytes) {
  const b = new Uint8Array(nBytes);
  crypto.getRandomValues(b);
  return Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
}
function makeId(prefix) {
  return prefix + "_" + Date.now().toString(36) + "_" + randomHex(4);
}
function cleanId(v) {
  const s = String(v == null ? "" : v).trim();
  return ID_RE.test(s) ? s : "";
}
function cleanLine(v, max) {
  return String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
function cleanMultiline(v, max) {
  return String(v == null ? "" : v).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").slice(0, max);
}
// 방명록·게시판 글: 줄바꿈(\n)을 살린다. \r\n/\r → \n, 탭 → 공백, 제어문자 제거,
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
function cleanDate(v) {
  const s = String(v == null ? "" : v).trim();
  if (!DATE_RE.test(s)) return "";
  const [y, m, d] = s.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return "";
  return s;
}
// 실제 달력에 있는 날짜만 허용 (2027-02-31 같은 값 방어)
function cleanYmd(v) {
  const s = cleanDate(v);
  if (!s) return "";
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return "";
  return s;
}
function seoulToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const o = {};
  for (const p of parts) o[p.type] = p.value;
  return o.year + "-" + o.month + "-" + o.day;
}
function bearerToken(request) {
  const h = request.headers.get("authorization") || "";
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : "";
}
function isHexColor(v) { return typeof v === "string" && /^#[0-9A-Fa-f]{6}$/.test(v); }
function isImageData(v) { return typeof v === "string" && v.length <= MAX_MINIMI_CHARS && DATA_URL_RE.test(v); }
function clampNum(v, lo, hi, dflt) {
  if (v === null || v === undefined || v === "") return dflt;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
}

/* ───────────────────────── 암호화 (AES-256-GCM) ───────────────────────── */

function bufToB64(u8) {
  let s = "";
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) s += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  return btoa(s);
}
function b64ToBuf(b64) {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}
async function encKey(env) {
  const secret = String(env.ADMIN_PASSWORD || "").trim();
  if (!secret) throw Error("서버 암호화 키가 설정되지 않았습니다.");
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("hwdiary-enc-v1|" + secret));
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}
async function encryptStr(plain, env) {
  const key = await encKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plain)));
  return "enc:v1:" + bufToB64(iv) + ":" + bufToB64(ct);
}
async function decryptStr(s, env) {
  if (typeof s !== "string" || !s.startsWith("enc:v1:")) throw Error("암호문 형식 오류");
  const parts = s.split(":");
  if (parts.length !== 4) throw Error("암호문 형식 오류");
  const iv = b64ToBuf(parts[2]);
  const ct = b64ToBuf(parts[3]);
  const key = await encKey(env);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
  return new TextDecoder().decode(pt);
}

/* ───────────────────────── PIN 해시 ───────────────────────── */

function parseHashRecord(raw) {
  const m = /^v1:([0-9a-f]{16,64}):([0-9a-f]{64})$/.exec(String(raw == null ? "" : raw).trim());
  return m ? { salt: m[1], hash: m[2] } : null;
}
async function makePinRecord(pin) {
  const salt = randomHex(16);
  return "v1:" + salt + ":" + (await sha256Hex(salt + ":" + pin));
}
async function checkPinRecord(record, candidate) {
  const rec = parseHashRecord(record);
  const pw = typeof candidate === "string" ? candidate.trim() : "";
  if (!rec || !pw) return false;
  const h = await sha256Hex(rec.salt + ":" + pw);
  return timingSafeEqual(h, rec.hash);
}
async function checkMainPin(candidate, env) {
  const pw = typeof candidate === "string" ? candidate.trim() : "";
  if (!pw) return false;
  const raw = await redis(["GET", PIN_KEY], env);
  if (raw == null || raw === "") return timingSafeEqual(pw, DEFAULT_PIN);
  return await checkPinRecord(raw, pw);
}

/* ───────────────────────── 요청 제한 ───────────────────────── */

async function ipHash(ip) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("hwdiary:" + ip));
  return Array.from(new Uint8Array(buf)).slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function overRateLimit(request, env) {
  const ip = (request.headers.get("cf-connecting-ip") || "").trim();
  if (!ip) return false;
  try {
    const key = RATE_PREFIX + (await ipHash(ip));
    const n = Number(await redis(["INCR", key], env)) || 0;
    if (n === 1) await redis(["PEXPIRE", key, String(RATE_WINDOW_MS)], env);
    return n > RATE_MAX_PER_WINDOW;
  } catch (e) {
    return false;
  }
}

/* ───────────────────────── 세션 ───────────────────────── */

async function sessionKeyFromRequest(request, env) {
  const token = bearerToken(request);
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const key = SESS_PREFIX + (await sha256Hex(token));
  const v = await redis(["GET", key], env);
  return v ? key : null;
}

/* ───────────────────────── 컬렉션 읽기/쓰기 ───────────────────────── */

async function loadCollection(type, env) {
  const raw = await redis(["GET", ITEM_PREFIX + type], env);
  if (!raw) return [];
  let text;
  try { text = await decryptStr(raw, env); } catch (e) { return []; }
  try {
    const arr = JSON.parse(text);
    return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}
async function saveCollection(type, items, env) {
  const enc = await encryptStr(JSON.stringify(items), env);
  await redis(["SET", ITEM_PREFIX + type, enc], env);
}

/* ───────────────────────── 공개 위젯 ───────────────────────── */

function sanitizePublic(src) {
  const p = src && typeof src === "object" && !Array.isArray(src) ? src : {};
  const out = {};
  out.title = (typeof p.title === "string" ? cleanLine(p.title, MAX_TITLE_LEN) : "") || DEFAULT_PUBLIC.title;
  out.status = typeof p.status === "string" ? cleanLine(p.status, MAX_STATUS_LEN) : DEFAULT_PUBLIC.status;
  // 오늘의 기분/상태 배지 — 값이 없는 예전 공개 데이터는 기본값(설렘)으로, 빈 문자열은 "배지 숨김"으로 둔다.
  out.moodText = typeof p.moodText === "string" ? cleanLine(p.moodText, MAX_MOOD_LEN) : DEFAULT_MOOD;
  out.ddayLabel = typeof p.ddayLabel === "string" ? cleanLine(p.ddayLabel, MAX_DDAY_LABEL_LEN) : "";
  out.ddayDate = cleanYmd(p.ddayDate);
  out.bgmUrl = "";
  if (typeof p.bgmUrl === "string") {
    const u = p.bgmUrl.trim();
    if (!u) out.bgmUrl = "";
    else if (u.length <= 500 && (/^https?:\/\//i.test(u) || /^[A-Za-z0-9_-]{11}$/.test(u))) out.bgmUrl = u;
  }
  out.bgmVolume = Math.round(clampNum(p.bgmVolume, 0, MAX_BGM_VOLUME, 70));
  out.minimi = isImageData(p.minimi) ? p.minimi : "";
  out.titleImage = isImageData(p.titleImage) ? p.titleImage : "";
  out.cursorImage = isImageData(p.cursorImage) ? p.cursorImage : "";
  out.ogImage = (typeof p.ogImage === "string" && p.ogImage.length <= MAX_OG_CHARS && DATA_URL_RE.test(p.ogImage)) ? p.ogImage : "";
  const th = p.theme && typeof p.theme === "object" && !Array.isArray(p.theme) ? p.theme : {};
  out.theme = {};
  for (const k of THEME_KEYS) out.theme[k] = isHexColor(th[k]) ? th[k].toUpperCase() : DEFAULT_THEME[k];
  out.dark = !!p.dark;
  out.visitManual = null;
  if (p.visitManual && typeof p.visitManual === "object" && !Array.isArray(p.visitManual)) {
    const vm = {};
    const t = Number(p.visitManual.today);
    const tot = Number(p.visitManual.total);
    const hasToday = p.visitManual.today !== null && p.visitManual.today !== undefined && p.visitManual.today !== "";
    const hasTotal = p.visitManual.total !== null && p.visitManual.total !== undefined && p.visitManual.total !== "";
    if (hasToday && Number.isFinite(t) && t >= 0) vm.today = Math.min(999999999, Math.floor(t));
    if (hasTotal && Number.isFinite(tot) && tot >= 0) vm.total = Math.min(999999999, Math.floor(tot));
    if (Object.keys(vm).length) out.visitManual = vm;
  }
  out.font = (typeof p.font === "string" && /^[A-Za-z0-9_-]{1,30}$/.test(p.font)) ? p.font : "kyobo2024";
  // 2027-01-01: 기본 폰트가 교보손글씨 2024 박서우(kyobo2024)로 바뀌면서, 예전 기본값 dahyeon 은 새 기본값으로 옮긴다.
  if (out.font === "dahyeon") out.font = "kyobo2024";
  out.fontScale = clampNum(p.fontScale, 80, 135, 100);
  out.fontWeight = FONT_WEIGHTS.includes(p.fontWeight) ? p.fontWeight : "default";
  out.fontItalic = !!p.fontItalic;
  out.stickers = [];
  if (Array.isArray(p.stickers)) {
    for (const st of p.stickers) {
      if (out.stickers.length >= MAX_STICKERS) break;
      if (!st || typeof st !== "object" || !isImageData(st.src)) continue;
      out.stickers.push({
        id: String(st.id || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || ("s" + out.stickers.length),
        src: st.src,
        x: clampNum(st.x, 0, 1, 0.5),
        y: clampNum(st.y, 0, 1, 0.4),
        size: clampNum(st.size, 40, 320, 120),
        rot: clampNum(st.rot, -45, 45, 0),
        opacity: clampNum(st.opacity, 0.2, 1, 1),
      });
    }
  }
  out.cursorMode = CURSOR_MODES.includes(p.cursorMode) ? p.cursorMode : "sparkle";
  return out;
}
async function loadPublic(env) {
  const raw = await redis(["GET", PUBLIC_KEY], env);
  if (!raw) return { ...DEFAULT_PUBLIC, updatedAt: "" };
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch (e) { parsed = null; }
  const clean = sanitizePublic(parsed);
  clean.updatedAt = parsed && typeof parsed.updatedAt === "string" ? parsed.updatedAt : "";
  return clean;
}

async function bumpVisit(env) {
  const today = seoulToday();
  let day = { date: today, count: 0 };
  try {
    const raw = await redis(["GET", VISIT_DAY_KEY], env);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.date === today) day = { date: today, count: Math.max(0, Number(parsed.count) || 0) };
    }
  } catch (e) { /* 깨진 값이면 오늘 새로 시작 */ }
  day.count += 1;
  let total = 0;
  try {
    total = Number(await redis(["INCR", VISIT_TOTAL_KEY], env)) || 0;
  } catch (e) { total = day.count; }
  try { await redis(["SET", VISIT_DAY_KEY, JSON.stringify(day)], env); } catch (e) {}
  return { today: day.count, total, date: today };
}

/* ───────────────────────── 항목 정리 ───────────────────────── */

function stripSecret(item) {
  const { secretPinHash, ...rest } = item;
  return { ...rest, hasPin: !!secretPinHash };
}
function isSecretItem(it) {
  return !!(it && (it.isSecret || it.secretPinHash));
}
function nowIso() { return new Date().toISOString(); }
function clampBool(v) { return v === true || v === "true"; }
function cleanMood(v) {
  const s = String(v == null ? "" : v).trim();
  return Array.from(s).slice(0, 4).join("");
}
function cleanEventIcon(v) {
  const s = String(v == null ? "" : v).trim();
  return /^[a-z0-9_-]{1,24}$/.test(s) ? s : "";
}
async function applySecret(item, raw, old, allowSecret) {
  if (!allowSecret) { item.isSecret = false; return null; }
  const isSecret = clampBool(raw.isSecret);
  item.isSecret = isSecret;
  if (!isSecret) { delete item.secretPinHash; return null; }
  const newPin = typeof raw.secretPin === "string" ? raw.secretPin.trim() : "";
  if (raw.clearSecretPin === true) {
    delete item.secretPinHash;
  } else if (newPin) {
    if (newPin.length < 4 || newPin.length > 32) return "비밀번호는 4~32자로 입력해 주세요.";
    item.secretPinHash = await makePinRecord(newPin);
  } else if (old && old.secretPinHash) {
    item.secretPinHash = old.secretPinHash;
  }
  return null;
}

async function cleanItem(type, raw, old) {
  const created = old && old.created ? old.created : nowIso();
  const updatedAt = nowIso();
  if (type === "diary") {
    const date = cleanDate(raw.date);
    if (!date) return { error: "날짜가 올바르지 않습니다." };
    const item = {
      id: cleanId(raw.id) || makeId("d"),
      date,
      title: cleanLine(raw.title, 120),
      mood: cleanMood(raw.mood),
      folderId: cleanId(raw.folderId) || "",
      body: cleanMultiline(raw.body, 15000),
      isSecret: false,
      created,
      updatedAt,
    };
    const err = await applySecret(item, raw, old, true);
    if (err) return { error: err };
    return { item };
  }
  if (type === "memos") {
    const text = cleanMultiline(raw.text, 8000);
    const title = cleanLine(raw.title, 100);
    if (!text && !title) return { error: "메모 내용을 입력해 주세요." };
    const item = {
      id: cleanId(raw.id) || makeId("m"),
      title,
      text,
      pinned: clampBool(raw.pinned),
      folderId: cleanId(raw.folderId) || "",
      isSecret: false,
      created,
      updatedAt,
    };
    const err = await applySecret(item, raw, old, true);
    if (err) return { error: err };
    return { item };
  }
  if (type === "todos") {
    const text = cleanLine(raw.text, 200);
    if (!text) return { error: "할 일 내용을 입력해 주세요." };
    return { item: { id: cleanId(raw.id) || makeId("t"), text, date: cleanDate(raw.date), done: clampBool(raw.done), created } };
  }
  if (type === "events") {
    const date = cleanDate(raw.date);
    const title = cleanLine(raw.title, 120);
    if (!date) return { error: "날짜가 올바르지 않습니다." };
    if (!title) return { error: "일정 제목을 입력해 주세요." };
    const kind = raw.kind === "anniversary" ? "anniversary" : "event";
    return {
      item: {
        id: cleanId(raw.id) || makeId("e"),
        date, title, kind,
        repeatYearly: kind === "anniversary" ? clampBool(raw.repeatYearly) : false,
        memo: cleanLine(raw.memo, 300),
        icon: cleanEventIcon(raw.icon),
        created,
      },
    };
  }
  if (type === "ledger") {
    const date = cleanDate(raw.date) || seoulToday();
    const kind = raw.kind === "income" ? "income" : "expense";
    const amount = Math.round(Number(raw.amount));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1e12) return { error: "금액을 1원 이상 올바르게 입력해 주세요." };
    const category = cleanLine(raw.category, 30) || "기타";
    return { item: { id: cleanId(raw.id) || makeId("l"), date, kind, category, amount, memo: cleanLine(raw.memo, 120), created } };
  }
  if (type === "folders") {
    const kind = ["diary", "memo", "photo"].includes(raw.kind) ? raw.kind : "diary";
    const name = cleanLine(raw.name, 40);
    if (!name) return { error: "폴더 이름을 입력해 주세요." };
    const item = { id: cleanId(raw.id) || makeId("f"), kind, name, isSecret: false, created };
    const err = await applySecret(item, raw, old, kind === "photo");
    if (err) return { error: err };
    return { item };
  }
  return { error: "지원하지 않는 항목입니다." };
}

function stateView(type, it) {
  if (isSecretItem(it)) {
    const hasPin = !!it.secretPinHash;
    if (type === "diary") return { id: it.id, date: it.date, isSecret: true, hasPin, locked: true, folderId: "", created: it.created, updatedAt: it.updatedAt };
    if (type === "memos") return { id: it.id, isSecret: true, hasPin, pinned: !!it.pinned, folderId: "", locked: true, created: it.created };
  }
  return stripSecret(it);
}

/* ───────────────────────── 다이어리 전용 방명록 ───────────────────────── */

function guestCatOf(v) {
  const c = String(v == null ? "" : v).trim();
  return c || GUEST_CAT_DEFAULT;
}
function isGuestCat(cat) { return GUEST_CATS.indexOf(cat) >= 0; }
function guestItemCat(item) {
  const c = String((item && item.category) || "").trim();
  return isGuestCat(c) ? c : GUEST_CAT_DEFAULT;
}
// guestbook(기본)은 예전부터 쓰던 목록 키를 그대로 쓰고, 새 게시판은 같은 키 아래에 category 를 붙인 목록 키를 쓴다.
function guestIdsKey(cat) {
  return cat === GUEST_CAT_DEFAULT ? GUEST_IDS_KEY : GUEST_IDS_KEY + ":" + cat;
}
function guestPublicItem(item) {
  /* editHash(비밀번호 해시)는 절대 내보내지 않고 hasPassword 불리언만 내려준다. */
  return {
    id: String(item.id || ""),
    nickname: String(item.nickname || ""),
    message: String(item.message || ""),
    category: guestItemCat(item),
    created: String(item.created || ""),
    ts: Number(item.ts) || 0,
    hasPassword: !!item.editHash,
    updatedAt: String(item.updatedAt || ""),
  };
}
/* 작성자 수정·삭제 비밀번호 정리: 제어문자 제거·앞뒤 공백 제거, 4~20자(빈 값은 "비밀번호 없음"). */
function guestPassword(v) {
  return String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]+/g, "").trim();
}
function guestPwLengthError(pw) {
  if (!pw) return "";
  if (pw.length < GUEST_PW_MIN_LEN || pw.length > GUEST_PW_MAX_LEN) return "비밀번호는 " + GUEST_PW_MIN_LEN + "~" + GUEST_PW_MAX_LEN + "자로 정해 주세요.";
  return "";
}
async function overGuestPwRateLimit(request, env) {
  const ip = (request.headers.get("cf-connecting-ip") || "").trim();
  if (!ip) return false;
  try {
    const key = GUEST_PW_RATE_PREFIX + (await guestIpHash(ip));
    const n = Number(await redis(["INCR", key], env)) || 0;
    if (n === 1) await redis(["PEXPIRE", key, String(GUEST_PW_RATE_WINDOW_MS)], env);
    return n > GUEST_PW_RATE_MAX_PER_WINDOW;
  } catch (e) {
    return false;
  }
}
async function guestIpHash(ip) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("hwdiary-guestbook:" + ip));
  return Array.from(new Uint8Array(buf)).slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function canDeleteGuest(request, env) {
  const token = bearerToken(request);
  if (!token) return false;
  if (/^[0-9a-f]{64}$/.test(token)) {
    try {
      const v = await redis(["GET", SESS_PREFIX + (await sha256Hex(token))], env);
      if (v) return true;
    } catch (e) { /* 세션 조회 실패 시 관리자 암호로만 허용 */ }
  }
  const adminPw = String(env.ADMIN_PASSWORD || "").trim();
  return !!adminPw && timingSafeEqual(token, adminPw);
}
async function handleGuestbook(request, url, env, method) {
  if (method === "GET") {
    const category = guestCatOf(url.searchParams.get("category"));
    if (!isGuestCat(category)) return fail(400, "지원하지 않는 게시판입니다.");
    const idsKey = guestIdsKey(category);
    const limitRaw = Number(url.searchParams.get("limit"));
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(GUEST_LIST_LIMIT_MAX, Math.floor(limitRaw)) : GUEST_LIST_LIMIT_DEFAULT;
    const total = Number(await redis(["LLEN", idsKey], env)) || 0;
    if (!total) return json({ ok: true, category, total: 0, count: 0, items: [] });
    const ids = (await redis(["LRANGE", idsKey, "0", String(limit - 1)], env)) || [];
    if (!ids.length) return json({ ok: true, category, total, count: 0, items: [] });
    const raws = (await redis(["MGET", ...ids.map((x) => GUEST_ITEM_PREFIX + x)], env)) || [];
    const items = [];
    for (let i = 0; i < ids.length; i++) {
      const raw = raws[i];
      if (!raw) continue;
      let item = null;
      try { item = JSON.parse(raw); } catch (e) { continue; }
      if (!item || typeof item !== "object") continue;
      items.push(guestPublicItem(item));
    }
    return json({ ok: true, category, total, count: items.length, items });
  }

  if (method === "POST") {
    const declared = Number(request.headers.get("content-length") || 0);
    if (Number.isFinite(declared) && declared > GUEST_MAX_BODY_BYTES) return fail(413, "요청이 너무 커요.");
    let raw = "";
    try { raw = await request.text(); } catch (e) { return fail(400, "요청을 읽지 못했습니다."); }
    if (new TextEncoder().encode(raw).length > GUEST_MAX_BODY_BYTES) return fail(413, "요청이 너무 커요.");
    let body = null;
    try { body = JSON.parse(raw); } catch (e) { return fail(400, "요청 형식이 올바르지 않습니다."); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return fail(400, "요청 형식이 올바르지 않습니다.");

    const nickname = cleanLine(body.nickname != null ? body.nickname : body["닉네임"], GUEST_MAX_NICK_LEN);
    if (!nickname) return fail(400, "닉네임을 입력해 주세요.");
    const category = guestCatOf(body.category != null ? body.category : body["게시판"]);
    if (!isGuestCat(category)) return fail(400, "지원하지 않는 게시판입니다.");
    const idsKey = guestIdsKey(category);
    const message = cleanGuestMessage(body.message != null ? body.message : body["내용"], GUEST_MAX_MESSAGE_LEN);
    if (!message) return fail(400, category === GUEST_CAT_DEFAULT ? "방명록 내용을 입력해 주세요." : "글 내용을 입력해 주세요.");
    /* 작성자 수정·삭제 비밀번호 (선택 · 4~20자) — 해시로만 저장하고 응답에는 hasPassword 불리언만 */
    const password = guestPassword(body.password != null ? body.password : body["비밀번호"]);
    const pwErr = guestPwLengthError(password);
    if (pwErr) return fail(400, pwErr);

    const now = new Date();
    const ts = now.getTime();

    /* 요청 제한 (IP 원본은 저장하지 않고 해시만 카운터에 씀) */
    const ip = (request.headers.get("cf-connecting-ip") || "").trim();
    if (ip) {
      try {
        const rateKey = GUEST_RATE_PREFIX + (await guestIpHash(ip));
        const n = Number(await redis(["INCR", rateKey], env)) || 0;
        if (n === 1) await redis(["PEXPIRE", rateKey, String(GUEST_RATE_WINDOW_MS)], env);
        if (n > GUEST_RATE_MAX_PER_WINDOW) return fail(429, "방명록을 너무 자주 남기고 있어요. 잠시 후 다시 남겨 주세요.");
      } catch (e) { /* 제한 카운터 오류가 글 작성을 막지는 않음 */ }
    }

    /* 같은 내용 연속 중복 방어 (같은 게시판의 최근 글 5개 안에서 2분 이내 동일 닉네임·내용) */
    try {
      const recentIds = (await redis(["LRANGE", idsKey, "0", "4"], env)) || [];
      if (recentIds.length) {
        const recentRaw = (await redis(["MGET", ...recentIds.map((x) => GUEST_ITEM_PREFIX + x)], env)) || [];
        for (const r of recentRaw) {
          if (!r) continue;
          let it = null;
          try { it = JSON.parse(r); } catch (e) { continue; }
          if (!it || typeof it !== "object") continue;
          const sameText = String(it.nickname || "") === nickname && String(it.message || "") === message;
          const within = Math.abs(ts - (Number(it.ts) || 0)) <= GUEST_DUPLICATE_WINDOW_MS;
          if (sameText && within) return fail(429, "방금 같은 글을 남겼어요. 잠시 후 다시 남겨 주세요.");
        }
      }
    } catch (e) { /* 중복 확인 실패는 작성을 막지 않음 */ }

    const id = ts + "_" + randomHex(4);
    const created = now.toISOString();
    const item = { id, nickname, message, category, created, ts };
    if (password) item.editHash = await makePinRecord(password);
    try {
      await redis(["SET", GUEST_ITEM_PREFIX + id, JSON.stringify(item)], env);
      await redis(["LPUSH", idsKey, id], env);
      /* 게시판별 보관 상한 300건 — 넘치면 오래된 글부터 정리 */
      const len = Number(await redis(["LLEN", idsKey], env)) || 0;
      if (len > GUEST_MAX_KEEP) {
        const oldIds = (await redis(["LRANGE", idsKey, String(GUEST_MAX_KEEP), "-1"], env)) || [];
        if (oldIds.length) await redis(["DEL", ...oldIds.map((x) => GUEST_ITEM_PREFIX + x)], env);
        await redis(["LTRIM", idsKey, "0", String(GUEST_MAX_KEEP - 1)], env);
      }
      return json({ ok: true, item: guestPublicItem(item) }, 201);
    } catch (e) {
      try {
        await redis(["DEL", GUEST_ITEM_PREFIX + id], env);
        await redis(["LREM", idsKey, "0", id], env);
      } catch (_) {}
      throw e;
    }
  }

  if (method === "PATCH" || method === "DELETE") {
    /* 본인 글 수정(PATCH)·삭제(DELETE)
       · 다이어리 주인: 문 열린 세션 토큰(또는 ADMIN_PASSWORD)으로 모든 글 관리(기존 삭제 권한 그대로 + 수정)
       · 글 작성자: 글 쓸 때 정한 비밀번호(editHash 검증)가 맞을 때만 본인 글 수정·삭제
       · 비밀번호 없이 쓴 글·예전 글(editHash 없음)은 작성자 비밀번호로 불가(주인만), 안내 문구와 함께 403 */
    const declared = Number(request.headers.get("content-length") || 0);
    if (Number.isFinite(declared) && declared > GUEST_MAX_BODY_BYTES) return fail(413, "요청이 너무 커요.");
    let rawBody = "";
    try { rawBody = await request.text(); } catch (e) { rawBody = ""; }
    if (new TextEncoder().encode(rawBody).length > GUEST_MAX_BODY_BYTES) return fail(413, "요청이 너무 커요.");
    let body = {};
    if (rawBody) {
      try { body = JSON.parse(rawBody); } catch (e) { return fail(400, "요청 형식이 올바르지 않습니다."); }
      if (!body || typeof body !== "object" || Array.isArray(body)) return fail(400, "요청 형식이 올바르지 않습니다.");
    }

    const id = (url.searchParams.get("id") || "").trim() || String(body.id || "").trim();
    if (!ID_RE.test(id)) return fail(400, "방명록 ID가 필요합니다.");
    const raw = await redis(["GET", GUEST_ITEM_PREFIX + id], env);
    if (!raw) return fail(404, "방명록을 찾을 수 없습니다.");
    let item = null;
    try { item = JSON.parse(raw); } catch (e) { item = null; }
    if (!item || typeof item !== "object") return fail(404, "방명록을 찾을 수 없습니다.");

    const owner = await canDeleteGuest(request, env);
    if (!owner) {
      /* 주인 세션·관리자 토큰이 만료·불일치한 요청은 예전처럼 401 안내 */
      if (bearerToken(request)) return fail(401, "다이어리 문이 잠겨 있어요. 먼저 문을 열어 주세요.");
      if (!item.editHash) return fail(403, GUEST_PW_NO_HASH_MSG);
      const pw = guestPassword(body.password != null ? body.password : body["비밀번호"]);
      if (!pw) return fail(403, "글을 남길 때 정한 비밀번호를 입력해 주세요.");
      if (await overGuestPwRateLimit(request, env)) return fail(429, "시도가 너무 많아요. 잠시 후 다시 시도해 주세요.");
      if (!(await checkPinRecord(item.editHash, pw))) return fail(403, GUEST_PW_MISMATCH_MSG);
    }

    if (method === "PATCH") {
      /* 보낸 칸만 바꿈(닉네임만·내용만 수정 가능). id·게시판·작성시각·비밀번호 해시는 그대로 유지. */
      let nickname = item.nickname;
      if (body.nickname !== undefined || body["닉네임"] !== undefined) {
        nickname = cleanLine(body.nickname != null ? body.nickname : body["닉네임"], GUEST_MAX_NICK_LEN);
        if (!nickname) return fail(400, "닉네임을 입력해 주세요.");
      }
      let message = item.message;
      if (body.message !== undefined || body["내용"] !== undefined) {
        message = cleanGuestMessage(body.message != null ? body.message : body["내용"], GUEST_MAX_MESSAGE_LEN);
        if (!message) return fail(400, guestItemCat(item) === GUEST_CAT_DEFAULT ? "방명록 내용을 입력해 주세요." : "글 내용을 입력해 주세요.");
      }
      const next = Object.assign({}, item, { nickname, message, updatedAt: new Date().toISOString() });
      await redis(["SET", GUEST_ITEM_PREFIX + id, JSON.stringify(next)], env);
      return json({ ok: true, item: guestPublicItem(next) });
    }

    const idsKey = guestIdsKey(guestItemCat(item));
    await redis(["DEL", GUEST_ITEM_PREFIX + id], env);
    const removed = Number(await redis(["LREM", idsKey, "0", id], env)) || 0;
    return json({ ok: true, deleted: id, removedIndex: removed });
  }

  return empty(405, { Allow: "GET, POST, PATCH, DELETE, OPTIONS" });
}

/* ───────────────────────── 요청 본문 ───────────────────────── */

async function readBody(request, env) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return { status: 413, error: "요청이 너무 커요." };
  let raw = "";
  try { raw = await request.text(); } catch (e) { return { status: 400, error: "요청을 읽지 못했습니다." }; }
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return { status: 413, error: "요청이 너무 커요." };
  let body = null;
  try { body = raw ? JSON.parse(raw) : {}; } catch (e) { return { status: 400, error: "요청 형식이 올바르지 않습니다." }; }
  if (!body || typeof body !== "object" || Array.isArray(body)) return { status: 400, error: "요청 형식이 올바르지 않습니다." };
  return { body };
}

function photoUsage(photos) {
  let totalBytes = 0;
  for (const p of photos) totalBytes += Math.max(0, Number(p.size) || 0);
  return { count: photos.length, totalBytes, maxCount: MAX_PHOTOS, maxBytes: MAX_PHOTO_TOTAL_BYTES };
}
function b64Bytes(dataUrl) {
  const i = dataUrl.indexOf(",");
  if (i < 0) return 0;
  const b64 = dataUrl.slice(i + 1);
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor(b64.length * 3 / 4) - pad;
}
function publicPhotoMeta(p) {
  return { id: p.id, folderId: p.folderId || "", date: p.date || "", caption: p.caption || "", size: p.size || 0, created: p.created || "" };
}

/* ───────────────────────── 핸들러 ───────────────────────── */

export async function onRequest(context) {
  const { request, env } = context;
  const method = request.method;
  const url = new URL(request.url);
  if (method === "OPTIONS") return empty(204, { Allow: "GET, POST, PATCH, DELETE, OPTIONS" });

  try {
    /* ── 다이어리 전용 방명록 (공개 목록·작성 / 수정·삭제는 작성자 비밀번호 또는 주인 세션·관리자 인증) ── */
    if ((url.searchParams.get("scope") || "") === "guestbook") {
      return await handleGuestbook(request, url, env, method);
    }

    /* ── 공개 화면: 문 앞 미니홈피 (인증 불필요, 공개 필드만) ── */
    if (method === "GET" && (url.searchParams.get("scope") || "") === "public") {
      const pub = await loadPublic(env);
      const visit = await bumpVisit(env);
      let likes = 0;
      try { likes = Number(await redis(["GET", LIKES_KEY], env)) || 0; } catch (e) { likes = 0; }
      return json({
        ok: true,
        likes,
        public: {
          title: pub.title,
          status: pub.status,
          moodText: pub.moodText,
          ddayLabel: pub.ddayLabel,
          ddayDate: pub.ddayDate,
          minimi: pub.minimi,
          bgmUrl: pub.bgmUrl,
          bgmVolume: pub.bgmVolume,
          theme: pub.theme,
          dark: pub.dark,
          titleImage: pub.titleImage,
          visitManual: pub.visitManual,
          font: pub.font,
          fontScale: pub.fontScale,
          fontWeight: pub.fontWeight,
          fontItalic: pub.fontItalic,
          stickers: pub.stickers,
          cursorMode: pub.cursorMode,
          cursorImage: pub.cursorImage,
          ogImageSet: !!pub.ogImage,
          updatedAt: pub.updatedAt || "",
          visit,
        },
      });
    }

    const action = (url.searchParams.get("action") || "").trim().toLowerCase();

    /* ── 공개 하트(좋아요) — 인증 없이 누구나, 짧은 IP/분당 제한 ── */
    if (method === "POST" && action === "like") {
      const ip = (request.headers.get("cf-connecting-ip") || "").trim();
      if (ip) {
        try {
          const rk = LIKE_RATE_PREFIX + (await ipHash(ip));
          const n = Number(await redis(["INCR", rk], env)) || 0;
          if (n === 1) await redis(["PEXPIRE", rk, String(LIKE_RATE_WINDOW_MS)], env);
          if (n > LIKE_RATE_MAX_PER_WINDOW) return fail(429, "하트를 너무 자주 눌렀어요. 잠시 후 다시 눌러 주세요.");
        } catch (e) { /* 제한 카운터 오류가 하트를 막지는 않음 */ }
      }
      const likes = Number(await redis(["INCR", LIKES_KEY], env)) || 0;
      return json({ ok: true, likes });
    }

    /* ── 인증 전용: PIN 검증 → 세션 발급 ── */
    if (method === "POST" && action === "verify") {
      const rb = await readBody(request, env);
      if (rb.error) return fail(rb.status, rb.error);
      if (await overRateLimit(request, env)) return fail(429, "요청이 너무 많아요. 잠시 후 다시 시도해 주세요.");
      const pin = String(rb.body.pin != null ? rb.body.pin : "").trim();
      if (!pin) return fail(400, "암호를 입력해 주세요.");
      if (!(await checkMainPin(pin, env))) return fail(401, "암호가 맞지 않습니다.");
      const token = randomHex(32);
      await redis(["SET", SESS_PREFIX + (await sha256Hex(token)), "1", "EX", String(SESSION_TTL_SEC)], env);
      return json({ ok: true, token });
    }

    if (method === "POST" && action === "change-pin") {
      const rb = await readBody(request, env);
      if (rb.error) return fail(rb.status, rb.error);
      if (await overRateLimit(request, env)) return fail(429, "요청이 너무 많아요. 잠시 후 다시 시도해 주세요.");
      const current = String(rb.body.currentPin != null ? rb.body.currentPin : "").trim();
      const next = String(rb.body.newPin != null ? rb.body.newPin : "").trim();
      if (!current) return fail(400, "현재 비밀번호를 입력해 주세요.");
      if (!(await checkMainPin(current, env))) return fail(401, "현재 비밀번호가 맞지 않습니다.");
      if (!next) return fail(400, "새 비밀번호를 입력해 주세요.");
      if (next.length < PIN_MIN_LEN || next.length > PIN_MAX_LEN) return fail(400, "새 비밀번호는 " + PIN_MIN_LEN + "~" + PIN_MAX_LEN + "자로 입력해 주세요.");
      if (next === current) return fail(400, "현재 비밀번호와 다른 새 비밀번호를 입력해 주세요.");
      await redis(["SET", PIN_KEY, await makePinRecord(next)], env);
      return json({ ok: true });
    }

    /* ── 이 아래는 전부 세션 필요 ── */
    const sessKey = await sessionKeyFromRequest(request, env);
    if (!sessKey) return fail(401, "다이어리 문이 잠겨 있어요. 먼저 문을 열어 주세요.");

    if (method === "POST" && action === "logout") {
      await redis(["DEL", sessKey], env);
      return json({ ok: true });
    }

    if (method === "GET" && action === "session") return json({ ok: true });

    if (method === "GET" && action === "state") {
      const [diary, todos, memos, events, ledger, folders, photos] = await Promise.all([
        loadCollection("diary", env), loadCollection("todos", env), loadCollection("memos", env), loadCollection("events", env),
        loadCollection("ledger", env), loadCollection("folders", env), loadCollection("photos", env),
      ]);
      const secretFolderIds = new Set(folders.filter((f) => f.kind === "photo" && isSecretItem(f)).map((f) => f.id));
      return json({
        ok: true,
        today: seoulToday(),
        diary: diary.map((it) => stateView("diary", it)),
        todos: todos.map((it) => stripSecret(it)),
        memos: memos.map((it) => stateView("memos", it)),
        events: events.map((it) => stripSecret(it)),
        ledger: ledger.map((it) => stripSecret(it)),
        folders: folders.map((f) => ({ ...stripSecret(f) })),
        photos: photos.map((p) => secretFolderIds.has(p.folderId)
          ? { id: p.id, folderId: p.folderId, date: p.date || "", locked: true }
          : publicPhotoMeta(p)),
        usage: photoUsage(photos),
      });
    }

    if (method === "GET" && action === "export") {
      const [diary, todos, memos, events, ledger, folders, photos, pub] = await Promise.all([
        loadCollection("diary", env), loadCollection("todos", env), loadCollection("memos", env), loadCollection("events", env),
        loadCollection("ledger", env), loadCollection("folders", env), loadCollection("photos", env), loadPublic(env),
      ]);
      const fullPhotos = [];
      for (const p of photos) {
        const raw = await redis(["GET", PHOTO_PREFIX + p.id], env);
        let data = "";
        if (raw) {
          try { data = JSON.parse(await decryptStr(raw, env)).data || ""; } catch (e) { data = ""; }
        }
        fullPhotos.push({ ...publicPhotoMeta(p), data });
      }
      return json({
        ok: true, exportedAt: nowIso(), app: "hw-diary",
        public: pub,
        diary: diary.map((x) => stripSecret(x)),
        todos: todos.map((x) => stripSecret(x)),
        memos: memos.map((x) => stripSecret(x)),
        events: events.map((x) => stripSecret(x)),
        ledger: ledger.map((x) => stripSecret(x)),
        folders: folders.map((x) => stripSecret(x)),
        photos: fullPhotos,
      });
    }

    if (method === "POST" && action === "save") {
      const rb = await readBody(request, env);
      if (rb.error) return fail(rb.status, rb.error);
      const type = String(rb.body.type || "");
      if (!SAVE_TYPES.includes(type)) return fail(400, "저장할 항목 종류가 올바르지 않습니다.");
      if (!Array.isArray(rb.body.items)) return fail(400, "저장할 목록 형식이 올바르지 않습니다.");
      if (rb.body.items.length > MAX_ITEMS[type]) return fail(400, "항목이 너무 많아요. (최대 " + MAX_ITEMS[type] + "개)");
      const existing = await loadCollection(type, env);
      const oldById = new Map(existing.map((x) => [x.id, x]));
      const out = [];
      const seen = new Set();
      for (const raw of rb.body.items) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
        const id = cleanId(raw.id);
        if (raw._locked === true) {
          const old = id ? oldById.get(id) : null;
          if (old && !seen.has(id)) { out.push(old); seen.add(id); }
          continue;
        }
        const cleaned = await cleanItem(type, raw, id ? oldById.get(id) : null);
        if (cleaned.error) return fail(400, cleaned.error);
        if (seen.has(cleaned.item.id)) continue;
        seen.add(cleaned.item.id);
        out.push(cleaned.item);
      }
      await saveCollection(type, out, env);
      const view = type === "diary" || type === "memos" ? out.map((it) => stateView(type, it)) : out.map((it) => stripSecret(it));
      return json({ ok: true, type, items: view });
    }

    if (method === "POST" && action === "save-public") {
      const rb = await readBody(request, env);
      if (rb.error) return fail(rb.status, rb.error);
      const src = rb.body.public && typeof rb.body.public === "object" ? rb.body.public : rb.body;
      if (typeof src.title === "string" && src.title.trim().length > MAX_TITLE_LEN) return fail(400, "제목은 " + MAX_TITLE_LEN + "자 이하로 입력해 주세요.");
      if (typeof src.status === "string" && src.status.trim().length > MAX_STATUS_LEN) return fail(400, "한마디는 " + MAX_STATUS_LEN + "자 이하로 입력해 주세요.");
      if (typeof src.moodText === "string" && src.moodText.trim().length > MAX_MOOD_LEN) return fail(400, "오늘의 기분은 " + MAX_MOOD_LEN + "자 이하로 입력해 주세요.");
      if (typeof src.ddayLabel === "string" && src.ddayLabel.trim().length > MAX_DDAY_LABEL_LEN) return fail(400, "디데이 이름은 " + MAX_DDAY_LABEL_LEN + "자 이하로 입력해 주세요.");
      if (typeof src.ddayDate === "string" && src.ddayDate.trim() && !cleanYmd(src.ddayDate)) return fail(400, "디데이 날짜는 YYYY-MM-DD 형식으로 입력해 주세요.");
      if (src.ogImage && (typeof src.ogImage !== "string" || src.ogImage.length > MAX_OG_CHARS || !DATA_URL_RE.test(src.ogImage))) return fail(400, "미리보기 이미지 형식이 올바르지 않거나 너무 커요.");
      if (src.minimi && !isImageData(src.minimi)) return fail(400, "미니미 사진 형식이 올바르지 않거나 너무 커요.");
      if (src.titleImage && !isImageData(src.titleImage)) return fail(400, "타이틀 이미지 형식이 올바르지 않거나 너무 커요.");
      if (src.cursorImage && !isImageData(src.cursorImage)) return fail(400, "커서 이미지 형식이 올바르지 않거나 너무 커요.");
      if (typeof src.bgmUrl === "string") {
        const u = src.bgmUrl.trim();
        if (u && !(u.length <= 500 && (/^https?:\/\//i.test(u) || /^[A-Za-z0-9_-]{11}$/.test(u)))) return fail(400, "BGM 링크가 올바르지 않습니다.");
      }
      if (src.theme !== undefined && src.theme !== null) {
        if (typeof src.theme !== "object" || Array.isArray(src.theme)) return fail(400, "테마 색상 값이 올바르지 않습니다.");
        for (const k of THEME_KEYS) {
          if (src.theme[k] !== undefined && !isHexColor(src.theme[k])) return fail(400, "테마 색상 값이 올바르지 않습니다. (#RRGGBB)");
        }
      }
      if (src.stickers !== undefined && src.stickers !== null) {
        if (!Array.isArray(src.stickers)) return fail(400, "스티커 목록 형식이 올바르지 않습니다.");
        if (src.stickers.length > MAX_STICKERS) return fail(400, "스티커가 너무 많습니다. (최대 " + MAX_STICKERS + "개)");
        for (const st of src.stickers) {
          if (!st || typeof st !== "object" || !isImageData(st.src)) return fail(400, "스티커 이미지 형식이 올바르지 않거나 너무 큽니다.");
        }
      }
      if (src.visitManual !== undefined && src.visitManual !== null) {
        if (typeof src.visitManual !== "object" || Array.isArray(src.visitManual)) return fail(400, "TODAY/TOTAL 값이 올바르지 않습니다.");
        for (const k of ["today", "total"]) {
          const v = src.visitManual[k];
          if (v === undefined || v === null || v === "") continue;
          const n = Number(v);
          if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) return fail(400, "TODAY/TOTAL 은 0 이상의 정수만 입력할 수 있어요.");
        }
      }
      const clean = sanitizePublic({ ...(await loadPublic(env)), ...src, });
      clean.updatedAt = nowIso();
      await redis(["SET", PUBLIC_KEY, JSON.stringify(clean)], env);
      const visitRaw = await redis(["GET", VISIT_DAY_KEY], env);
      let visit = { today: 0, total: 0, date: seoulToday() };
      try {
        if (visitRaw) { const d = JSON.parse(visitRaw); if (d.date === visit.date) visit.today = Number(d.count) || 0; }
        visit.total = Number(await redis(["GET", VISIT_TOTAL_KEY], env)) || 0;
      } catch (e) {}
      const { ogImage: savedOgImage, ...pubOut } = clean;
      return json({ ok: true, public: { ...pubOut, ogImageSet: !!savedOgImage, visit } });
    }

    if (method === "POST" && action === "save-photo") {
      const rb = await readBody(request, env);
      if (rb.error) return fail(rb.status, rb.error);
      const src = rb.body.photo && typeof rb.body.photo === "object" ? rb.body.photo : {};
      const data = typeof src.data === "string" ? src.data : "";
      if (!DATA_URL_RE.test(data)) return fail(400, "사진 형식이 올바르지 않습니다. (WebP·JPEG·PNG만 저장할 수 있어요)");
      const bytes = b64Bytes(data);
      if (bytes > MAX_PHOTO_BYTES) return fail(413, "사진 한 장은 압축 후 250KB 이하만 저장할 수 있어요.");
      const photos = await loadCollection("photos", env);
      if (photos.length >= MAX_PHOTOS) return fail(400, "사진은 최대 " + MAX_PHOTOS + "장까지 저장할 수 있어요. 오래된 사진을 정리한 뒤 다시 시도해 주세요.");
      const usageBefore = photoUsage(photos);
      if (usageBefore.totalBytes + bytes > MAX_PHOTO_TOTAL_BYTES) return fail(413, "사진 저장 공간(20MB)이 가득 찼어요. 오래된 사진을 정리하거나 백업 후 삭제해 주세요.");
      const folderId = cleanId(src.folderId) || "";
      if (folderId) {
        const folders = await loadCollection("folders", env);
        if (!folders.some((f) => f.id === folderId && f.kind === "photo")) return fail(400, "선택한 사진 폴더를 찾을 수 없어요.");
      }
      const id = makeId("p");
      const meta = {
        id,
        folderId,
        date: cleanDate(src.date) || seoulToday(),
        caption: cleanLine(src.caption, 150),
        size: bytes,
        created: nowIso(),
      };
      await redis(["SET", PHOTO_PREFIX + id, await encryptStr(JSON.stringify({ id, data }), env)], env);
      photos.push(meta);
      await saveCollection("photos", photos, env);
      return json({ ok: true, photo: publicPhotoMeta(meta), usage: photoUsage(photos) });
    }

    if (method === "POST" && action === "delete-photo") {
      const rb = await readBody(request, env);
      if (rb.error) return fail(rb.status, rb.error);
      const id = cleanId(rb.body.id);
      if (!id) return fail(400, "사진 ID가 필요합니다.");
      const photos = await loadCollection("photos", env);
      const next = photos.filter((p) => p.id !== id);
      if (next.length === photos.length) return fail(404, "사진을 찾을 수 없습니다.");
      await saveCollection("photos", next, env);
      await redis(["DEL", PHOTO_PREFIX + id], env);
      return json({ ok: true, deleted: id, usage: photoUsage(next) });
    }

    if (method === "POST" && action === "photo") {
      const rb = await readBody(request, env);
      if (rb.error) return fail(rb.status, rb.error);
      const id = cleanId(rb.body.id);
      if (!id) return fail(400, "사진 ID가 필요합니다.");
      const photos = await loadCollection("photos", env);
      const meta = photos.find((p) => p.id === id);
      if (!meta) return fail(404, "사진을 찾을 수 없습니다.");
      if (meta.folderId) {
        const folders = await loadCollection("folders", env);
        const folder = folders.find((f) => f.id === meta.folderId && f.kind === "photo");
        if (folder && folder.secretPinHash) {
          if (await overRateLimit(request, env)) return fail(429, "요청이 너무 많아요. 잠시 후 다시 시도해 주세요.");
          const pin = String(rb.body.pin != null ? rb.body.pin : "").trim();
          if (!(await checkPinRecord(folder.secretPinHash, pin))) return fail(403, "비밀 폴더의 비밀번호가 맞지 않아요.");
        }
      }
      const raw = await redis(["GET", PHOTO_PREFIX + id], env);
      if (!raw) return fail(404, "사진 데이터를 찾을 수 없습니다.");
      let data = "";
      try { data = JSON.parse(await decryptStr(raw, env)).data || ""; } catch (e) { return fail(500, "사진을 복호화하지 못했습니다."); }
      return json({ ok: true, photo: { ...publicPhotoMeta(meta), data } });
    }

    if (method === "POST" && action === "unlock-item") {
      const rb = await readBody(request, env);
      if (rb.error) return fail(rb.status, rb.error);
      if (await overRateLimit(request, env)) return fail(429, "요청이 너무 많아요. 잠시 후 다시 시도해 주세요.");
      const kind = String(rb.body.kind || "");
      const id = cleanId(rb.body.id);
      const pin = String(rb.body.pin != null ? rb.body.pin : "").trim();
      if (!id) return fail(400, "항목 ID가 필요합니다.");

      if (kind === "diary" || kind === "memo") {
        const type = kind === "diary" ? "diary" : "memos";
        const items = await loadCollection(type, env);
        const item = items.find((x) => x.id === id);
        if (!item) return fail(404, "항목을 찾을 수 없습니다.");
        if (item.secretPinHash && !(await checkPinRecord(item.secretPinHash, pin))) return fail(401, "비밀번호가 맞지 않습니다.");
        return json({ ok: true, item: stripSecret(item) });
      }
      if (kind === "photoFolder") {
        const folders = await loadCollection("folders", env);
        const folder = folders.find((f) => f.id === id && f.kind === "photo");
        if (!folder) return fail(404, "폴더를 찾을 수 없습니다.");
        if (folder.secretPinHash && !(await checkPinRecord(folder.secretPinHash, pin))) return fail(401, "비밀번호가 맞지 않습니다.");
        const photos = await loadCollection("photos", env);
        return json({
          ok: true,
          folder: stripSecret(folder),
          photos: photos.filter((p) => p.folderId === id).map((p) => publicPhotoMeta(p)),
        });
      }
      return fail(400, "잠금 해제 종류가 올바르지 않습니다.");
    }

    return fail(404, "요청한 기능을 찾을 수 없습니다.");
  } catch (e) {
    return fail(500, "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.");
  }
}
