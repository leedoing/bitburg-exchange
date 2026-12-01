# Claude Cowork 프롬프트: 가입·SNS 연동·정산 흐름의 사용자 행동과 에러 연결 (Google Slides)

아래 구분선 사이를 Claude Cowork에 그대로 붙여 넣습니다. 데모 URL의 IP는 데모를 다시 만들 때마다 바뀌므로, 붙여 넣기 전에 `terraform -chdir=infra/terraform output web_url` 값으로 바꿉니다 (현재 43.202.15.168).

---

Google Slides로 고객 미팅용 발표 자료를 만들어 주세요. 한국어로, 16:9, 12~14장입니다.

## 상황

- 고객사는 서비스에 **가입 → SNS 연동 → 정산** 흐름이 있습니다. 이 흐름에서 "사용자가 어디서 무엇을 하다가 막혔고, 그때 어떤 에러가 났고, 서버에서는 무슨 일이 있었는지"를 한 번에 이어서 보고 싶어 합니다.
- 우리는 Datadog으로 만든 가상 거래소 데모 **Bitsburg Exchange**로 같은 구조의 흐름을 보여 줍니다. SNS 연동·정산 기능 자체는 없지만, 성격이 같은 단계가 있습니다.
- 청중: 고객사 개발·운영·CS·PM 담당자. Datadog 계정이 없는 사람도 있습니다.
- 발표자는 Datadog 엔지니어이고, 슬라이드 중간에 라이브 데모(Bitsburg Pulse 화면, Datadog 화면)로 넘어갑니다.

## 지켜야 할 것

- 앱 이름은 항상 "Bitsburg Exchange", 운영 대시보드 앱은 "Bitsburg Pulse"입니다. 실제 거래소 이름·로고·브랜드 색은 쓰지 않습니다.
- 아래 속성 이름(`usr.id`, `session.id`, `trace_id`, `step`, 액션 이름, 서비스 이름)은 글자 그대로 씁니다. 코드처럼 고정폭 글꼴로 표시합니다.
- API 키, 토큰 같은 비밀값은 어디에도 넣지 않습니다.
- 슬라이드당 메시지 하나. 글은 짧게, 표와 흐름도 위주로. 발표자 노트에 말할 내용을 2~4문장으로 적어 주세요.

## 핵심 메시지

"가입·SNS 연동·정산이 서로 다른 화면과 서버에 흩어져 있어도, Datadog에서는 **사람(usr.id) → 방문(session.id) → 한 번의 시도(operation) → 한 번의 요청(trace_id) → 서버 로그**로 끊김 없이 따라갈 수 있다. 에러가 없는 '멈춤'도 같은 방법으로 찾는다."

## 흐름 매핑 (슬라이드에 표로)

| 고객사 흐름 | 데모의 대응 단계 | 화면(View) | RUM Operation | 서버 서비스 | 왜 비슷한가 |
| --- | --- | --- | --- | --- | --- |
| 가입 | 회원가입 (`step: signup`) | `signup` | `signup` | `bitsburg-auth` | 입력하다 그만두는 이탈, 가입 API 실패 |
| SNS 연동 | KYC 본인인증 (`step: kyc`) | `kyc` | `kyc_verification` | `bitsburg-kyc` → `bitsburg-kyc-vendor`(외부 벤더) | 외부 서비스 호출. 타임아웃·거절·사용자 중도 취소가 생김 |
| 정산 | 원화 입금 (`step: deposit`) | `deposit` | `krw_deposit` | `bitsburg-wallet` → `bitsburg-bank-gateway` | 비동기 처리. 에러 없이 "대기 중"으로 멈추는 장애가 생김 |

## 연결 키 (슬라이드에 계층도로)

| 키 | 무엇을 묶나 | 어디에 남나 |
| --- | --- | --- |
| `usr.id` (예: `u_001008`) | 한 사람의 여러 방문 | 브라우저 RUM(`setUser`), 서버 APM span 태그, 서버 로그 |
| `session.id` | 한 번의 방문, 세션 리플레이 | 브라우저 RUM 모든 이벤트 |
| operation key | 한 번의 시도 (가입 1회, KYC 1회, 입금 1회) 시작~성공/실패, 실패 사유 | 브라우저 RUM Operation |
| `trace_id` | 브라우저의 API 호출 1건 = 서버 span들 = 그 요청의 서버 로그 | RUM Resource, APM, 로그(자동 주입) |
| `step` (`signup`/`kyc`/`deposit`/`trade`) | 화면·액션·에러·로그를 같은 단계로 묶음 | RUM 커스텀 액션 context, RUM 에러 context, 서버 로그 필드 |

가입 도중 이탈한 방문자는 아직 `usr.id`가 없습니다. 이때는 `session.id`와 `trace_id`로 잇습니다. 이 점을 꼭 한 줄 넣어 주세요.

## 어떻게 계측했나 (기술 슬라이드 1장, 코드 대신 그림)

1. 브라우저 RUM SDK: 로그인·가입 성공 시 `setUser({ id, name, tier })`.
2. 브라우저 → 서버 요청에 trace 헤더 자동 주입 (`allowedTracingUrls`, propagator `datadog` + `tracecontext`). 그래서 RUM의 API 호출 한 건이 APM 트레이스 한 건과 이어집니다.
3. 각 단계를 RUM Operation으로 시작·성공·실패(`abandoned`, `error`, 사유) 기록.
4. 비즈니스 이벤트를 커스텀 액션으로: `signup_started`, `signup_completed`, `kyc_submitted`, `kyc_approved`, `kyc_failed`(`kyc.reason`: timeout / rejected / abandoned), `deposit_requested`, `deposit_completed`, `deposit_stuck`(60초 넘게 pending), `order_placed`, `order_filled`, `order_failed`.
5. API 실패는 `addError(err, { step, api, status })`.
6. 서버: APM span에 `usr.id` 태그, 로그는 JSON에 `dd.trace_id`, `dd.span_id`, `usr.id`, `step` 자동/명시 포함.

## 실제 사례 두 가지 (각 2장: 화면 흐름 + 무엇이 이어졌나)

사례 A · SNS 연동(≈ KYC)에서 외부 벤더 타임아웃 (2026-12-01 16:27 KST, 실제 데모 데이터)
- 사용자: 데모회원1016 (`usr.id: u_001016`, 앱 3.5.0, iOS). 가입 완료 → KYC 화면에서 신분증 제출 → 23초 기다림 → 실패 → 고객센터 버튼.
- 한 줄 타임라인 (모두 같은 세션, KYC 부분은 같은 `trace_id`):
  - 16:27:14 `signup_completed` (가입 단계 완료)
  - 16:27:15 `kyc_submitted` (flow v2), Operation `kyc_verification` 시작
  - 16:27:15 브라우저 API 호출 `POST /api/kyc/verify` → 20.0초 뒤 HTTP 504
  - 같은 trace(`18263253901716753081`)의 APM 경로: `bitsburg-web`(브라우저 요청) → `bitsburg-api-gateway` → `bitsburg-kyc` → 외부 벤더 `bitsburg-kyc-vendor` 호출에서 TimeoutError "The operation was aborted due to timeout" (20.0초)
  - 같은 trace의 서버 로그: `bitsburg-kyc-vendor` 경고 "Vendor v2 check slowed by 24261ms", `bitsburg-kyc` 에러 "KYC vendor v2 response timeout after 20003ms"
  - 16:27:35 RUM 에러 "/api/kyc/verify failed with HTTP 504" (`step: kyc`), `kyc_failed`(`kyc.reason: timeout`, 대기 20.0초), Operation 실패(error · timeout)
  - 16:27:37 `cs_contact_opened` + 서버 로그 "CS contact opened: kyc"
- 메시지: 사용자가 겪은 20초 대기와 실패, 브라우저 에러, 외부 벤더 지연, 서버 에러 로그, 고객센터 문의가 `usr.id`와 `trace_id`로 한 화면에 이어진다.
- 앱 버전 3.5.0(KYC v2 흐름)에서만 생긴다는 것도 같은 데이터에서 보임 (같은 시각 3.4.2 사용자는 v1 흐름으로 정상 또는 일반 거절).

사례 B · 정산(≈ 원화 입금)이 에러 없이 멈춤 (2026-12-01 16:53 KST, 실제 데모 데이터)
- 사용자: 데모회원1054 (`usr.id: u_001054`, 앱 3.4.2, iOS). 가입·KYC 완료 → 90만 원 입금 요청 → "확인 중"이 계속 → 약 45초 뒤 고객센터 버튼.
- 한 줄 타임라인:
  - 16:53:54 `deposit_requested`(₩900,000), 브라우저 `POST /api/wallet/deposit` HTTP 200, Operation `krw_deposit` 시작
  - 16:53:56부터 2초마다 `GET /api/wallet/deposit/{id}` → 매번 HTTP 200 (상태 pending)
  - 처음 입금 요청과 같은 trace의 서버 로그: `bitsburg-bank-gateway` "Bank transfer confirmation still processing", `bitsburg-wallet` 경고 "Bank confirmation pending, retry 1"
  - 16:54:40 무렵 `cs_contact_opened`(문의 주제: 입금). 60초를 넘기면 `deposit_stuck`도 남습니다.
- RUM 에러 0건, 5xx 0건. 에러 모니터로는 못 잡는다는 점이 핵심.
- 이렇게 60초 전에 고객센터를 누르는 사용자가 많아서, Pulse는 고객센터 문의도 "막힌 사용자" 신호로 봅니다.
- 같은 `usr.id`로 찾은 서버 로그: `bitsburg-wallet` 경고 "Bank confirmation pending, retry {n}" (`step: deposit`, 은행 게이트웨이 확인을 계속 재시도).
- 해결: "에러"가 아니라 "단계가 끝나지 않음"(`deposit_stuck`, Operation 미완료, 대기 시간)을 지표로 봅니다.

## Datadog에서 따라가는 순서 (클릭 경로 1장)

1. RUM Explorer에서 `@action.name:kyc_failed` 또는 `@type:error @context.step:kyc` 검색 → 세션 하나 열기.
2. 세션 사이드 패널: 타임라인에서 화면·클릭·API 호출·에러가 시간순으로 보이고, 세션 리플레이로 그 순간 화면 재생.
3. API 호출(Resource) 클릭 → "Traces" 탭 → APM 트레이스 플레임그래프 (어느 서비스·외부 호출이 느렸나).
4. 트레이스의 "Logs" 탭 → 그 요청이 남긴 서버 로그.
5. 사람 기준으로 넓히기: `@usr.id:u_001008`로 RUM·APM·Logs 각각 검색.

## Bitsburg Pulse "사용자 흐름 추적" 탭 (라이브 데모 소개 1장)

Datadog 계정이 없는 사람도 위 1~5를 한 화면에서 봅니다.
- 왼쪽: 지금 막힌 사용자 목록 (KYC 실패, 입금 60초+ 대기, 주문 실패, API 에러, 고객센터 문의, 가입 중단) + 비교용 정상 완주 사용자. `usr.id`나 `session.id`로 검색.
- 오른쪽 위: 그 사람의 4단계 결과 (가입 / KYC ≈ SNS 연동 / 원화 입금 ≈ 정산 / 주문 — 완료·실패·멈춤·진행 중).
- 오른쪽 아래: 화면·행동·Operation·API 호출·에러·서버 로그를 한 줄 타임라인으로. 같은 `trace_id`는 같은 색 칩이라 "브라우저의 이 호출이 서버의 이 로그"가 눈으로 이어짐. 칩을 누르면 APM 트레이스, ▶를 누르면 그 시점 세션 리플레이.
- 주소: http://43.202.15.168:8080/#/flow?range=1h

## 슬라이드 구성 제안

1. 표지: "가입·SNS 연동·정산, 사용자 행동과 에러를 한 줄로 잇기"
2. 고객사의 질문 (지금 겪는 어려움: 화면·서버·로그가 따로 놀아 원인 찾기에 시간이 걸림)
3. 데모 소개와 흐름 매핑 표
4. 연결 키 계층도 (usr.id → session.id → operation → trace_id → 로그, 옆에 step)
5. 어떻게 계측했나 (그림)
6. 사례 A 화면 흐름
7. 사례 A 무엇이 이어졌나 (RUM 에러 ↔ APM 트레이스 ↔ 서버 로그)
8. 사례 B 화면 흐름
9. 사례 B "에러 없는 멈춤"을 잡는 법
10. Datadog 클릭 경로
11. Bitsburg Pulse 사용자 흐름 추적 탭 (라이브 데모로 전환)
12. 고객사에 적용할 때 체크리스트: `setUser` 시점, trace 헤더 허용 도메인(CORS 포함), 단계별 Operation·커스텀 액션 이름 표준, 서버 로그 JSON + trace 주입 + `usr.id`·`step` 필드, 개인정보 마스킹(Sensitive Data Scanner)
13. 다음 단계 (PoC 범위 제안)

디자인: 흰 배경, 보라(#7c5cff) 포인트, 정상 초록 / 주의 주황 / 장애 빨강. 사례 슬라이드는 왼쪽 사용자 화면 흐름, 오른쪽 Datadog 데이터 흐름의 두 칸 구성.

---
