import baseCatalog from "../../catalog-base.json";
const names = baseCatalog.map(i => i.name);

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
  return json({ error }, status);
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

export async function onRequest(context) {
  const { request, env } = context;
  try {
    if (request.method === "GET") {
      const d = await redis(["GET", "myhome:machine"], env);
      const c = await redis(["GET", "myhome:catalog"], env);
      const list = c ? JSON.parse(c) : [];
      for (const i of list) {
        if (i && i.name === "솜" && Math.abs(Number(i.normal) - 0.1212121212121212) < 1e-6) {
          const b = baseCatalog.find(x => x.name === "솜");
          if (b) {
            i.normal = b.normal;
            i.high = b.high;
          }
        }
      }
      return json({ ...(d ? JSON.parse(d) : {}), catalog: list });
    }
    if (request.method !== "POST") return empty(405);
    if (!env.ADMIN_PASSWORD || request.headers.get("authorization") !== "Bearer " + env.ADMIN_PASSWORD) return fail(401, "관리자 인증 실패");
    let b = {};
    try { b = (await request.json()) || {}; } catch (e) { b = {}; }
    const cr = await redis(["GET", "myhome:catalog"], env);
    const catalog = cr ? JSON.parse(cr) : [];
    const allowed = names.concat(catalog.map(i => i.name));
    if (b.action === "addItem" || b.action === "updateItem") {
      const editing = b.action === "updateItem";
      const name = String(b.name || "").trim(), category = String(b.category || "").trim(), normal = Number(b.normal), high = Number(b.high);
      const base = baseCatalog.find(i => i.name === name), previous = catalog.find(i => i.name === name), existing = previous || base;
      if (editing && !existing) return fail(400, "수정할 재료를 찾을 수 없습니다. 목록을 새로고침하세요.");
      if (!editing && existing) return fail(400, "이미 등록된 재료명입니다. 기존 재료 수정에서 변경하세요.");
      if (!/^[가-힣a-zA-Z0-9 ()-]{1,40}$/.test(name) || !/^[가-힣a-zA-Z0-9 /()-]{1,30}$/.test(category) || !Number.isFinite(normal) || !Number.isFinite(high) || normal <= 0 || high < normal || high > 100000) return fail(400, "재료명, 분류, 기본가 및 상한가를 확인하세요.");
      if (!editing && catalog.filter(i => !names.includes(i.name)).length >= 100) return fail(400, "추가 재료 한도 도달");
      const uploaded = String(b.image || "");
      if (uploaded && (!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(uploaded) || uploaded.length > 80000)) return fail(400, "이미지 형식 또는 크기 오류");
      const image = uploaded || existing?.image || base?.image;
      if (!image) return fail(400, "재료 이미지를 선택하세요.");
      let recipe = existing?.recipe || null;
      if (Object.hasOwn(b, "recipe")) {
        recipe = null;
        if (b.recipe !== null) {
          const r = b.recipe;
          if (!r || !Array.isArray(r.ingredients) || !r.ingredients.length || r.ingredients.length > 40 || !Number.isSafeInteger(r.output) || r.output < 1 || r.output > 1000000 || ![0.1, 0.01, 0.001, 0.0001].includes(r.rounding) || ![r.normalMarkup, r.highMarkup].every(v => Number.isFinite(v) && v >= 0 && v <= 1000)) return fail(400, "제작법 설정을 확인하세요.");
          const seen = new Set();
          for (const x of r.ingredients) {
            if (!x || x.name === name || !allowed.includes(x.name) || seen.has(x.name) || !Number.isSafeInteger(x.qty) || x.qty < 1 || x.qty > 1000000) return fail(400, "제작 재료는 중복 없이 수량을 입력하세요. 자기 자신은 재료로 사용할 수 없습니다.");
            seen.add(x.name);
          }
          recipe = { ingredients: r.ingredients.map(x => ({ name: x.name, qty: x.qty })), output: r.output, normalMarkup: r.normalMarkup, highMarkup: r.highMarkup, rounding: r.rounding };
        }
      }
      const item = { ...(base || {}), ...(previous || {}), name, category, normal, high, image, icon: existing?.icon || "📦", bg: existing?.bg || "#EFE7D8", border: existing?.border || "#C4D2BF", recipe };
      const next = catalog.filter(i => i.name !== name).concat(item);
      // Avoid overwriting another administrator's concurrent catalog changes.
      const written = await redis(["EVAL", "local v=redis.call('GET',KEYS[1]); if (v or '') ~= ARGV[1] then return 0 end; redis.call('SET',KEYS[1],ARGV[2]); return 1", 1, "myhome:catalog", cr || "", JSON.stringify(next)], env);
      if (Number(written) !== 1) return fail(409, "다른 변경 사항이 먼저 저장되었습니다. 목록을 새로고침한 후 다시 저장하세요.");
      return json({ ok: true, item });
    }
    if (b.action === "analyze") {
      if (!Array.isArray(b.images) || !b.images.length || b.images.length > 4) return fail(400, "사진 1~4장 필요");
      const r = await fetch("https://api.openai.com/v1/chat/completions", { method: "POST", headers: { Authorization: "Bearer " + env.OPENAI_API_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ model: env.OPENAI_MODEL || "gpt-4.1-mini", response_format: { type: "json_object" }, messages: [{ role: "user", content: [{ type: "text", text: "Identify visible reward materials and quantities, distinguish gold and heart machines by payment buttons. Gold machine means the purchase button costs gold coins (e.g. 10,000 or 100,000); heart machine means purchase button costs hearts or heart tickets. Do not classify by reward icons. Ignore all currency rewards including gold coin bags, gold coins, heart points, gems, and amounts such as 5000. The material 금 means gold ore only, never currency. Ignore decorations and uncertain items. Material quantities must be integers 1 to 99; use zero for absent machine types. Allowed names: " + allowed.join(",") + ". Return JSON {rows:[{name, gold:0, heart:0}]} with maximum quantity per machine, no duplicates." }, ...b.images.map(url => ({ type: "image_url", image_url: { url } }))] }] }) });
      if (!r.ok) throw Error("AI 분석 실패: " + r.status);
      const d = await r.json();
      return json(JSON.parse(d.choices[0].message.content));
    }
    if (b.action === "save") {
      const rates = {};
      for (const [n, v] of Object.entries(b.rates || {})) {
        if (allowed.includes(n) && Number.isFinite(v) && v >= 0 && v <= 50) rates[n] = v;
      }
      if (!Number.isFinite(Date.parse(b.until))) throw Error("종료일 필요");
      const raw = await redis(["GET", "myhome:machine"], env);
      const prev = raw ? JSON.parse(raw) : {};
      const notices = Array.isArray(prev.notices) ? prev.notices : (prev.until && prev.rates ? [{ id: "legacy:" + prev.until + ":" + JSON.stringify(prev.rates), rates: prev.rates, until: prev.until }] : []);
      const same = prev.until === b.until && JSON.stringify(Object.entries(prev.rates || {}).sort()) === JSON.stringify(Object.entries(rates).sort());
      if (!same) notices.unshift({ id: crypto.randomUUID(), created: new Date().toISOString(), rates, until: b.until });
      await redis(["SET", "myhome:machine", JSON.stringify({ rates, until: b.until, notices })], env);
      return json({ ok: true });
    }
    return empty(400);
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}
