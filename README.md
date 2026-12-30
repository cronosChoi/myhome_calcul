# 마이홈 계산기 (놀러와! 마이홈 재료 교환 계산기)

- 라이브: https://myhome-calculator.pages.dev/
- 관리자: https://myhome-calculator.pages.dev/admin
- 호스팅: Cloudflare Pages 프로젝트 `myhome-calculator`

## 구성

- `index.html` — 계산기 본체 (시세 기준 교환 · 자유 교환 · 골드 거래 계산기 · 공지 · 피드백 폼). `?theme=` 파라미터가 있으면 공유된 테마를 읽기 전용 미리보기로 적용합니다. 5색(`bg,card,text,accent,border`)은 환영님 다이어리 미리보기, 8색(`bg,card,text,accentText,accent,accent2,sub,border`)은 서하의 심플키치 미리보기입니다.
- `hwanyeong.html` — 환영님 전용 다이어리 계산기 `♥환영이꺼♥` (`/hwanyeong`, 색상 커스텀·온글잎 박다현체·파스텔 수채화 UI·파스텔 입체 하트 장식·와이드 레이아웃). 외부 공유 딥링크는 항상 공개 주소(`/`)+`theme` 파라미터로 생성됩니다. 🔒 스킨 편집(암호 `0918`)을 풀고 「🌐 현재 꾸미기 모두에게 공개 저장」을 누르면 이 기기의 꾸미기(제목·한마디·TODAY/TOTAL·미니미·스티커·타이틀 이미지·BGM·테마 색·글꼴·커서)가 서버(`myhome:hwanyeong:profile`)에 올라가, 다른 사람이 `/hwanyeong`을 열었을 때 그 프로필을 읽기 전용으로 보여 줍니다. 이 기기에 꾸며 둔 내용이 있으면 서버 프로필로 덮어쓰지 않습니다.
- `seoha.html` — 서하님 전용 다크 미니멀 계산기 (`/seoha`, 8색 색상 커스텀·눈누 '그리운 예은체'·상단 검은 고양이 배너 아이콘). `localStorage(myhomeSeohaTheme)`에 색을 저장하고, 외부 공유 딥링크는 항상 공개 주소(`/`)+8색 `theme` 파라미터로 생성됩니다.
- `notices.json` — 두 페이지가 함께 불러오는 고정 공지(실패 시 기본 공지로 폴백)
- `admin.html` — 관리자 페이지 (Cloudflare Pages 기본 설정에서 `/admin` 으로 서빙됩니다)
- `catalog-base.json` — 기본 재료 73종과 기본 시세
- `feedback-thanks.html` — 피드백 접수 안내 페이지
- 「💌 개선 & 요구사항 보내기」 폼(`index.html`·`hwanyeong.html`·`seoha.html` 공통) — 닉네임(필수)·답변 받을 이메일(선택, `답변_이메일`)·문의 유형·내용(필수)·이미지 첨부(선택, `attachment`, `accept="image/*"`, 10MB 이하) 입력. 이미지가 없으면 FormSubmit AJAX(`/ajax/`)로 페이지 이동 없이 전송하고, 이미지가 있으면 `enctype="multipart/form-data"` 정식 POST로 `_next`=`https://myhome-calculator.pages.dev/feedback-thanks.html`로 전송합니다.
- `myhome_material_icons/` — 재료 아이콘 73종
- `assets/seoha-icon.png` — 서하님 계산기 상단 배너 아이콘(검은 고양이, 256×256)
- `functions/api/market.js` — Cloudflare Pages Function (`/api/market`)
  - `GET` — Upstash Redis(`myhome:machine`, `myhome:catalog`) 조회. 예전 0.1212… 시세로 저장된 `솜`은 기본가 0.4로 보정합니다.
  - `POST` — `Authorization: Bearer <ADMIN_PASSWORD>` 확인 후 `addItem` / `updateItem` / `analyze` / `save` 처리. 공개 조회 결과에는 `Cache-Control: no-store` 가 붙습니다.
- `functions/api/hwanyeong.js` — Cloudflare Pages Function (`/api/hwanyeong`, 환영님 미니홈피 공개 프로필)
  - `GET` — Redis `myhome:hwanyeong:profile`의 공개 프로필 JSON 반환(없으면 `{ ok: true, profile: null }`, `Cache-Control: no-store`).
  - `POST` — 바디 `{ password: "0918", profile: {...} }`. 암호가 틀리면 `401`, 바디가 2MB를 넘으면 `413`. 허용 필드(`title`, `momdi`, `visitManual`, `theme`, `font`, `fontScale`, `fontWeight`, `fontItalic`, `titleImage`, `minimiImage`, `stickers`, `bgmUrl`, `cursorMode`, `cursorImage`, `updatedAt`)만 검증해 저장하고 `{ ok: true, updatedAt }`를 반환합니다.

## Cloudflare Pages 환경변수 (Production 및 Preview)

| 이름 | 설명 |
| --- | --- |
| `KV_REST_API_URL` | Upstash Redis REST URL |
| `KV_REST_API_TOKEN` | Upstash Redis REST Token |
| `ADMIN_PASSWORD` | `/admin` 관리자 비밀번호 |
| `OPENAI_API_KEY`, `OPENAI_MODEL` (선택) | 관리자 페이지의 '사진 분석' 기능용 |

환경변수는 Cloudflare 대시보드의 Workers & Pages → `myhome-calculator` → Settings → Variables and Secrets 에서 관리합니다.

## 배포

```bash
wrangler pages deploy . --project-name=myhome-calculator --branch=main
```

`functions/` 폴더가 함께 업로드됩니다.

## 참고

- 이전 Vercel 배포(`api/market.js`, Vercel Node Functions)는 더 이상 사용하지 않습니다.
- 시세 데이터는 기존 Upstash Redis의 `myhome:machine`, `myhome:catalog` 키를 그대로 사용합니다. 환영님 미니홈피 공개 프로필은 `myhome:hwanyeong:profile` 키에 저장합니다.
