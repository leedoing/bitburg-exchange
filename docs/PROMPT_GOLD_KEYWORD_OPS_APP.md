# gold-keyword "운영 상황판" Datadog App 프롬프트

gold-keyword 레포(`/Users/hyunjin.lee/playground/gold-keyword`)에서 일하는 Agent에게 아래 구분선 사이를 그대로 붙여 넣습니다. 또는 "`/Users/hyunjin.lee/.cursor/bitsburg-demo/docs/PROMPT_GOLD_KEYWORD_OPS_APP.md`를 읽고 그대로 진행해줘"라고 시켜도 됩니다.

---

이 프로젝트(gold-keyword)용 "운영 상황판" Datadog App을 만들어줘. gold-keyword는 이미 배포돼서 실제 사용자가 쓰는 웹 서비스야 (https://gold-keyword.info).

앱은 탭 여러 개로 나뉘어 있어:
- 첫 탭 **"운영 상황판"**: 중고마켓(hj-jg)용으로 이미 만든 Datadog App과 거의 같은 구성과 UX로 만들어.
- 나머지 탭: bitsburg-demo의 "Bitsburg Pulse" Datadog App에 있는 부서별 탭(사용자 흐름 추적, 제품·퍼널, 경영 요약)을 gold-keyword에 맞게 옮겨.

응답은 한국어로 해줘.

## 참고할 구현 두 개 (같은 머신에 있음)

### A. 중고마켓 상황판 (첫 탭의 기준): `/Users/hyunjin.lee/playground/hj-jg/ops-board`
시작 전에 아래 파일을 전부 읽고 구조, 스타일, 데이터 흐름을 파악해줘.
- `AGENTS.md`, `docs/agents/*.md`: Datadog Apps 규칙
- `src/topology.ts`: 리소스 ID, API 목록, 외부 업스트림 정의
- `src/opsSnapshot.backend.ts`: 백엔드 함수 하나에서 Datadog 메트릭, RUM, 모니터를 병렬로 조회
- `src/model.ts`: 스냅샷을 화면 모델로 바꾸고, 헬스(ok/warn/crit/idle/unknown)와 상황 목록을 계산
- `src/components/ArchitectureMap.tsx`: SVG 아키텍처 맵
  - 선 굵기는 처리량, 움직이는 입자는 흐름, 색은 헬스
  - 클릭하면 강조됨
- `DetailPanel.tsx`, `KpiStrip.tsx`, `ApiFlowTable.tsx`, `TrafficChart.tsx`, `Sparkline.tsx`, `src/App.tsx`, `src/board.css`
- 실제 화면: https://hyunjin.datadoghq.com/app-builder/apps/f524fc34-7b71-402d-849a-4516d5312e07

### B. Bitsburg Pulse (추가 탭의 기준): `/Users/hyunjin.lee/.cursor/bitsburg-demo/apps/bitsburg-pulse`
가상 거래소 데모용 부서별 현황판이야. 아래 파일을 읽고 탭 구조와 각 탭이 데이터를 엮는 방법을 파악해줘. 화면 스타일은 A를 따르고, B에서는 기능과 데이터 흐름만 가져와.
- `README.md`: 탭별로 누가 무엇을 보는지, 데이터 출처 표
- `src/App.tsx`: 탭 목록, URL 라우팅, 기간 공유, 드래그로 기간 좁히기(`ZoomContext`)
- `src/flow.backend.ts`, `src/tabs/Flow.tsx`: "사용자 흐름 추적" 탭. 세션 하나의 View, Action, Operation, Error, API 호출(fetch Resource)과 서버 로그를 `usr.id`·`trace_id`로 이어서 한 줄 타임라인으로 보여 줌
- `src/server/bi.ts`, `src/bi.backend.ts`, `src/tabs/Bi.tsx`: DDSQL(`@datadog/action-catalog/dd/ddsql` `tableQuery`, `dd.rum`)로 같은 세션 안에서 순서를 지키는 퍼널, 단계 간 소요 시간, 경로(Sankey)
- `src/tabs/Pm.tsx`, `src/tabs/Exec.tsx`, `src/pulse.backend.ts`: PM용 퍼널·이탈 세션 리플레이, 경영 요약 숫자
- `src/ui/Chart.tsx`, `src/ui/zoom.ts`, `src/shared/links.ts`: 모든 차트·타일에서 같은 조건의 Datadog Explorer로 가는 딥링크, 드래그 줌
- `docs/SLIDES_PROMPT_USER_FLOW.md`: 사용자 흐름 추적 탭이 설명하려는 개념(사람 → 방문 → 요청 → 서버 로그)

가져오지 말 것:
- 시나리오 컨트롤 탭과 `admin.backend.ts`: 장애 주입용이야. gold-keyword는 운영 서비스이니 앱에서 쓰기 동작은 하나도 넣지 마.
- 캠페인 탭: gold-keyword에는 캠페인 데이터가 없어.
- `shared-cache.vite.ts`, Dockerfile, EC2 공개 배포: 데모 공유용이라 필요 없어.
- 거래소 도메인 이름(가입·KYC·입금·주문, `bitsburg-*`): 전부 gold-keyword의 실제 이름으로 바꿔.

## 탭 구성

URL은 A의 방식을 따라 `?tab=<키>&range=<기간>`으로 동기화해. 기간 토글, 60초 자동 갱신, 새로고침은 헤더에 하나만 두고 모든 탭이 같이 써.

### 1. 운영 상황판 `tab=ops` (기본 탭, A와 동일)
1. 헤더: LIVE 표시, 전체 상태 배지, 시각, 기간 토글(1시간/4시간/24시간/7일, URL `?range`에 동기화), 60초 자동 갱신 토글, 새로고침 버튼
2. KPI 카드: 핵심 지표마다 스파크라인과 전일·전주 대비 변화
3. 아키텍처 맵: 끝에서 끝까지 이어지게 그려
   - 경로: 클라이언트 → 진입점 → EC2(gold-keyword-api) → Direct(aiohttp) 외부 호출 / Proxy(Lambda invoke) → 외부 대상
   - AWS 영역은 점선 박스로 묶어
   - 노드를 클릭하면 오른쪽 패널에 상세를 띄워
4. 오른쪽 패널
   - 기본은 "상황판": 경고·장애 항목, 모니터 상태
   - 노드나 API를 선택하면 그 상세: 요청, 에러율, p95, 처리량 등
5. API별 트래픽 흐름 테이블: 엔드포인트마다 경로 칩, 추이 스파크라인, 요청, 처리량(/분), 에러, p95, 상태
6. 하단 차트: 엔드포인트별 요청을 쌓은 시계열과 에러 마커

### 2. 사용자 흐름 추적 `tab=flow` (B의 Flow를 옮김)
"한 사용자가 무엇을 하다가 어디서 막혔고, 그때 서버와 외부 호출에서 무슨 일이 있었나"를 한 화면에 보여 줘.
- 왼쪽: 문제가 있었던 세션 목록 + 비교용 정상 세션 몇 개 + 이메일 또는 `session.id` 검색
  - 문제 신호 예: RUM 에러, `/api/search/analyze` 같은 핵심 API의 4xx/5xx 또는 아주 느린 응답, frustration signal(rage click 등)
  - 실제로 쓸 신호는 데이터를 보고 정해 줘
- 오른쪽 위: 그 세션의 핵심 흐름 단계별 결과(완료/실패/진행 중/없음)
  - 단계 예: 방문 → 로그인 → 대시보드 → 키워드 분석 → 결과 활용(북마크 등) → 요금제 관심(`pricing_plan_click`)
  - 실제 단계는 프론트 라우트와 RUM `@view.url_path_group`을 보고 정해
- 오른쪽 아래: 화면, 행동, 에러, API 호출, 서버 로그를 시간순 한 줄 타임라인으로
  - 같은 trace는 같은 색 칩으로 표시하고, 누르면 APM 트레이스로 가
  - 행마다 그 시점의 세션 리플레이 링크를 달아
  - 서버 로그는 자기 API 호출 바로 아래에 둬
- 서버 로그 찾는 법: 그 세션 사용자의 `@usr.id`, 또는 그 세션 RUM Resource의 `_dd.trace_id` 목록으로 `listLogsV2` 조회
- 로그인 전 방문자는 사용자 키가 없으니 세션과 trace로만 묶어

### 3. 제품·퍼널 `tab=product` (B의 PM·DA + BI를 합침)
- 같은 세션 안에서 순서를 지키는 퍼널 (DDSQL `dd.rum`, B의 `src/server/bi.ts` 방식)
  - 단계 예: 랜딩 → 로그인 → 키워드 분석 → 결과 활용
  - 단계별 전환율과 소요 시간(중앙값·p90)
- 기능별 사용량: 대시보드 하위 페이지(search, shopping, blog, realtime, guerrilla, mining, ai, bookmarks 등)별 세션 수와 사용자 수, 기간 대비 변화
- 핵심 API(키워드 분석) 성공률·지연을 사용자 쪽에서 본 값 (RUM resource 기준)
- 비교 축은 실제로 있는 속성만 써 (브라우저, 기기, 국가 등). RUM에 앱 `version`이 없을 수 있으니 확인해
- 경로 분석(특정 화면 이후/이전 3단계 Sankey)은 데이터가 충분할 때만

### 4. 경영 요약 `tab=exec` (B의 Exec를 옮김)
- 한 줄 요약과 큰 숫자 몇 개: 활성 사용자(일/주), 키워드 분석 건수, 성공률, p95, 에러를 겪은 사용자 수, Direct vs Proxy 비중과 성공률
- 기간 대비 변화
- 최근 장애(모니터 알림) 목록과 영향 사용자 수

### 모든 탭에 공통으로 넣을 것 (B에서 가져옴)
- 모든 차트, 타일, 표의 칸을 누르면 같은 조건·같은 시간 구간의 Datadog Explorer(RUM, APM, Logs, Metrics)가 새 탭으로 열리게 해
  - 조직 서브도메인 URL을 써: `https://hyunjin.datadoghq.com/...`. `app.datadoghq.com`은 마지막에 쓴 조직이 열려
- 어느 차트든 가로로 드래그하면 모든 탭의 기간이 그 구간으로 좁혀지게 해
  - URL `range=c<시작ms>-<끝ms>`, 최소 2분
  - "✕ 해제"나 브라우저 뒤로 가기로 돌아가
- 모니터 알림 Event로 장애 구간을 찾아 차트에 붉은 띠로 그려 (선택)

## 지금 알고 있는 gold-keyword 정보 (반드시 다시 확인할 것)

요청자가 알려 준 것:
- Datadog 조직: "DogFood Hyunjin.Lee" (datadoghq.com, org ID `372406ee-d267-11ec-ad7d-da7ad0900002`, URL https://hyunjin.datadoghq.com)
- AWS 계정 557652101750, 리전 ap-northeast-2
- EC2: i-002118a4154e2cd21 (t3.small, ap-northeast-2a)
  - 태그: name:gold-keyword-server, project:gold-keyword, env:prod, IAM 역할 gold-keyword-ec2-role
  - Datadog Agent 7.75가 설치되어 있어 `system.*` 메트릭이 있음
- APM 서비스 gold-keyword-api (FastAPI, env:prod)
  - 엔드포인트: `trace.fastapi.request.{hits,errors}` by `{resource_name}`. 핵심은 `post_/api/search/analyze`
  - Direct 외부 호출: `trace.aiohttp.request(.hits)`. 대상 호스트별 분리는 `peer.hostname` 등 태그를 확인할 것
  - Proxy 경로: `trace.lambda.command(.hits)`, `aws.lambda.{invocations,errors,duration,duration.p95}`. 실제 함수 이름은 확인 필요
- 기존 대시보드 참고: `/Users/hyunjin.lee/playground/hj-jg/gold-keyword-proxy-dashboard.json` ("Direct vs Proxy" 비교)

코드에서 미리 확인한 것 (2026-12-01 기준, 다시 확인):
- 프론트(Next.js, `frontend/`) RUM: `frontend/app/components/DatadogInit.tsx`
  - applicationId `26c7d5c9-2f05-47f9-9d78-6c8e490f9d85`, RUM `service: "gk"`, `env: "prod"`
  - 세션·리플레이 100%, `trackUserInteractions`, `trackResources`
  - `allowedTracingUrls: ["https://gold-keyword.info", ...]`: RUM의 API 호출과 APM 트레이스가 이어져 있을 것
  - 수동 View(`trackViewsManually`)를 쓰지 않으니 View 이름은 URL 경로야. `@view.url_path_group`으로 묶어
- 사용자 식별: `datadogRum.setUser({ email })`만 있고 `usr.id`는 없어 (`frontend/app/login/page.tsx`, `DatadogInit.tsx`)
- 커스텀 액션: `pricing_plan_click` 하나 (`frontend/app/page.tsx`)
- 백엔드 로그: JSON 로그를 Agent가 파일에서 수집해 (`infrastructure/datadog/gold-keyword-api.yaml`)
  - 서비스: `gold-keyword-api`, `gold-keyword-scheduler`, `gold-keyword-frontend` 등
  - `DD_LOGS_INJECTION=true`라서 로그에 trace id가 들어가
  - 인증 로그는 `usr.id`에 이메일을 넣어 (`api/auth.py`)
  - 그러니 RUM `@usr.email` ↔ 로그 `@usr.id`가 같은 값일 것. 실제 데이터로 확인해
- 배치·크롤러(`batch/`), Lambda 배포 스크립트(`deploy_lambdas.sh`), DynamoDB 사용 흔적(`clear_dynamodb.py`)이 있어. 아키텍처 맵의 저장소·배치 노드 후보로 확인해

## 만들기 전에 할 일
1. 이 레포 코드에서 실제 아키텍처를 파악해
   - 클라이언트는 누구인지(앱/웹/외부)
   - 진입점(ALB/Nginx/도메인)
   - 엔드포인트 목록
   - 외부 호출 대상, Lambda 함수 이름
   - DB·캐시·S3 같은 저장소, 배치·스케줄러
2. Datadog에서 실제로 존재하는 메트릭, 태그, RUM 속성, 로그 속성을 조회해 확인해
   - 데이터가 없는 노드나 지표는 "수집 대기"로 표시해
   - 나중에 데이터가 들어오면 재배포 없이 바로 보이게 쿼리는 미리 넣어 둬
3. 아래를 먼저 보여 주고, 내 확인을 받은 뒤 구현해
   - 확인한 아키텍처 다이어그램과 노드별 사용할 메트릭 표
   - 탭별로 보여 줄 항목과 데이터 출처 표 (RUM / DDSQL / 메트릭 / 로그 / 모니터)
   - 사용자 흐름 추적의 단계 정의와 문제 신호 정의
   - 퍼널 단계 정의
4. 구현은 운영 상황판 탭부터 끝내고 검증한 다음 나머지 탭을 붙여. 중간에 한 번 화면을 보여 줘

## 반드시 지킬 것

참고 구현 A에서 겪은 문제:
- **새 앱으로 만들 것.** `npm create @datadog/apps`로 새로 스캐폴딩해서 새 app id를 받아
  - ops-board의 `datadog-app.config.json`(id `f524fc34-...`)을 복사하면 중고마켓 앱을 덮어쓰니 절대 복사하지 마
  - bitsburg-pulse의 config(id `93c2badc-...`)도 마찬가지야
  - 생성된 id와 `datadogSite`는 이후 바꾸지 마
- **조직 확인.** CLI OAuth 세션이 여러 조직(현대글로비스, GS건설 등)에 걸쳐 있을 수 있어
  - 조회가 전부 비어 있으면 조직이 잘못된 것이니 `npx datadog-apps auth status`로 확인해
  - 업로드는 항상 `npx datadog-apps upload --org 372406ee-d267-11ec-ad7d-da7ad0900002`로 해
- API 키나 앱 키를 하드코딩하거나 나한테 붙여 넣으라고 하지 마
- 데이터 조회는 `*.backend.ts` 백엔드 함수에서 해
  - 메트릭: `@datadog/action-catalog/dd/metrics`의 `queryScalarData` / `queryTimeseriesData`
  - 입력: `inputs: { range: { from: ISO문자열, to: ISO문자열 }, queries, formulas }`. epoch 숫자는 거부돼
  - 쿼리 필드는 snake_case(`data_source`, `aggregator`, `group_by`, `compute`)
  - 응답: `data.attributes.columns`(scalar), `series`/`times`/`values`(timeseries)
  - 백엔드 함수는 직렬화 가능한 값만 반환해야 해
  - 개별 쿼리가 실패해도 전체가 죽지 않게 `failures` 배열로 모아
  - 모니터는 `@datadog/action-catalog/dd/monitor`의 `searchMonitors`로 조회
- 처리량은 "/분"(요청 수 ÷ 기간의 분)으로 표시하고, 직접 측정하지 않은 추정값에는 "≈"를 붙여
- 에러 신호를 고를 때 주의: 핸들러가 예외를 잡아서 5xx를 응답하면 Lambda errors는 0으로 나와. 실제 에러 신호가 뭔지 확인해
- AWS CloudWatch 메트릭은 5–15분 늦게 들어오니 화면 하단에 그 안내를 표시해
- 다크 테마 기본, DRUIDS CSS 변수 사용, prefers-reduced-motion 대응, 한국어 UI. 추가 탭도 A의 `board.css` 톤을 그대로 따라

참고 구현 B(Bitsburg Pulse)에서 겪은 문제:
- RUM 이벤트 목록은 `@datadog/action-catalog/dd/rum`의 `listRUMEvents`로 조회해
  - 응답 이벤트는 `data[].attributes.attributes` 안에 있어 (`session.id`, `usr`, `view`, `resource`, `_dd.trace_id` 등)
  - `sort`를 줘도 순서를 믿지 말고 받은 뒤 타임스탬프로 다시 정렬해
- RUM Resource의 trace id는 `attributes.attributes._dd.trace_id`(10진수 문자열)야
- 로그는 `@datadog/action-catalog/dd/logs`의 `listLogsV2`로 조회해 (`time_range: { from, to }` ISO 문자열)
  - 로그의 trace id는 예약 속성으로 옮겨져 `data[].attributes.trace_id`에 있어. `attributes.attributes.dd.trace_id`에는 없어
  - 같은 요청이면 RUM 쪽 10진수 값과 같아
  - 128비트 16진수로 오는 경우에 대비해 하위 64비트를 10진수로 바꿔 비교하는 함수를 둬
- 로그 검색에서 trace로 찾을 때는 `trace_id:(id1 OR id2 ...)`를 써. 한 번에 40개 정도로 제한해
- DDSQL(`tableQuery`)에 넣는 값은 화이트리스트나 숫자만 써. 화면에서 받은 문자열을 SQL에 넣지 마
  - 이메일·session.id 검색 입력은 백엔드에서 정규식으로 검증한 뒤 RUM/로그 검색어에만 넣어
- 이메일은 개인정보야
  - 화면에는 마스킹해서 보여 줘 (예: `ab***@gmail.com`)
  - 검색은 백엔드에서 원문으로 해
  - 로그·콘솔에 찍지 마
  - `api/` 아래의 사용자 목록 파일(`users_*.json`, `user_emails_*.csv`, `active_emails_*.txt`)은 읽지도 출력하지도 마
- ESLint react-refresh 규칙 때문에 React Context는 컴포넌트 파일이 아니라 별도 `.ts` 파일에 둬
- 렌더 중에 ref를 바꾸지 마 (ESLint "Cannot update ref during render")
- 프로젝트에 Prettier 설정이 없으면 Prettier를 돌리지 마 (스타일이 통째로 바뀜)
- 네트워크가 불안정하면 `upload`가 "fetch failed"로 실패할 수 있어. 다시 시도하면 돼

## 검증과 배포
- `npm run typecheck && npm run lint` 통과
- `npm run dev`로 띄워서 hyunjin 조직의 실제 데이터가 나오는지 탭마다 확인해
  - 가능하면 Playwright로 탭별 스크린샷을 찍어 보여 줘
  - 사용자 흐름 추적은 실제 세션 하나에서 RUM API 호출과 서버 로그가 같은 trace로 이어지는지 확인하고, 그 세션을 예로 보여 줘 (이메일은 마스킹)
- Datadog MCP로 각 탭이 쓰는 데이터가 실제로 있는지 확인해서 표로 보고해
- 확인을 마치면 개발 서버를 끄고 위 `--org` 옵션으로 업로드해서 배포 URL을 알려 줘

---
