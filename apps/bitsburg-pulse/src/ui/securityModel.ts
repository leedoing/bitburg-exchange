import { ARCH_NODES, SERVICE_NODE, type ArchNodeId } from '../shared/arch';
import { findingUrl } from '../shared/links';
import type { FindingCount, SecurityData, SecurityFinding, SecuritySignal, Series, Window } from '../shared/types';

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

export const SEVERITY_LABEL: Record<Severity, string> = { critical: '치명', high: '높음', medium: '중간', low: '낮음', info: '정보' };

export const SEVERITY_COLOR: Record<Severity, string> = {
    critical: '#b0153d',
    high: 'var(--bad)',
    medium: 'var(--warn)',
    low: '#2f81f7',
    info: 'var(--idle)',
};

/** Same colors as hex, for chart series. */
export const SEVERITY_HEX: Record<Severity, string> = { critical: '#b0153d', high: '#e5484d', medium: '#e98a15', low: '#2f81f7', info: '#8a8f98' };

export const SEVERITY_RANK: Record<Severity, number> = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };

/** Datadog returns "unknown" for SDS findings; those count as 정보. */
export function toSeverity(value: string): Severity {
    return value === 'critical' || value === 'high' || value === 'medium' || value === 'low' ? value : 'info';
}

export type Category = 'cspm' | 'iac' | 'sds' | 'identity' | 'sca' | 'sast' | 'secret' | 'runtime' | 'host' | 'image' | 'other';

export const CATEGORY_LABEL: Record<Category, string> = {
    cspm: '클라우드 설정 오류',
    iac: 'IaC 설정 오류',
    sds: '민감 데이터(SDS)',
    identity: '권한 위험 (CIEM)',
    sca: '라이브러리 취약점 (SCA)',
    sast: '코드 취약점 (SAST)',
    secret: '노출된 시크릿',
    runtime: '런타임 코드 취약점 (IAST)',
    host: '호스트 취약점',
    image: '컨테이너 이미지 취약점',
    other: '기타',
};

const CATEGORY_BY_TYPE: Record<string, Category> = {
    misconfiguration: 'cspm',
    attack_path: 'cspm',
    iac_misconfiguration: 'iac',
    sensitive_data: 'sds',
    identity_risk: 'identity',
    library_vulnerability: 'sca',
    static_code_vulnerability: 'sast',
    secret: 'secret',
    runtime_code_vulnerability: 'runtime',
    host_vulnerability: 'host',
    container_image_vulnerability: 'image',
};

export const categoryOf = (type: string): Category => CATEGORY_BY_TYPE[type] ?? 'other';

/** Map node, the EC2 box, the image all Node services share, or a bucket for things the map doesn't draw. */
export type GroupKey = ArchNodeId | 'host' | 'image' | 'cloud' | 'repo';

const GROUP_LABEL: Record<'host' | 'image' | 'cloud' | 'repo', string> = {
    host: 'EC2 호스트 bitsburg-demo',
    image: '공통 서비스 이미지 (서비스 9개)',
    cloud: '기타 클라우드 리소스',
    repo: '기타 저장소 · 도구',
};

export const groupLabel = (key: GroupKey): string => (key in GROUP_LABEL ? GROUP_LABEL[key as keyof typeof GROUP_LABEL] : ARCH_NODES[key as ArchNodeId].label);

const GROUP_ORDER: GroupKey[] = [
    'host',
    'web',
    'browser',
    'gateway',
    'auth',
    'kyc',
    'wallet',
    'order',
    'kycVendor',
    'bank',
    'matching',
    'postgres',
    'admin',
    'agent',
    'traffic',
    'pulse',
    'image',
    'cloud',
    'repo',
];

const IMAGE_NODE: [string, GroupKey][] = [
    ['bitsburg-services', 'image'],
    ['bitsburg-web', 'web'],
    ['bitsburg-traffic', 'traffic'],
    ['bitsburg-pulse', 'pulse'],
    ['postgres', 'postgres'],
    ['datadoghq/agent', 'agent'],
];

/** Decided by resource_type first; the name only picks the node within that type. */
export function groupFor(resourceType: string, resource: string): GroupKey {
    const rt = resourceType.toLowerCase();
    if (rt === 'logs' || rt === 'service' || rt === 'apm_service') return SERVICE_NODE[resource] ?? 'cloud';
    if (rt === 'aws_security_group') return resource === 'bitsburg-demo-web' ? 'web' : 'cloud';
    if (rt === 'host' || rt === 'aws_instance' || rt === 'aws_ec2_instance') return resource.includes('bitsburg-demo') ? 'host' : 'cloud';
    if (rt.includes('image')) return IMAGE_NODE.find(([needle]) => resource.includes(needle))?.[1] ?? 'image';
    if (rt === 'repository') return 'repo';
    return 'cloud';
}

export type Counts = Record<Severity, number> & { total: number };

const emptyCounts = (): Counts => ({ critical: 0, high: 0, medium: 0, low: 0, info: 0, total: 0 });

function add(c: Counts, sev: Severity, n = 1) {
    c[sev] += n;
    c.total += n;
}

export const worstOf = (c: Counts): Severity | null => SEVERITIES.find((s) => c[s] > 0) ?? null;
export const urgentOf = (c: Counts) => c.critical + c.high;

export type ScopedFinding = SecurityFinding & { sev: Severity; category: Category; group: GroupKey; url: string };

export type GroupSecurity = { key: GroupKey; label: string; counts: Counts; worst: Severity | null; findings: ScopedFinding[] };

export type RuleCount = { rule: string; count: number; worst: Severity; last: number };

export type Coverage = { label: string; state: 'on' | 'off'; count: number | null; note: string; how?: string };

export type SecurityModel = {
    generatedAt: number;
    siemFrom: number;
    hasFindings: boolean;
    hasSignals: boolean;
    counts: Counts;
    byCategory: { category: Category; counts: Counts }[];
    groups: GroupSecurity[];
    byGroup: Map<GroupKey, GroupSecurity>;
    priority: ScopedFinding[];
    config: ScopedFinding[];
    exploitable: number;
    signals: SecuritySignal[];
    signalCounts: Counts;
    signalRules: RuleCount[];
    signalSeries: Series[];
    signalColors: string[];
    signalWindow: Window;
    signalsTruncated: boolean;
    coverage: Coverage[];
    failures: string[];
};

const DAY_MS = 86_400_000;
const KST_OFFSET_MS = 9 * 3_600_000;

type CoverageDef = Omit<Coverage, 'state' | 'count'> & { enabled: boolean; match?: (c: FindingCount, category: Category, group: GroupKey) => boolean; signals?: boolean };

/** `enabled` mirrors docker-compose.yml and the Agent config today; data flowing in also flips a row to on. */
const COVERAGE: CoverageDef[] = [
    { label: '클라우드 설정 (CSPM)', enabled: true, note: 'AWS 보안 그룹 · S3 · IAM', match: (_, cat) => cat === 'cspm' || cat === 'iac' || cat === 'identity' },
    { label: '민감 데이터 스캐너 (SDS)', enabled: true, note: '로그의 주민번호·휴대폰 번호 형식 탐지', match: (_, cat) => cat === 'sds' },
    { label: 'Cloud SIEM', enabled: true, note: 'AWS CloudTrail 탐지 (계정 557652101750 전체)', signals: true },
    { label: 'App & API Protection', enabled: false, note: '공격 탐지·차단 (AAP 신호)', how: 'dd-trace 환경 변수 DD_APPSEC_ENABLED=true' },
    {
        label: 'IAST · 런타임 SCA',
        enabled: false,
        note: '실행 중 코드·라이브러리 취약점',
        how: 'DD_IAST_ENABLED=true, DD_APPSEC_SCA_ENABLED=true',
        match: (_, cat, group) => cat === 'runtime' || (cat === 'sca' && group !== 'repo'),
    },
    {
        label: '호스트 · 컨테이너 취약점',
        enabled: false,
        note: 'EC2 패키지 · 컨테이너 이미지',
        how: 'Agent에 DD_SBOM_ENABLED, DD_SBOM_HOST_ENABLED, DD_SBOM_CONTAINER_IMAGE_ENABLED=true',
        match: (_, cat) => cat === 'host' || cat === 'image',
    },
    { label: 'Workload Protection', enabled: false, note: '컨테이너 런타임 위협 탐지', how: 'Agent system-probe에 DD_RUNTIME_SECURITY_CONFIG_ENABLED=true' },
    {
        label: '저장소 Code Security',
        enabled: false,
        note: 'leedoing/bitburg-exchange SAST · SCA · 시크릿',
        how: 'Datadog UI에서 GitHub 연동 후 저장소 스캔 켜기',
        match: (_, cat, group) => cat === 'sast' || cat === 'secret' || (cat === 'sca' && group === 'repo'),
    },
];

export function buildSecurityModel(d: SecurityData): SecurityModel {
    const counts = emptyCounts();
    const catMap = new Map<Category, Counts>();
    const groupMap = new Map<GroupKey, GroupSecurity>();
    const group = (key: GroupKey) => {
        let g = groupMap.get(key);
        if (!g) {
            g = { key, label: groupLabel(key), counts: emptyCounts(), worst: null, findings: [] };
            groupMap.set(key, g);
        }
        return g;
    };

    for (const c of d.counts ?? []) {
        const sev = toSeverity(c.severity);
        const cat = categoryOf(c.type);
        add(counts, sev, c.n);
        if (!catMap.has(cat)) catMap.set(cat, emptyCounts());
        add(catMap.get(cat)!, sev, c.n);
        add(group(groupFor(c.resourceType, c.resource)).counts, sev, c.n);
    }

    const scope = (f: SecurityFinding): ScopedFinding => ({
        ...f,
        sev: toSeverity(f.severity),
        category: categoryOf(f.type),
        group: groupFor(f.resourceType, f.resource),
        url: findingUrl(f.id),
    });
    const bySeverity = (a: ScopedFinding, b: ScopedFinding) =>
        SEVERITY_RANK[b.sev] - SEVERITY_RANK[a.sev] || Number(b.exploit) - Number(a.exploit) || (b.score ?? 0) - (a.score ?? 0);
    const priority = (d.priority ?? []).map(scope).sort(bySeverity);
    const config = (d.config ?? []).map(scope).sort(bySeverity);
    const seen = new Set<string>();
    for (const f of [...priority, ...config]) {
        if (seen.has(f.id)) continue;
        seen.add(f.id);
        group(f.group).findings.push(f);
    }
    for (const g of groupMap.values()) {
        g.worst = worstOf(g.counts);
        g.findings.sort(bySeverity);
    }
    const groups = GROUP_ORDER.map((k) => groupMap.get(k)).filter((g): g is GroupSecurity => g !== undefined && g.counts.total > 0);

    const signals = d.signals ?? [];
    const signalCounts = emptyCounts();
    const ruleMap = new Map<string, RuleCount>();
    // Days start at midnight KST, matching the Asia/Seoul labels, whatever the viewer's timezone.
    const day0 = Math.floor((d.siemFrom + KST_OFFSET_MS) / DAY_MS) * DAY_MS - KST_OFFSET_MS;
    // Signal timestamps can run ahead of the local clock; the last bar must still hold them.
    const end = Math.max(d.generatedAt, ...signals.map((s) => s.ts));
    const days: number[] = [];
    for (let t = day0; t <= end; t += DAY_MS) days.push(t);
    const perSev = Object.fromEntries(SEVERITIES.map((s) => [s, days.map(() => 0)])) as Record<Severity, number[]>;
    for (const s of signals) {
        const sev = toSeverity(s.severity);
        add(signalCounts, sev);
        const r = ruleMap.get(s.rule) ?? { rule: s.rule, count: 0, worst: sev, last: s.ts };
        r.count += 1;
        if (SEVERITY_RANK[sev] > SEVERITY_RANK[r.worst]) r.worst = sev;
        r.last = Math.max(r.last, s.ts);
        ruleMap.set(s.rule, r);
        const i = Math.floor((s.ts - day0) / DAY_MS);
        if (i >= 0 && i < days.length) perSev[sev][i] += 1;
    }
    const shown = [...SEVERITIES].reverse().filter((s) => signalCounts[s] > 0);
    const signalSeries: Series[] = shown.map((s) => ({ label: SEVERITY_LABEL[s], points: days.map((t, i) => [t, perSev[s][i]] as [number, number]) }));

    const coverage: Coverage[] = COVERAGE.map(({ enabled, match, signals: usesSignals, ...rest }) => {
        let count: number | null = null;
        if (usesSignals) count = d.signals ? signals.length : null;
        else if (match && d.counts) {
            count = d.counts
                .filter((c) => match(c, categoryOf(c.type), groupFor(c.resourceType, c.resource)))
                .reduce((n, c) => n + c.n, 0);
        }
        return { ...rest, state: enabled || (count ?? 0) > 0 ? 'on' : 'off', count };
    });

    return {
        generatedAt: d.generatedAt,
        siemFrom: d.siemFrom,
        hasFindings: d.counts !== null,
        hasSignals: d.signals !== null,
        counts,
        byCategory: [...catMap].map(([category, c]) => ({ category, counts: c })).sort((a, b) => b.counts.total - a.counts.total),
        groups,
        byGroup: groupMap,
        priority,
        config,
        exploitable: priority.filter((f) => f.exploit).length,
        signals,
        signalCounts,
        signalRules: [...ruleMap.values()].sort((a, b) => SEVERITY_RANK[b.worst] - SEVERITY_RANK[a.worst] || b.count - a.count),
        signalSeries,
        signalColors: shown.map((s) => SEVERITY_HEX[s]),
        signalWindow: { from: day0, to: (days[days.length - 1] ?? day0) + DAY_MS },
        signalsTruncated: d.signalsTruncated,
        coverage,
        failures: d.failures,
    };
}

export function breakdown(c: Counts): string {
    return SEVERITIES.filter((s) => c[s] > 0)
        .map((s) => `${SEVERITY_LABEL[s]} ${c[s]}`)
        .join(' · ');
}
