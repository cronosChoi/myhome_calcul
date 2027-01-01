# 마이홈 계산기 (놀러와! 마이홈 재료 교환 계산기)

- 라이브: https://myhome-calculator.pages.dev/
- 관리자: https://myhome-calculator.pages.dev/admin
- 호스팅: Cloudflare Pages 프로젝트 `myhome-calculator`

## 구성

- `index.html` — 계산기 본체 (시세 기준 교환 · 자유 교환 · 골드 거래 계산기 · 공지 · 피드백 폼). `?theme=` 파라미터가 있으면 공유된 테마를 읽기 전용 미리보기로 적용합니다. 5색(`bg,card,text,accent,border`)은 환영님 다이어리 미리보기, 8색(`bg,card,text,accentText,accent,accent2,sub,border`)은 서하의 심플키치 미리보기입니다.
- `hwanyeong.html` — **폐쇄된 구 환영님 전용 주소** (`/hwanyeong`) — 「폐쇄된 페이지입니다. 새 전용 링크를 이용해 주세요.」 안내만 표시합니다(새 링크·리다이렉트 없음, 2026-12-31).
- `hw-u6wb7u.html` — 환영님 새 전용 다이어리 계산기 `♥환영이꺼♥` (`/hw-u6wb7u`, 색상 커스텀·기본 폰트 교보손글씨 2024 박서우·파스텔 수채화 UI·파스텔 입체 하트 장식·와이드 레이아웃). 공유 딥링크는 이 페이지의 읽기 전용 관람 링크(`/hw-u6wb7u?view=1&…&theme=…`)로 생성되며, 딥링크로 들어온 방문자가 품목·수량·시세 기준·흥정·모드 등 계산을 한 번이라도 수정하면 그때부터 공유 링크가 일반 계산기(`https://myhome-calculator.pages.dev/?…`)로 생성됩니다(2026-12-31). 오른쪽 사이드바는 `냥시에게 문의하기`(클릭 시 건의 모달) 1칸이고 왼쪽 미니미 카드와 같은 높이로 채워집니다. 2027-01-01 환영님 요청으로 계산기는 계산기에 충실하도록 방명록·BGM UI(사이드바 BGM 카드·방명록 버튼/모달, 스킨 편집의 유튜브 BGM 항목)를 모두 빼냈고, `functions/api/guestbook.js`·Redis 방명록 데이터·`/api/hwanyeong` 프로필 백엔드는 그대로 보존합니다. 상단에 `🌙 다크`/`☀️ 라이트` 토글(`myhomeHwDark`)로 다크 팔레트(현재 테마 색 기준으로 파생)를 켤 수 있습니다. 🔒 스킨 편집(암호 `0918`)을 풀고 「🌐 현재 꾸미기 모두에게 공개 저장」을 누르면 이 기기의 꾸미기(제목·한마디·TODAY/TOTAL·미니미·스티커·타이틀 이미지·테마 색·글꼴·커서)가 서버(`myhome:hwanyeong:profile`)에 올라가, 다른 사람이 `/hw-u6wb7u`를 열었을 때 그 프로필을 읽기 전용으로 보여 줍니다. 이 기기에 꾸며 둔 내용이 있으면 서버 프로필로 덮어쓰지 않습니다. 재료 선택창 즐겨찾기는 22×22px 인라인 SVG 하트입니다 — 즐겨찾기 전에는 빈 하트(테두리만), 후에는 현재 테마 강조색으로 채워진 하트(라이트·다크·커스텀 테마 자동 연동). 냥시에게 문의하기 칸 아이콘은 `assets/hw-nyangsi-icon.webp`(첨부 사진을 얼굴 중심 256×256으로 크롭). 계산기의 방명록 버튼·모달은 제거됐고, 방명록 백엔드(`/api/guestbook`, 줄바꿈 보존 포함)와 기존 데이터는 보존합니다(2027-01-01). 2027-01-01 저녁 환영님 요청으로 **기본 폰트를 눈누 `교보손글씨 2024 박서우`(공식 CDN `@font-face`, `KyoboHandwriting2024psw`)**로 바꾸고(예전 기본값 `dahyeon` 은 `kyobo2024` 로 자동 이전), **제목 상단 아이콘(titleImage) 등록·삭제·표시 UI를 제거**했습니다. 링크 공유 미리보기(`og:image`)는 이제 titleImage 대신 **미니미 사진(`myhomeHwMinimi`)** + 현재 테마색으로 1200×630 카드를 자동 합성하고, 미니미 사진이 없으면 기본 미리보기를 씁니다. Redis·localStorage 의 기존 `titleImage` 값은 지우지 않으며 화면에만 표시하지 않습니다. 2027-01-01 밤 환영님 요청 추가: 상단 오른쪽 `TODAY IS...` 문구를 빼고 **한국시간(KST) 실시간 날짜·시계**(`YYYY.MM.DD (요일) HH:MM`, 예: `2027.01.01 (금) 20:15` — 기기 시간대와 무관하게 KST 기준, 1초마다 갱신하는 알약 모양 `.hw-cy-clock`)로 바꿨고, 오른쪽 사이드바에 냥시에게 문의하기 아래 **`환영에게 문의하기`** 칸(`#hwHwanyeongBtn`, `assets/hw-inquiry-icon.webp` 재사용, `https://open.kakao.com/o/s6U4ky3i` 새 창)을 추가해 두 칸이 왼쪽 미니미 카드 높이에 맞춰 세로로 쌓입니다(데스크톱 176px 사이드바·390px 모바일 모두).
- `seoha.html` — 서하님 전용 다크 미니멀 계산기 (`/seoha`, 8색 색상 커스텀·눈누 '온글잎 류류체'·상단 검은 고양이 배너 아이콘, 재료 선택창 즐겨찾기는 하트 아이콘 `assets/seoha-fav-off.png`(미클릭)·`assets/seoha-fav-on.png`(클릭됨)). `localStorage(myhomeSeohaTheme)`에 색을 저장하고, 외부 공유 딥링크는 항상 공개 주소(`/`)+8색 `theme` 파라미터로 생성됩니다.
- `hw-diary-q8m4v2.html` — 환영님 미니홈피 다이어리 (`/hw-diary-q8m4v2`, 문 앞 공개 화면 + PIN 인증 후 일기·사진·가계부·설정). 2027-01-01 문 앞 화면의 `방명록·냥시에게 문의하기` 줄과 `🔐 다이어리 문 열기` 사이에 독립된 3칸 `🤝 맞친구해요 → 🏰 협회구해요 → 🙋 협회원구해요` 버튼을 두고(각 글 수 배지), 누르면 방명록을 거치지 않고 해당 게시판 전용 모달(`#boardModal`: 제목·글 수·줄바꿈 목록·닉네임/내용 작성·문 열림 세션 삭제)이 바로 열립니다. 방명록 모달(`#guestModal`)은 방명록 글만 보여 주며, 문 열린 화면 헤더의 💌 방명록 옆 `🎵 BGM` 아이콘은 재생·일시정지·정지·음소거·볼륨 슬라이더 미니 패널을 열어 문 앞 BGM(YouTube 플레이어)과 같은 상태·설정 볼륨(`bgmVolume`, 문 열린 세션에서 `save-public`으로 저장)에 연동됩니다. 2027-01-01 환영님 요청으로 달력 위에 **연도(1990~2050)·월 드롭다운 + 날짜 입력 + 이동/오늘 버튼**(`.cal-jump`)을 두어 작년·먼 미래로 바로 점프할 수 있고, 일정 추가/수정 폼에 **파스텔 동글몽글 인라인 SVG 아이콘 16종**(케이크·하트·체크·별·리본·선물·꽃·반짝이·메모·커피·게임·여행·약·코인·구름·고양이발, `EVENT_ICON_SVG`) + 없음 팔레트를 넣어 고른 아이콘이 달력 날짜 칸(최대 2개, 나머지는 점)과 그날 일정 목록·다가오는 기념일에 표시됩니다(일정 `icon` 필드, 서버 `cleanEventIcon` `^[a-z0-9_-]{1,24}$` 검증, 아이콘 없는 기존 일정은 점으로 그대로 표시). **사진첩 탭·화면·라이트박스·업로드 UI는 제거**했고(js `renderPhotos` 등 삭제), 사진 데이터와 `/api/hw-diary` 사진 API·Redis 데이터는 그대로 보존합니다. **냥시에게 문의하기 모달에 이미지 첨부**(최대 8장, 썸네일 미리보기·개별 삭제, 긴 변 1280px 자동 압축, 합계 3.0MB 제한 — 계산기 건의 폼과 동일)를 추가해 `POST /api/feedback`의 `images`로 전송합니다. 2027-01-01 저녁 환영님 요청 8종 반영: 문 앞 안내 `♥ 다이어리는 환영님만 열 수 있어요 ♥`, 비밀번호 모달 `♥ 어서오세요 환영님 ♥`, 상단 `♡ MINI HOMEPI`·하단 `♡ 환영님만의 미니홈피 다이어리 ♡` 제거, 다크모드 버튼을 카드 안쪽 우측 상단(`.front-card-top`)으로 이동, 문 앞 버튼 줄을 `[방명록][냥시에게 문의하기][환영에게 문의하기]` 3칸으로 바꾸고 `환영에게 문의하기`는 `https://open.kakao.com/o/s6U4ky3i` 새 창 링크(`assets/hw-inquiry-icon.webp`, 160×160), 기본 폰트를 `교보손글씨 2024 박서우`(legacy `dahyeon`→`kyobo2024`)로 변경, ⚙️ 설정 폰트 섹션에 **웹폰트 링크 입력·적용·해제**(`https://` CSS 링크 / 눈누 `@font-face` 코드 / 폰트 파일 URL — 이 기기에만 저장, 계산기와 같은 방식)를 추가했습니다. 다이어리의 기존 `타이틀(배지) 이미지` 업로드 기능은 그대로 둡니다(현재 공개값 없음). 2027-01-01 밤 환영님 추가 요청 반영: 문 앞 카드 프로필 오른쪽 위에 **미니 위젯 3종** — ① `오늘의 기분` 배지(`moodText`, 프리셋 8종+직접 입력 12자, 빈 값이면 숨김·기본값 `설렘`) ② 실시간 한국시간 시계(`HH:MM`)·날짜(`MM.DD (요일)`) + 디데이 배지(`ddayLabel` 16자·`ddayDate` `YYYY-MM-DD` → `D-10`/`D+36`/`D-Day`, 날짜 비우면 시계만) ③ 방문자 하트 버튼(`POST /api/hw-diary?action=like`, `♡ 0`→`♥ 1`, 하루 1회 `localStorage(hwDiaryLikedDate)`·KST 기준, 통통 튀는 애니메이션). 데스크톱은 3번째 그리드 열(116px), 480px 이하는 프로필 아래 가로 줄로 배치되며 디데이가 있으면 시계가 아래 줄 전체 폭으로 내려갑니다. ⚙️ 설정에 `💗 오늘의 기분 · 디데이 배지` 와 `🔗 링크 공유 미리보기 (og:image · 1200×630)` 카드(미니미 사진+테마색 자동 합성 미리보기, 계산기와 같은 합성기)를 추가하고, `공개 메인 저장` 시 `ogImage`(JPEG dataURL, 최대 420,000자)를 합성해 함께 저장합니다(미니미 없으면 빈 값 → 기본 미리보기; 합성 실패 시 기존 저장값 유지). `GET /api/hw-diary?scope=public` 은 `ogImage` 본문 대신 `ogImageSet` 만 내려주고 최상위에 `likes` 를 함께 반환합니다. 2027-01-01 밤 환영님 요청 추가: 문 앞 시계 카드 안을 **첫 줄 날짜·시계 / 둘째 줄 디데이**로 정리(`.fw-clock-row` + 아래 `.fw-dday`), **타이틀(배지) 사진 업로드·삭제 UI와 문 앞 배지 표시 제거**(Redis 값·og:image 미니미 합성은 유지), 달력 날짜 이동의 잘리던 date 입력 글자 칸을 **파스텔 SVG 달력 아이콘 버튼**(`.cj-date-btn`, 숨은 date input을 덮어 누르면 네이티브 선택기 → 고르면 `change`에 바로 점프)으로 교체, 문 열린 화면 헤더를 프로필 줄 + **12종 상단 툴바**(`#innerToolbar`, `data-tb` 순서: TODAY/TOTAL → 날짜·시계 → 디데이 → 하트 → BGM → 방명록 → 맞친구해요 → 협회원구해요 → 협회구해요 → 냥시에게 문의하기 → 다크/라이트 → 문 닫기)로 개편해 문 앞과 같은 값(방문 수·시계·디데이·하트 수·하트 상태·배지 글 수)을 공유하고 각 버튼이 기존 모달·토글을 엽니다. 520px 이하에서는 `.it-break` 로 첫 줄에 상태 4종, 둘째 줄에 아이콘 8종이 오도록 두 줄로 나눕니다. 2027-01-01 밤 환영님 요청으로 문 앞 카드 프로필을 모바일 3줄 구조로 재배치했습니다 — ① 미니미 + 제목·한마디 ② `TODAY N` · `TOTAL N` · 글자 없는 동그란 다크/라이트 아이콘 버튼(`🌙`/`☀️`, `.front-dark-ico`, 맨 위 `.front-card-top` 제거) ③ `하트(♡ N)` · `오늘의 기분(♡ 설렘)` · `디데이(라벨 캡션 + D+36)` · `날짜·시계(27.01.01 + 20:50)` 4칸을 같은 폭·같은 높이의 한 줄로(디데이나 기분이 비면 남은 칸이 자동으로 균등 3칸). 문 앞 날짜는 `YY.MM.DD`로 바꾸고 문 안 상단 툴바는 기존 `MM.DD (요일)` 그대로입니다.
- `notices.json` — 두 페이지가 함께 불러오는 고정 공지(실패 시 기본 공지로 폴백)
- `admin.html` — 관리자 페이지 (Cloudflare Pages 기본 설정에서 `/admin` 으로 서빙됩니다)
- `catalog-base.json` — 기본 재료 73종과 기본 시세
- `feedback-thanks.html` — 피드백 접수 안내 페이지
- 「💌 개선 & 요구사항 보내기」 폼(`index.html`·`hw-u6wb7u.html`·`seoha.html` 공통) — 닉네임(필수)·답변 받을 이메일(선택, `답변_이메일`)·문의 유형·내용(필수)·이미지 첨부(선택, `accept="image/*"`, 최대 8장) 입력. 첨부 이미지는 전송 전에 브라우저에서 긴 변 1280px 이하·WebP(미지원 시 JPEG)로 자동 압축되고, 압축 후 합계 3.0MB 이하까지 첨부할 수 있습니다. 전송은 자체 서버 `POST /api/feedback`(JSON, `images: [{ name, data: dataURL }]`)으로 하며 성공 시 폼이 초기화됩니다.
- `myhome_material_icons/` — 재료 아이콘 73종
- `assets/seoha-icon.png` — 서하님 계산기 상단 배너 아이콘(검은 고양이, 256×256)
- `assets/seoha-fav-off.png`(진한 핑크) · `assets/seoha-fav-on.png`(연한 파스텔) — 서하님 계산기 즐겨찾기 하트 아이콘(투명 PNG 128×128, 하트 바운딩 박스 118×104 동일). `seoha.html`은 미클릭 off / 클릭 on 로 적용됩니다. 환영님 새 페이지(`hw-u6wb7u.html`)는 2026-12-31부터 인라인 SVG 하트를 씁니다.
- `assets/hw-nyangsi-icon.webp` — 환영님 새 페이지 「냥시에게 문의하기」 아이콘(256×256 WebP, 건의 첨부 사진을 얼굴 중심 정사각 크롭).
- `assets/hw-inquiry-icon.webp` — 환영님 다이어리 문 앞 「환영에게 문의하기」 아이콘(2027-01-01 환영님이 보낸 사진을 160×160 WebP로 축소, `open.kakao.com/o/s6U4ky3i` 오픈톡 링크 연결).
- `assets/hw-heart-mint.svg`·`hw-heart-mint-{32,180,192,512}.png` · `assets/hw-heart-lavender.svg`·`hw-heart-lavender-{32,180,192,512}.png` — 환영님 계산기(`/hw-u6wb7u`, 파스텔 민트)와 다이어리(`/hw-diary-q8m4v2`, 파스텔 라벤더)의 동글동글 하트 파비콘·홈화면 바로가기 아이콘(2027-01-01). 각 페이지 `<head>`에 `rel="icon"`(SVG·PNG 32·192), `apple-touch-icon`(180), `manifest`(`assets/manifest-hw-calc.json`·`assets/manifest-hw-diary.json`)를 연결합니다.
- `assets/hw-og-default.png` — 환영님 새 페이지 기본 링크 공유 미리보기(og:image) 이미지(1200×630 PNG, 밝은 핑크·화이트 파스텔 + 중앙 기본 아이콘(집+하트)·타이틀 프레임). 2027-01-01부터 클라이언트가 **미니미 사진**과 현재 테마색으로 밝고 맑게 보정한 1200×630 카드(중앙 안전 영역 500×500)를 합성해 `profile.ogImage`로 저장합니다(미니미 사진이 없으면 이 기본 미리보기).
- `functions/api/market.js` — Cloudflare Pages Function (`/api/market`)
  - `GET` — Upstash Redis(`myhome:machine`, `myhome:catalog`) 조회. 예전 0.1212… 시세로 저장된 `솜`은 기본가 0.4로 보정합니다.
  - `POST` — `Authorization: Bearer <ADMIN_PASSWORD>` 확인 후 `addItem` / `updateItem` / `analyze` / `save` 처리. 공개 조회 결과에는 `Cache-Control: no-store` 가 붙습니다.
- `functions/api/hwanyeong.js` — Cloudflare Pages Function (`/api/hwanyeong`, 환영님 미니홈피 공개 프로필)
  - `GET` — Redis `myhome:hwanyeong:profile`의 공개 프로필 JSON 반환(없으면 `{ ok: true, profile: null }`, `Cache-Control: no-store`).
  - `POST` — 바디 `{ password: "0918", profile: {...} }`. 암호가 틀리면 `401`, 바디가 2MB를 넘으면 `413`. 허용 필드(`title`, `momdi`, `visitManual`, `theme`, `font`, `fontScale`, `fontWeight`, `fontItalic`, `titleImage`, `ogImage`, `minimiImage`, `stickers`, `bgmUrl`, `cursorMode`, `cursorImage`, `updatedAt`)만 검증해 저장하고 `{ ok: true, updatedAt }`를 반환합니다. `ogImage`는 링크 공유 미리보기(1200×630 JPEG/PNG/WebP dataURL, 최대 420,000자)이고, `GET` 응답에서는 용량이 커서 빼고 `profile.ogImageSet`(boolean)만 알려 줍니다.
- `functions/api/hw-og-image.js` — Cloudflare Pages Function (`/api/hw-og-image`, 환영님 링크 공유 미리보기 이미지): 공개 프로필의 `ogImage`가 있으면 그 바이너리(JPEG/PNG/WebP)를, 없으면 기본 미리보기 `assets/hw-og-default.png`(1200×630 PNG)를 반환합니다. `?v=<updatedAt ms>` 캐시 버스팅(`?v=default`는 기본 이미지), `X-Hw-Og-Source: custom|default` 헤더.
- `functions/api/hw-diary-og-image.js` — Cloudflare Pages Function (`/api/hw-diary-og-image`, 환영님 다이어리 링크 공유 미리보기 이미지): 공개 위젯(`myhome:hwdiary:public`)의 `ogImage`가 있으면 그 바이너리(JPEG/PNG/WebP, 1200×630)를, 없으면 `/assets/hw-og-default.png`를 반환합니다. `?v=<updatedAt ms>` 캐시 버스팅(`?v=default`는 기본 이미지), `X-Hw-Diary-Og-Source: custom|default` 헤더.
- `functions/hw-diary-q8m4v2.js` — Cloudflare Pages Function (`/hw-diary-q8m4v2`): 정적 `hw-diary-q8m4v2.html`을 `HTMLRewriter`로 변환해 현재 공개 위젯의 제목·한마디·`og:image`(`…/api/hw-diary-og-image?v=<updatedAt ms|default>`)·`og:image:type`·`og:url`·`twitter:*` 메타를 동적으로 주입합니다(HTML `Cache-Control: no-store`). 정적 HTML에는 기본 미리보기 메타가 폴백으로 들어 있습니다.
- `functions/hw-u6wb7u.js` — Cloudflare Pages Function (`/hw-u6wb7u`): 정적 `hw-u6wb7u.html`을 `HTMLRewriter`로 변환해 현재 공개 프로필의 제목·한마디·`og:image`·`og:image:type`·`twitter:*` 메타를 동적으로 주입합니다(`og:image` = `https://myhome-calculator.pages.dev/api/hw-og-image?v=<updatedAt ms|default>`, HTML 응답은 `Cache-Control: no-store`). 정적 HTML에는 기본 미리보기(og:title/og:description/og:image=`/assets/hw-og-default.png`/og:image:width=1200/og:image:height=630/twitter:card=summary_large_image)가 폴백으로 들어 있습니다.
- `functions/api/feedback.js` — Cloudflare Pages Function (`/api/feedback`, 건의/문의 함)
  - `POST` — 공개 제출(인증 없음). JSON `{ nickname, type, email, content, page, images: [{ name, data(dataURL) }] }`. `nickname`·`content` 필수, `type`은 「개선 요청/기능 추가/오류 신고/시세 수정/기타」 외에는 `기타`, `page`는 `index`·`hwanyeong`·`seoha`(그 외 `other`), `images`는 PNG·JPG·WebP dataURL 최대 8장·장당 900,000자·합계 약 3.2MB. 형식 오류는 `400`, 용량 초과(본문 4MB 초과 포함)는 `413`. 성공 시 `201 { ok: true, id, created }` (`id` 형식 `{timestamp}_{random}`).
  - `GET` — **관리자 인증 필수**(`Authorization: Bearer <ADMIN_PASSWORD>`, 없거나 틀리면 `401`). `?limit=100`(최대 200)·`?status=open|done` 목록(최신순, 이미지 데이터 제외 `images: [{ name, type, size }]` 메타만) → `{ ok: true, total, count, items }`. `?include_images=1` 이면 목록에 이미지 dataURL 포함. `?id={id}` 이면 단건 상세 `{ ok: true, item }`(이미지 dataURL 포함).
  - `PATCH` — 관리자 인증 필수. JSON `{ id, status: "done" | "open" }` → `{ ok: true, item }`.
  - `DELETE` — 관리자 인증 필수. `?id={id}`(또는 JSON `{ id }`) → 건의·첨부 이미지 키 삭제 + 목록에서 제거 → `{ ok: true, deleted, removedIndex }`.
  - Redis 키: `myhome:feedback:ids`(최신순 ID 목록, LPUSH), `myhome:feedback:item:{id}`(메타데이터 JSON), `myhome:feedback:img:{id}:{i}`(이미지 dataURL, 0-based).
- `functions/api/guestbook.js` — Cloudflare Pages Function (`/api/guestbook`, 환영님 미니홈피 💌 방명록)
  - `GET` — 공개 조회(인증 없음). `?limit=50`(최대 100, 최신순) → `{ ok: true, total, count, items: [{ id, nickname, message, created, ts }] }` (공개 필드만).
  - `POST` — 공개 작성(인증 없음). JSON `{ nickname, message }` — 앞뒤 공백 trim·제어문자 제거(내용은 줄바꿈 `\n` 보존, 3줄 이상 연속 빈 줄은 2줄까지) 후 닉네임 24자·내용 200자까지, 빈 값 `400`, 본문 8KB 초과 `413`. 서버는 plain text 그대로 저장하며 화면 표시는 `textContent` 로만 합니다. 같은 닉네임·내용을 2분 안에 다시 남기면 `429`, IP 해시 기준 분당 12건 초과 시 `429`, 보관 상한 300건을 넘으면 오래된 글부터 정리. 성공 시 `201 { ok: true, item: { id, nickname, message, created, ts } }`.
  - `DELETE` — **환영님 편집 암호 `0918` 또는 `ADMIN_PASSWORD` 인증 필수**(없거나 틀리면 `401`). `?id={id}` + JSON `{ id, password }` 또는 `Authorization: Bearer <pw>`. → `{ ok: true, deleted, removedIndex }` (없는 글 `404`).
  - Redis 키: `myhome:hwanyeong:guestbook:ids`(최신순 ID 목록, LPUSH), `myhome:hwanyeong:guestbook:item:{id}`(방명록 JSON), `myhome:hwanyeong:guestbook:rl:{ipHash}`(요청 제한 카운터 — 원본 IP 대신 SHA-256 해시).
- `functions/api/hw-diary.js` — Cloudflare Pages Function (`/api/hw-diary`, 환영님 미니홈피 다이어리: 공개 위젯 `scope=public`·방명록 `scope=guestbook`·암호화 저장 + PIN 인증)
  - 방명록·구인 게시판(`scope=guestbook`): `GET ?category=&limit=` → `{ ok, category, total, count, items:[{ id, nickname, message, category, created, ts }] }`, `POST { nickname, message, category? }`, `DELETE ?id=`(다이어리 문 열린 세션 토큰 또는 `ADMIN_PASSWORD`). `category` ∈ `guestbook`(기본 💌 방명록) · `guild_seek`(🏰 협회구해요) · `member_seek`(🙋 협회원구해요) · `friend_seek`(🤝 맞친구해요). category 가 없는 예전 글은 `guestbook` 으로 취급합니다. 내용은 줄바꿈 `\n` 을 그대로 보존하고 화면은 `textContent` 로만 렌더합니다. 목록 키는 `myhome:hwdiary:guestbook:ids`(guestbook) · `myhome:hwdiary:guestbook:ids:<category>`(나머지), 글은 `myhome:hwdiary:guestbook:item:{id}`(2027-01-01).
  - 공개 하트(`POST ?action=like`, 인증 없음): Redis `myhome:hwdiary:likes` INCR → `{ ok:true, likes }`. IP 해시 기준 분당 12회 제한(`myhome:hwdiary:like:rl:<ipHash>`), 초과 시 `429`. `GET ?scope=public` 최상위 `likes` 로 현재 수를 함께 내려줍니다(2027-01-01).
  - 공개 위젯(`save-public`): `moodText`(12자)·`ddayLabel`(16자)·`ddayDate`(실제 달력 날짜 `YYYY-MM-DD`)·`ogImage`(JPEG/PNG/WebP dataURL, 최대 420,000자) 추가 검증·저장. `GET ?scope=public` 은 `ogImage` 본문 대신 `ogImageSet` 만 내려줍니다(2027-01-01).
  - 일정(`action=save` `type=events`): 항목에 `icon`(파스텔 SVG 아이콘 id)을 저장하며 `cleanEventIcon` 으로 `^[a-z0-9_-]{1,24}$` 만 허용하고 그 외는 빈 값으로 저장합니다. `icon` 이 없는 기존 일정도 그대로 읽힙니다(2027-01-01).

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
- 시세 데이터는 기존 Upstash Redis의 `myhome:machine`, `myhome:catalog` 키를 그대로 사용합니다. 환영님 미니홈피 공개 프로필은 `myhome:hwanyeong:profile` 키에, 💌 방명록은 `myhome:hwanyeong:guestbook:*` 키에, 건의/문의는 `myhome:feedback:*` 키에 저장합니다. `/admin` 의 「📬 건의/문의 함」에서 확인·처리완료 표시·삭제할 수 있습니다.
