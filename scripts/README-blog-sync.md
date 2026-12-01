# 블로그 카드 자동 갱신 (blog.json)

대시보드 `index.html` 의 **블로그** 카드는 `blog.json` 을 읽어서 그립니다.
`blog.json` 은 `scripts/sync-blog.py` 가 네이버 블로그 RSS 에서 만들어 커밋합니다.

## 왜 이렇게 했나

| 방법 | 결과 |
| --- | --- |
| 브라우저에서 `https://rss.blog.naver.com/ofle14.xml` 직접 fetch | **불가**. 응답 헤더에 `Access-Control-Allow-Origin` 이 없어(2026-12-01 확인) CORS 로 차단된다. `<script>`/JSONP 로도 우회 불가(XML). |
| 외부 프록시(rss2json, allorigins 등)로 브라우저에서 읽기 | 가능은 하지만 외부 서비스 의존 + 장애·속도·개인정보(블로그 아이디가 제3자에게 노출) 문제로 채택하지 않음. |
| **같은 출처의 `blog.json` + 정기 갱신 스크립트** | **채택.** 서비스워커(네트워크 우선)와도 잘 맞고, 실패 시 `index.html` 의 정적 목록이 그대로 폴백으로 보인다. |

## 스크립트

파이썬 표준 라이브러리만 사용한다. 네트워크는 RSS GET 한 번, 인증이 필요한 건 저장소에 이미 설정된
`git`/`gh` 자격 증명뿐이다.

```bash
cd /workspace/repos/pickle-assistant
python3 scripts/sync-blog.py            # blog.json 만 갱신 (변경 없으면 파일 유지)
python3 scripts/sync-blog.py --push     # 변경이 있으면 커밋 + origin main 푸시 (배포까지)
python3 scripts/sync-blog.py --check    # 쓰지 않고 최신 글·오늘 편수만 확인
```

- 최신 글 위로 정렬, 카드용 12편까지 저장 (페이지는 앞 6편 표시)
- `today_count` = 한국시간(KST) 기준 오늘 발행 편수 → 상단 칩 `📝 블로그 N편 발행` 과 카드 헤더 `오늘 N편 · 최신 HH:MM` 에 그대로 쓰인다
- 내용이 이전과 같으면 커밋하지 않는다(불필요한 배포 방지). `generated_at` 만 달라진 경우도 커밋 안 함
- 종료 코드: `0` 정상, `1` RSS/git 실패 (실패 시 `blog.json` 은 건드리지 않는다)

## 정기 실행 (메인 에이전트가 scheduled action 으로 등록)

권장 주기: **하루 4회 — 09:30, 12:30, 15:30, 18:45 (Asia/Seoul)**.
발행 자동화가 09:00·12:00·15:00·18:00 에 도는 것을 감안해 발행 직후 반영되도록 잡았다.
(하루 1회만 돌린다면 21:00 이 가장 늦은 발행까지 잡는다.)

실행할 명령:

```bash
cd /workspace/repos/pickle-assistant && python3 scripts/sync-blog.py --push
```

- 푸시하면 GitHub Pages 가 자동 배포한다(보통 30~60초). `sw.js` 는 네트워크 우선이라 방문자는 새로고침만으로 최신 `blog.json` 을 받는다.
- **`sw.js` 캐시 이름과 `?v=` 는 이 갱신 작업에서 올릴 필요가 없다.** (HTML·CSS·JS 자체가 바뀔 때만 올린다. `blog.json` 은 네트워크 우선 + `cache: 'no-store'` 로 읽는다.)
- RSS 요청이 일시적으로 실패하면 다음 실행에서 자동으로 복구된다. 실패가 이틀 이상 이어지면 저장소 `blog.json` 이 낡은 상태이므로 한 번 손으로 확인한다.

## 노출도(exposure)는 손으로 넣는다

글마다 `exposure` 객체가 붙는다. 스크립트는 이 값을 **만들지 않는다**. 순위·조회는 사람이 직접 확인해야 하는 값이라 추측해서 매기면 안 되기 때문이다.

```json
"exposure": { "level": "normal", "label": "보통", "note": "블로그탭 17위 · 조회 6", "checked_at": "2026-12-01T22:37:00+09:00" }
```

- `level`: `very_strong` | `strong` | `normal` | `weak` | `very_weak` (그 외 값·null 이면 대시보드에 `노출 측정 전` 으로 표시)
- `note`: 근거 한 줄 (블로그탭 순위·조회수 등). 대시보드 카드의 `노출 근거` 줄에 그대로 나온다
- `checked_at`: 확인 시각. 카드 상단 `12.01 22:37 확인` 은 `exposure_checked_at` 값을 쓴다
- 기준: 1~5위 아주 강함 · 6~15위 강함 · 16~30위 보통 · 30위 밖 약함 · 누락 아주 약함

**보존 규칙**: `sync-blog.py` 가 매번 RSS 로 `blog.json` 을 다시 만들지만, 같은 URL 글의 `exposure` 는 URL 기준으로 병합해 그대로 살린다(`merge_exposure()`).
새로 올라온 글은 `exposure: null` 로 들어가고, 화면에서는 `측정 전` 이 된다. 값이 깨져 있으면(문자열이거나 빈 객체) `null` 로 떨어뜨린다.
그래서 순위를 다시 확인한 글은 `blog.json` 의 해당 글 `exposure` 만 손으로 고쳐 커밋하면 되고, 다음 자동 갱신에도 남는다.

## 화면에서 바뀐 것

- 블로그 카드: 최신 6편, 각 항목에 `12.01 18:34` 발행 시각 표시
- 블로그 카드: 글마다 노출도 뱃지(5단계)와 `노출 근거` 줄, 카드 상단에 5단계 기준 한 줄
- 상단 칩: `📝 블로그 N편 발행` → N = 오늘 발행 편수
- 카드 헤더: `오늘 N편 · 최신 HH:MM`
