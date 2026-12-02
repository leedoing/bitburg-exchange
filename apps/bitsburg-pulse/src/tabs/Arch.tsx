import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { getAdminState } from '../admin.backend';
import { getArch } from '../arch.backend';
import { getSecurity } from '../security.backend';
import { ARCH_NODES, type ArchNodeId } from '../shared/arch';
import { containersUrl, logsUrl, rumUrl, tracesUrl } from '../shared/links';
import { LEVEL_LABEL, type ArchData, type FaultWindow, type RangeKey, type Window } from '../shared/types';
import { ArchMap } from '../ui/ArchMap';
import { errRate, LEVEL_COLOR, perMin, buildArchModel, type ArchModel, type NodeView } from '../ui/archModel';
import { Chart } from '../ui/Chart';
import { count, elapsed, pct, secs } from '../ui/format';
import { Card, ErrorBox, FaultBanner, LevelTag, Loading, Tile } from '../ui/parts';
import { breakdown, buildSecurityModel, CATEGORY_LABEL, SEVERITY_LABEL, type GroupSecurity, type SecurityModel } from '../ui/securityModel';
import { Sparkline } from '../ui/Sparkline';
import { useNow } from '../ui/useNow';

const SERVICE_ROWS: ArchNodeId[] = ['gateway', 'auth', 'kyc', 'wallet', 'order', 'kycVendor', 'bank', 'matching', 'admin'];

const nodeLabel = (service: string) => Object.values(ARCH_NODES).find((n) => n.service === service)?.label ?? service;

function nodeLinks(n: NodeView, w: Window): { label: string; href: string }[] {
    const links: { label: string; href: string }[] = [];
    const svc = n.def.service;
    if (n.def.id === 'browser') links.push({ label: 'RUM API 호출', href: rumUrl('@type:resource @resource.type:(fetch OR xhr)', w) });
    else if (svc) links.push({ label: 'APM 트레이스', href: tracesUrl(`service:${svc}`, w) }, { label: '로그', href: logsUrl(`service:${svc}`, w) });
    if (n.def.id === 'postgres') links.push({ label: 'DB 쿼리 span', href: tracesUrl('operation_name:pg.query', w) });
    if (n.def.container) links.push({ label: '컨테이너', href: containersUrl(w) });
    return links;
}

function FaultNote({ n, now }: { n: NodeView; now: number }) {
    const f = n.fault;
    if (!f) return null;
    const ongoing = f.end === null;
    return (
        <div className="arch-fault-note" role="status">
            <strong>
                ⚡ {f.label} {ongoing ? '장애 주입 중' : '장애 구간'}
            </strong>
            <span>
                {f.start !== null ? `시작 후 ${elapsed(f.start, ongoing ? now : (f.end ?? now))}` : '시작 이벤트 없음'}
                {f.remainingSec !== null && ` · 자동 종료까지 ${Math.ceil(f.remainingSec / 60)}분`}
                {f.intensity !== null && ` · 강도 ${Math.round(f.intensity * 100)}%`}
            </span>
            <span className="muted">{f.effect}</span>
        </div>
    );
}

function EdgeList({ title, edges, side }: { title: string; edges: ArchModel['edges']; side: 'from' | 'to' }) {
    if (!edges.length) return null;
    return (
        <>
            <h4>{title}</h4>
            <ul className="arch-edge-list">
                {edges.map((e) => {
                    const er = errRate(e.stat);
                    return (
                        <li key={e.def.id} className={e.faults.length ? 'arch-edge-row-fault' : undefined}>
                            <span className="arch-dot" style={{ background: e.faults.length ? 'var(--bad)' : LEVEL_COLOR[e.level] }} />
                            <span>
                                {ARCH_NODES[e.def[side]].label} <span className="muted">· {e.def.label}</span>
                            </span>
                            <span className="arch-edge-nums">
                                {e.def.id === 'traffic-browser'
                                    ? `세션 ${count(e.stat?.requests ?? 0)}`
                                    : `${perMin(e.rpm)} · p95 ${secs(e.stat?.p95 ?? 0)}${er !== null ? ` · 에러 ${pct(er * 100)}` : ''}`}
                            </span>
                        </li>
                    );
                })}
            </ul>
        </>
    );
}

function SecurityList({ g }: { g: GroupSecurity }) {
    return (
        <>
            <h4>🛡 보안 · 열린 항목 {g.counts.total}건</h4>
            <div className="muted small">{breakdown(g.counts)}</div>
            <ul className="arch-sec-list">
                {g.findings.slice(0, 5).map((f) => (
                    <li key={f.id}>
                        <span className={`sev-tag sev-${f.sev}`}>{SEVERITY_LABEL[f.sev]}</span>
                        <a href={f.url} target="_blank" rel="noreferrer" title="Datadog에서 발견 항목 보기">
                            {f.title} ↗
                        </a>
                        <span className="muted small">{CATEGORY_LABEL[f.category]}</span>
                    </li>
                ))}
            </ul>
        </>
    );
}

function DetailPanel({ model, data, selected, onSelect, security }: { model: ArchModel; data: ArchData; selected: ArchNodeId | null; onSelect: (id: ArchNodeId | null) => void; security: SecurityModel | null }) {
    const now = useNow();
    const w = data.range.window;
    if (!selected) {
        return (
            <Card title="지금 어디가 문제인가" extra={<LevelTag level={model.overall} />} className="arch-detail">
                <ul className="arch-situations">
                    {model.situations.map((s) => (
                        <li key={`${s.title}${s.detail}`}>
                            <LevelTag level={s.level} />
                            {s.node ? (
                                <button type="button" className="arch-link-btn" onClick={() => onSelect(s.node ?? null)}>
                                    {s.title}
                                </button>
                            ) : (
                                <strong>{s.title}</strong>
                            )}
                            <span className="muted small">{s.detail}</span>
                        </li>
                    ))}
                </ul>
                {model.faults.map((f) => (
                    <FaultNote key={f.name} n={model.nodes[f.target]} now={now} />
                ))}
                <p className="muted small">지도에서 노드를 누르면 그 노드를 지나는 호출 경로만 강조되고, 여기에 상세가 나옵니다.</p>
            </Card>
        );
    }
    const n = model.nodes[selected];
    const s = n.stat;
    const er = errRate(s);
    const incoming = model.edges.filter((e) => e.def.to === selected);
    const outgoing = model.edges.filter((e) => e.def.from === selected);
    const sec = security?.byGroup.get(selected);
    return (
        <Card
            title={`${n.def.icon} ${n.def.label}`}
            extra={
                <span className="arch-detail-head">
                    <LevelTag level={n.level} />
                    <button type="button" className="arch-link-btn" onClick={() => onSelect(null)}>
                        ✕ 선택 해제
                    </button>
                </span>
            }
            className="arch-detail"
        >
            <p className="arch-role">{n.def.role}</p>
            <FaultNote n={n} now={now} />
            {n.reasons.length > 0 && (
                <ul className="arch-reasons">
                    {n.reasons.map((r) => (
                        <li key={r}>{r}</li>
                    ))}
                </ul>
            )}
            <dl className="arch-kv">
                {n.def.service && (
                    <>
                        <dt>서비스</dt>
                        <dd>
                            <code>{n.def.service}</code>
                        </dd>
                    </>
                )}
                {s && (
                    <>
                        <dt>{selected === 'postgres' ? '쿼리' : '요청'}</dt>
                        <dd>
                            {count(s.requests)} ({n.rpm !== null ? perMin(n.rpm) : '-'})
                        </dd>
                        <dt>에러</dt>
                        <dd>
                            {count(s.errors)} {er !== null && `(${pct(er * 100)})`}
                        </dd>
                        <dt>p95</dt>
                        <dd>
                            {secs(s.p95)} <span className="muted small">주의 {n.def.p95[0]}초 · 장애 {n.def.p95[1]}초</span>
                        </dd>
                    </>
                )}
                {n.container && (
                    <>
                        <dt>컨테이너</dt>
                        <dd>
                            <code>{n.def.container}</code> · CPU {Math.round(n.container.cpuPct)}% · 메모리 {Math.round(n.container.memMb)}MB
                        </dd>
                    </>
                )}
                {selected === 'agent' && (
                    <>
                        <dt>받은 스팬</dt>
                        <dd>{count(data.host.spans)}</dd>
                    </>
                )}
            </dl>
            {selected === 'postgres' && (
                <p className="muted small">
                    모든 서비스가 5초마다 장애 스위치(demo_state)를 읽는 쿼리는 빼고 셉니다. postgres 통합 메트릭은 켜져 있지 않아 서비스 쪽 APM 쿼리 span(trace.pg.query)으로 봅니다.
                </p>
            )}
            <EdgeList title="들어오는 호출" edges={incoming} side="from" />
            <EdgeList title="나가는 호출" edges={outgoing} side="to" />
            {sec && sec.counts.total > 0 && <SecurityList g={sec} />}
            <div className="arch-links">
                {nodeLinks(n, w).map((l) => (
                    <a key={l.label} className="pill" href={l.href} target="_blank" rel="noreferrer">
                        {l.label} ↗
                    </a>
                ))}
            </div>
        </Card>
    );
}

function FlowTable({ model, data, onSelect }: { model: ArchModel; data: ArchData; onSelect: (id: ArchNodeId) => void }) {
    return (
        <table className="funnel arch-flow">
            <thead>
                <tr>
                    <th>서비스</th>
                    <th>상태</th>
                    <th>요청</th>
                    <th>에러율</th>
                    <th>p95</th>
                    <th>요청 추이</th>
                    <th>다음 호출</th>
                    <th />
                </tr>
            </thead>
            <tbody>
                {SERVICE_ROWS.map((id) => {
                    const n = model.nodes[id];
                    const s = n.stat;
                    const er = errRate(s);
                    const series = data.series.find((x) => x.label === n.def.service);
                    const out = model.edges.filter((e) => e.def.from === id);
                    return (
                        <tr key={id} className={n.fault ? 'arch-row-fault' : undefined}>
                            <td>
                                <button type="button" className="arch-link-btn" onClick={() => onSelect(id)} title="지도에서 이 노드 경로 강조">
                                    {n.def.icon} {n.def.label}
                                </button>
                            </td>
                            <td>
                                <LevelTag level={n.level} />
                            </td>
                            <td>
                                {count(s?.requests ?? 0)} <span className="muted small">{n.rpm !== null ? perMin(n.rpm) : ''}</span>
                            </td>
                            <td className={er !== null && er >= 0.01 ? 'arch-cell-warn' : undefined}>{er !== null ? pct(er * 100, 2) : '-'}</td>
                            <td>{secs(s?.p95 ?? 0)}</td>
                            <td>
                                <Sparkline points={series?.points ?? []} color={LEVEL_COLOR[n.level === 'idle' ? 'ok' : n.level]} />
                            </td>
                            <td className="small">
                                {out.length === 0
                                    ? <span className="muted">-</span>
                                    : out.map((e) => (
                                          <span key={e.def.id} className={`arch-chip ${e.faults.length ? 'arch-chip-fault' : ''}`}>
                                              {ARCH_NODES[e.def.to].label} {perMin(e.rpm)}
                                              {e.stat && e.stat.requests > 0 ? ` · ${secs(e.stat.p95)}` : ''}
                                          </span>
                                      ))}
                            </td>
                            <td>
                                {n.def.service && (
                                    <a className="pill" href={tracesUrl(`service:${n.def.service}`, data.range.window)} target="_blank" rel="noreferrer">
                                        APM ↗
                                    </a>
                                )}
                            </td>
                        </tr>
                    );
                })}
            </tbody>
        </table>
    );
}

export function Arch({ range }: { range: RangeKey }) {
    const [selected, setSelected] = useState<ArchNodeId | null>(null);
    const [badges, setBadges] = useState(true);
    const q = useQuery({ queryKey: ['arch', range], queryFn: () => getArch(range), refetchInterval: 30_000 });
    const admin = useQuery({ queryKey: ['admin'], queryFn: () => getAdminState(), refetchInterval: 10_000 });
    const sec = useQuery({ queryKey: ['security'], queryFn: () => getSecurity(), enabled: badges, staleTime: 300_000, refetchInterval: 300_000 });
    const secModel = useMemo(() => (sec.data ? buildSecurityModel(sec.data) : null), [sec.data]);
    const model = useMemo(() => (q.data ? buildArchModel(q.data, admin.data) : null), [q.data, admin.data]);
    if (q.isLoading) return <Loading what="아키텍처·트래픽" />;
    if (q.isError || !q.data || !model) return <ErrorBox error={q.error} />;
    const d = q.data;
    const w = d.range.window;
    const gw = model.nodes.gateway.stat;
    const gwErr = errRate(gw) ?? 0;
    const bannerFaults: FaultWindow[] = model.live ? model.faults.map((f) => ({ name: f.name, kind: 'fault', start: f.start ?? d.now, end: null })) : [];
    const offMap = secModel && badges ? secModel.groups.filter((g) => g.key === 'image' || g.key === 'cloud' || g.key === 'repo') : [];
    const errorSeries = d.errorSeries.filter((s) => s.points.some((p) => p[1] > 0));
    const label = (s: { label: string; points: [number, number][] }) => ({ ...s, label: nodeLabel(s.label) });
    const serviceOf = (lbl: string | null) => Object.values(ARCH_NODES).find((n) => n.label === lbl)?.service ?? null;

    return (
        <div className="stack">
            <FaultBanner faults={bannerFaults} campaign={null} />
            <div className="tiles">
                <Tile
                    label={`브라우저 API 호출 (${d.range.label})`}
                    value={d.rum.apiCalls}
                    format={(n) => `${count(n)}건`}
                    sub={`p95 ${secs(d.rum.apiP95 / 1e9)} · 실패 ${count(d.rum.apiErrors)}건 · 세션 ${count(d.rum.sessions)}`}
                    href={rumUrl('@type:resource @resource.type:(fetch OR xhr)', w)}
                />
                <Tile
                    label="api-gateway 요청"
                    value={gw?.requests ?? 0}
                    format={(n) => `${count(n)}건`}
                    sub={`${perMin(model.nodes.gateway.rpm ?? 0)} · p95 ${secs(gw?.p95 ?? 0)}`}
                    href={tracesUrl('service:bitsburg-api-gateway', w)}
                    linkTitle="APM Trace Explorer에서 보기"
                />
                <Tile
                    label="API 에러율 (api-gateway)"
                    value={gwErr * 100}
                    format={(n) => pct(n, 2)}
                    level={gwErr >= 0.05 ? 'bad' : gwErr >= 0.01 ? 'warn' : 'ok'}
                    sub={`에러 ${count(gw?.errors ?? 0)}건 · 1% 주의 · 5% 장애`}
                    href={tracesUrl('service:bitsburg-api-gateway status:error', w)}
                    linkTitle="APM Trace Explorer에서 보기"
                />
                <Tile
                    label="EC2 CPU (2 vCPU 평균)"
                    value={d.host.cpuPct}
                    format={(n) => pct(n, 0)}
                    level={d.host.cpuPct >= 90 ? 'bad' : d.host.cpuPct >= 70 ? 'warn' : 'ok'}
                    sub={`메모리 ${pct(d.host.memPct, 0)} · 컨테이너 ${Object.keys(d.containers).length}개`}
                    href={containersUrl(w)}
                    linkTitle="Datadog 컨테이너 화면에서 보기"
                />
            </div>
            <div className="arch-layout">
                <Card
                    title="엔드투엔드 아키텍처"
                    extra={
                        <label className="arch-toggle">
                            <input type="checkbox" checked={badges} onChange={(ev) => setBadges(ev.target.checked)} />
                            🛡 보안 배지
                        </label>
                    }
                >
                    <ArchMap model={model} data={d} selected={selected} onSelect={setSelected} security={badges ? (secModel?.byGroup ?? null) : null} />
                    <div className="arch-legend">
                        <span>
                            <i className="lg-line" /> 선 굵기 = 분당 처리량
                        </span>
                        <span>
                            <i className="lg-dot" /> 점 = 요청 흐름 (빠를수록 많음)
                        </span>
                        {(['ok', 'warn', 'bad', 'idle'] as const).map((l) => (
                            <span key={l}>
                                <i className="lg-swatch" style={{ background: LEVEL_COLOR[l] }} /> {LEVEL_LABEL[l]}
                            </span>
                        ))}
                        <span>
                            <i className="lg-fault" /> 장애 경로
                        </span>
                        <span>
                            <i className="lg-control" /> 장애 스위치 쓰기
                        </span>
                        {badges && <span>🛡 숫자 = 치명·높음 건수 (없으면 열린 항목 전체), 색 = 가장 높은 심각도</span>}
                    </div>
                    {offMap.length > 0 && (
                        <div className="arch-offmap">
                            {offMap.map((g) => (
                                <span key={g.key} className="arch-chip" title={breakdown(g.counts)}>
                                    🛡 {g.label} {g.counts.total}건
                                </span>
                            ))}
                        </div>
                    )}
                    {badges && sec.isError && <div className="muted small">보안 배지를 불러오지 못했습니다.</div>}
                </Card>
                <DetailPanel model={model} data={d} selected={selected} onSelect={setSelected} security={badges ? secModel : null} />
            </div>
            <Card title={`서비스별 트래픽 흐름 (${d.range.label})`}>
                <FlowTable model={model} data={d} onSelect={setSelected} />
            </Card>
            <div className="grid-2">
                <Card title="서비스별 요청 수">
                    <Chart
                        series={d.series.map(label)}
                        window={w}
                        faults={d.windows}
                        link={(lbl, bw) => tracesUrl(serviceOf(lbl) ? `service:${serviceOf(lbl)}` : 'service:bitsburg-*', bw)}
                        linkTarget="APM Trace Explorer"
                    />
                </Card>
                <Card title="서비스별 에러 수">
                    <Chart
                        series={errorSeries.map(label)}
                        window={w}
                        faults={d.windows}
                        kind="bar"
                        empty="이 구간에 서버 에러가 없습니다"
                        link={(lbl, bw) => tracesUrl(`${serviceOf(lbl) ? `service:${serviceOf(lbl)}` : 'service:bitsburg-*'} status:error`, bw)}
                        linkTarget="APM Trace Explorer"
                    />
                </Card>
            </div>
            {d.failures.length > 0 && <div className="muted small">일부 지표를 불러오지 못했습니다: {d.failures.join(' / ')}</div>}
            <div className="muted small">
                출처: APM trace.express.request · trace.http.request(peer.service) · trace.pg.query, RUM resource, container.* · system.* (host:bitsburg-demo). 장애 상태는 admin
                /admin/state와 Datadog Event.
            </div>
        </div>
    );
}
