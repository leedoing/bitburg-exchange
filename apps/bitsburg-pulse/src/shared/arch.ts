// Topology of the demo host for the 아키텍처·트래픽 tab. Safe for browser and backend code.
// Calls verified against services/*/src (fetch targets, pool.query) and Datadog peer.service metrics.
import type { FaultName } from './types';

/** DD_HOSTNAME of the EC2 demo host (infra/host/bitsburg-deploy.sh). Local runs report bitsburg-local instead. */
export const INFRA_HOST = 'bitsburg-demo';
export const HOST_LABEL = 'EC2 bitsburg-demo · t3.medium (2 vCPU · 4GB) · ap-northeast-2';

/** Every service polls the fault switches every 5s; excluded so DB edges show real data queries only. */
export const PG_POLL_RESOURCE = 'select_key_value_from_demo_state_where_key_in';
/** Docker healthcheck (services/common/app.ts), excluded from request counts and p95. */
export const HEALTHCHECK_RESOURCE = 'get_/healthz';

export type ArchNodeId =
    | 'traffic'
    | 'browser'
    | 'web'
    | 'gateway'
    | 'auth'
    | 'kyc'
    | 'wallet'
    | 'order'
    | 'kycVendor'
    | 'bank'
    | 'matching'
    | 'postgres'
    | 'admin'
    | 'agent'
    | 'pulse';

export type ArchNodeDef = {
    id: ArchNodeId;
    label: string;
    icon: string;
    /** DATA_SPEC service name (APM / logs). */
    service: string | null;
    /** container_name on the demo host; null when the container reports no metrics. */
    container: string | null;
    role: string;
    /** p95 seconds at which the node turns 주의 / 장애. */
    p95: [warn: number, bad: number];
};

const DEFAULT_P95: [number, number] = [1, 3];

export const ARCH_NODES: Record<ArchNodeId, ArchNodeDef> = {
    traffic: {
        id: 'traffic',
        label: 'traffic-gen',
        icon: '🤖',
        service: null,
        container: 'bitsburg-traffic',
        role: 'Playwright headless Chrome 가상 사용자. http://web 으로 접속해 RUM 세션 대부분을 만듭니다.',
        p95: DEFAULT_P95,
    },
    browser: {
        id: 'browser',
        label: '브라우저',
        icon: '🌐',
        service: 'bitsburg-web',
        container: null,
        role: 'bitsburg-web React 앱 + RUM SDK. API 호출은 allowedTracingUrls로 APM 트레이스와 이어집니다.',
        p95: [5, 10],
    },
    web: {
        id: 'web',
        label: 'web (nginx)',
        icon: '🚪',
        service: null,
        container: 'bitsburg-web-1',
        role: '정적 파일 + 리버스 프록시. /api/ → api-gateway, /admin/ → admin. 인터넷에 열린 유일한 입구(80).',
        p95: [5, 10],
    },
    gateway: {
        id: 'gateway',
        label: 'api-gateway',
        icon: '⇄',
        service: 'bitsburg-api-gateway',
        container: 'bitsburg-api-gateway-1',
        role: '/api/auth, /api/kyc, /api/wallet, /api/orders 를 각 서비스로 전달. CS 문의 메트릭도 여기서 보냅니다.',
        p95: [5, 10],
    },
    auth: {
        id: 'auth',
        label: 'auth',
        icon: '🔑',
        service: 'bitsburg-auth',
        container: 'bitsburg-auth-1',
        role: '가입·로그인. users 테이블에 씁니다.',
        p95: DEFAULT_P95,
    },
    kyc: {
        id: 'kyc',
        label: 'kyc',
        icon: '🪪',
        service: 'bitsburg-kyc',
        container: 'bitsburg-kyc-1',
        role: '본인 인증. 앱 버전에 따라 kyc-vendor v1/v2를 호출하고 결과를 users에 씁니다.',
        p95: [4, 8],
    },
    wallet: {
        id: 'wallet',
        label: 'wallet',
        icon: '💰',
        service: 'bitsburg-wallet',
        container: 'bitsburg-wallet-1',
        role: '원화 입금. bank-gateway에 이체 확인을 요청하고 deposits 테이블에 씁니다.',
        p95: DEFAULT_P95,
    },
    order: {
        id: 'order',
        label: 'order',
        icon: '📈',
        service: 'bitsburg-order',
        container: 'bitsburg-order-1',
        role: '주문 접수. 주문 DB 커넥션 풀로 orders에 쓰고 matching-engine에 체결을 요청합니다.',
        p95: [0.5, 1],
    },
    kycVendor: {
        id: 'kycVendor',
        label: 'kyc-vendor-mock',
        icon: '🏢',
        service: 'bitsburg-kyc-vendor',
        container: 'bitsburg-kyc-vendor-mock-1',
        role: '외부 KYC 벤더 흉내 (v1 / v2).',
        p95: [4, 8],
    },
    bank: {
        id: 'bank',
        label: 'bank-gateway-mock',
        icon: '🏦',
        service: 'bitsburg-bank-gateway',
        container: 'bitsburg-bank-gateway-mock-1',
        role: '은행 실명계좌 연동 흉내. 이체 확인 응답 (confirmed / pending).',
        p95: [20, 45],
    },
    matching: {
        id: 'matching',
        label: 'matching-engine',
        icon: '⚙️',
        service: 'bitsburg-matching',
        container: 'bitsburg-matching-engine-1',
        role: '체결 가격 계산. DB에 쓰지 않습니다 (장애 스위치 상태만 조회).',
        p95: [0.5, 1],
    },
    postgres: {
        id: 'postgres',
        label: 'postgres',
        icon: '🗄️',
        service: null,
        container: 'bitsburg-postgres-1',
        role: 'users · deposits · orders · demo_state(장애 스위치). postgres 통합 메트릭은 없어 APM 쿼리 span으로 봅니다.',
        p95: [0.1, 0.3],
    },
    admin: {
        id: 'admin',
        label: 'admin',
        icon: '🎛️',
        service: 'bitsburg-admin',
        container: 'bitsburg-admin-1',
        role: '장애 스위치·캠페인 API (토큰 인증). 켜고 끌 때 Datadog Event를 보냅니다.',
        p95: DEFAULT_P95,
    },
    agent: {
        id: 'agent',
        label: 'datadog-agent',
        icon: '🐶',
        service: null,
        container: null,
        role: 'APM · 로그 · DogStatsD · 컨테이너 수집. 자기 컨테이너는 수집 대상에서 뺐습니다 (DD_CONTAINER_EXCLUDE).',
        p95: DEFAULT_P95,
    },
    pulse: {
        id: 'pulse',
        label: 'Pulse (:8080)',
        icon: '📊',
        service: null,
        container: 'bitsburg-pulse-1',
        role: '이 Datadog App의 참석자 공유용 dev 서버. Datadog API만 조회하고 서비스는 호출하지 않습니다.',
        p95: DEFAULT_P95,
    },
};

export type ArchEdgeKind = 'rum' | 'proxy' | 'http' | 'db' | 'control';

export type ArchEdgeDef = { id: string; from: ArchNodeId; to: ArchNodeId; kind: ArchEdgeKind; label: string };

export const ARCH_EDGES: ArchEdgeDef[] = [
    { id: 'traffic-browser', from: 'traffic', to: 'browser', kind: 'rum', label: 'headless Chrome 세션' },
    { id: 'browser-web', from: 'browser', to: 'web', kind: 'rum', label: '/api/* 호출 (RUM)' },
    { id: 'web-gateway', from: 'web', to: 'gateway', kind: 'proxy', label: 'nginx /api/' },
    { id: 'web-admin', from: 'web', to: 'admin', kind: 'proxy', label: 'nginx /admin/' },
    { id: 'gateway-auth', from: 'gateway', to: 'auth', kind: 'http', label: '/api/auth/*' },
    { id: 'gateway-kyc', from: 'gateway', to: 'kyc', kind: 'http', label: '/api/kyc/verify' },
    { id: 'gateway-wallet', from: 'gateway', to: 'wallet', kind: 'http', label: '/api/wallet/*' },
    { id: 'gateway-order', from: 'gateway', to: 'order', kind: 'http', label: '/api/orders' },
    { id: 'kyc-kycVendor', from: 'kyc', to: 'kycVendor', kind: 'http', label: '/vendor/<v1|v2>/check' },
    { id: 'wallet-bank', from: 'wallet', to: 'bank', kind: 'http', label: '/bank/transfer-confirm' },
    { id: 'order-matching', from: 'order', to: 'matching', kind: 'http', label: '/match' },
    { id: 'auth-postgres', from: 'auth', to: 'postgres', kind: 'db', label: 'users' },
    { id: 'kyc-postgres', from: 'kyc', to: 'postgres', kind: 'db', label: 'users.kyc_status' },
    { id: 'wallet-postgres', from: 'wallet', to: 'postgres', kind: 'db', label: 'deposits' },
    { id: 'order-postgres', from: 'order', to: 'postgres', kind: 'db', label: 'orders (커넥션 풀)' },
    { id: 'admin-postgres', from: 'admin', to: 'postgres', kind: 'control', label: 'demo_state (장애 스위치)' },
];

/** p95 thresholds per edge: the callee's, except RUM edges which use the browser's. */
export const EDGE_P95: Record<string, [number, number]> = Object.fromEntries(
    ARCH_EDGES.map((e) => [e.id, e.kind === 'rum' ? ARCH_NODES.browser.p95 : ARCH_NODES[e.to].p95]),
);

/** What each fault switch breaks: the request path from the browser to the injected component. */
export const FAULT_PATH: Record<FaultName, { edges: string[]; target: ArchNodeId; effect: string }> = {
    kyc_vendor_slow: {
        edges: ['browser-web', 'web-gateway', 'gateway-kyc', 'kyc-kycVendor'],
        target: 'kycVendor',
        effect: 'kyc-vendor v2(앱 3.5.0)만 8~15초 지연, 일부 20초 타임아웃',
    },
    deposit_delay: {
        edges: ['browser-web', 'web-gateway', 'gateway-wallet', 'wallet-bank'],
        target: 'bank',
        effect: '은행 이체 확인이 30~90초 pending (에러 없이 입금만 늦어짐)',
    },
    listing_spike: {
        edges: ['browser-web', 'web-gateway', 'gateway-order', 'order-matching', 'order-postgres'],
        target: 'order',
        effect: '상장 트래픽 폭증 + 주문 DB 커넥션 풀 축소 (주문 지연·실패)',
    },
};

export const SERVICE_NODE: Record<string, ArchNodeId> = Object.fromEntries(
    Object.values(ARCH_NODES)
        .filter((n) => n.service)
        .map((n) => [n.service as string, n.id]),
);
