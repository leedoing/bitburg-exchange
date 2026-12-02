import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { getSecurity } from '../security.backend';
import { SECURITY_SUMMARY_URL, signalsUrl } from '../shared/links';
import { SIEM_WINDOW_DAYS } from '../shared/types';
import { Chart } from '../ui/Chart';
import { count, dateTime, day } from '../ui/format';
import { Card, ErrorBox, Loading, Tile } from '../ui/parts';
import {
    breakdown,
    buildSecurityModel,
    CATEGORY_LABEL,
    SEVERITIES,
    SEVERITY_LABEL,
    urgentOf,
    type ScopedFinding,
    type Severity,
} from '../ui/securityModel';
import { ZoomContext } from '../ui/zoom';

const SIEM_QUERY = '@workflow.rule.type:("Log Detection" OR "Signal Correlation")';
const SEVERITY_BY_LABEL = Object.fromEntries(SEVERITIES.map((s) => [SEVERITY_LABEL[s], s])) as Record<string, Severity>;
const ruleQuery = (rule: string) => `${SIEM_QUERY} @workflow.rule.name:"${rule.replace(/"/g, '\\"')}"`;

function SevTag({ sev }: { sev: Severity }) {
    return <span className={`sev-tag sev-${sev}`}>{SEVERITY_LABEL[sev]}</span>;
}

function FindingList({ items, empty }: { items: ScopedFinding[]; empty: string }) {
    if (!items.length) return <div className="muted small">{empty}</div>;
    return (
        <ul className="sec-list">
            {items.map((f) => (
                <li key={f.id}>
                    <SevTag sev={f.sev} />
                    <div>
                        <a href={f.url} target="_blank" rel="noreferrer" title="Datadog에서 발견 항목 보기">
                            {f.title} ↗
                        </a>
                        <div className="muted small">
                            {f.resource} · <code>{f.resourceType}</code>
                            {f.file && <> · {f.file}</>}
                            {f.pkg && (
                                <>
                                    {' '}
                                    · {f.pkg}
                                    {f.pkgVersion && `@${f.pkgVersion}`}
                                </>
                            )}
                            {f.exploit && <span className="pill pill-bad"> 공개된 악용 코드 있음</span>}
                        </div>
                        {f.remediation && <div className="small sec-fix">조치: {f.remediation}</div>}
                    </div>
                </li>
            ))}
        </ul>
    );
}

export function Security() {
    const q = useQuery({ queryKey: ['security'], queryFn: () => getSecurity(), staleTime: 300_000, refetchInterval: 300_000 });
    const m = useMemo(() => (q.data ? buildSecurityModel(q.data) : null), [q.data]);
    if (q.isLoading) return <Loading what="보안" />;
    if (q.isError || !m) return <ErrorBox error={q.error} />;

    const siemWindow = { from: m.siemFrom, to: m.signalWindow.to };
    const urgent = urgentOf(m.counts);
    const coverageOn = m.coverage.filter((c) => c.state === 'on').length;
    const cloud = m.config.filter((f) => f.category === 'cspm' || f.category === 'iac' || f.category === 'identity');
    const sds = m.config.filter((f) => f.category === 'sds');
    const na = (ok: boolean, v: string) => (ok ? v : '조회 실패');

    return (
        <div className="stack">
            <div className="sec-scope">
                <strong>현재 열린 항목 · SIEM 최근 {SIEM_WINDOW_DAYS}일</strong>
                <span className="muted">
                    {dateTime(m.generatedAt)} 기준 · 5분마다 갱신 · 기간 토글과 드래그 줌의 영향을 받지 않습니다 · 범위: 이름에 bitsburg/bitburg가 들어간 리소스
                </span>
            </div>
            <div className="tiles">
                <Tile
                    label="열린 보안 발견 항목"
                    value={m.counts.total}
                    format={(n) => na(m.hasFindings, `${count(n)}건`)}
                    sub={m.counts.total ? breakdown(m.counts) : '열린 항목 없음'}
                    href={SECURITY_SUMMARY_URL}
                    linkTitle="Datadog Security 요약에서 보기"
                />
                <Tile
                    label="치명 · 높음"
                    value={urgent}
                    format={(n) => na(m.hasFindings, `${count(n)}건`)}
                    level={urgent > 0 ? 'bad' : 'ok'}
                    sub={urgent ? `공개된 악용 코드 있음 ${m.exploitable}건` : '먼저 고칠 항목 없음'}
                />
                <Tile
                    label={`Cloud SIEM 신호 (${SIEM_WINDOW_DAYS}일 · AWS 계정 전체)`}
                    value={m.signals.length}
                    format={(n) => na(m.hasSignals, `${count(n)}${m.signalsTruncated ? '+' : ''}건`)}
                    level={m.signalCounts.critical + m.signalCounts.high > 0 ? 'bad' : m.signalCounts.medium > 0 ? 'warn' : 'ok'}
                    sub={breakdown(m.signalCounts) || '신호 없음'}
                    href={signalsUrl(SIEM_QUERY, siemWindow)}
                    linkTitle="Cloud SIEM 신호 화면에서 보기"
                />
                <Tile label="수집 중인 보안 제품" value={coverageOn} format={(n) => `${n} / ${m.coverage.length}`} sub="아래 '수집 범위'에서 꺼진 항목 확인" />
            </div>

            <div className="grid-2">
                <Card title="컴포넌트별 보안 현황">
                    <table className="funnel sec-table">
                        <thead>
                            <tr>
                                <th>컴포넌트</th>
                                {SEVERITIES.map((s) => (
                                    <th key={s}>{SEVERITY_LABEL[s]}</th>
                                ))}
                                <th>합계</th>
                            </tr>
                        </thead>
                        <tbody>
                            {m.groups.map((g) => (
                                <tr key={g.key}>
                                    <td>{g.label}</td>
                                    {SEVERITIES.map((s) => (
                                        <td key={s} className={g.counts[s] ? `sev-cell sev-${s}` : 'muted'}>
                                            {g.counts[s] || '-'}
                                        </td>
                                    ))}
                                    <td>
                                        <b>{g.counts.total}</b>
                                    </td>
                                </tr>
                            ))}
                            <tr className="sec-account-row">
                                <td>AWS 계정 전체 (Cloud SIEM 신호)</td>
                                {SEVERITIES.map((s) => (
                                    <td key={s} className={m.signalCounts[s] ? `sev-cell sev-${s}` : 'muted'}>
                                        {m.signalCounts[s] || '-'}
                                    </td>
                                ))}
                                <td>
                                    <b>{m.signals.length}</b>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                    <p className="muted small">
                        리소스 종류(resource_type)로 지도 노드를 정합니다. 로그·서비스 → 서비스 노드, 보안 그룹 bitsburg-demo-web → web, 호스트 → EC2. SIEM 신호는 특정 리소스가 아니라 계정
                        전체 기준이라 따로 셉니다.
                    </p>
                </Card>
                <Card title="먼저 고칠 항목 (치명 · 높음)">
                    <FindingList
                        items={m.priority.slice(0, 15)}
                        empty={m.hasFindings ? '치명·높음 열린 항목이 없습니다. 취약점 스캔(SCA·SBOM)은 아직 꺼져 있어 라이브러리·이미지 취약점은 집계되지 않습니다.' : '조회 실패'}
                    />
                </Card>
            </div>

            <Card title={`Cloud SIEM 신호 (최근 ${SIEM_WINDOW_DAYS}일 · AWS 계정 전체)`}>
                <ZoomContext.Provider value={null}>
                    <Chart
                        series={m.signalSeries}
                        colors={m.signalColors}
                        window={m.signalWindow}
                        kind="bar"
                        height={170}
                        tickFormat={day}
                        empty={m.hasSignals ? '최근 30일 동안 신호가 없습니다' : 'SIEM 신호를 불러오지 못했습니다'}
                        link={(lbl, bw) => signalsUrl(lbl && SEVERITY_BY_LABEL[lbl] ? `${SIEM_QUERY} status:${SEVERITY_BY_LABEL[lbl]}` : SIEM_QUERY, bw)}
                        linkTarget="Cloud SIEM"
                    />
                </ZoomContext.Provider>
                <table className="funnel sec-table">
                    <thead>
                        <tr>
                            <th>탐지 규칙</th>
                            <th>최고 심각도</th>
                            <th>건수</th>
                            <th>마지막</th>
                        </tr>
                    </thead>
                    <tbody>
                        {m.signalRules.slice(0, 12).map((r) => (
                            <tr key={r.rule}>
                                <td>
                                    <a className="rum-link" href={signalsUrl(ruleQuery(r.rule), siemWindow)} target="_blank" rel="noreferrer" title="이 규칙의 신호 보기">
                                        {r.rule} ↗
                                    </a>
                                </td>
                                <td>
                                    <SevTag sev={r.worst} />
                                </td>
                                <td>{count(r.count)}</td>
                                <td className="muted">{dateTime(r.last)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                {m.signalRules.length > 12 && <div className="muted small">외 {m.signalRules.length - 12}개 규칙</div>}
            </Card>

            <div className="grid-2">
                <Card title="클라우드 설정 오류 (CSPM)">
                    <FindingList items={cloud} empty={m.hasFindings ? '열린 설정 오류가 없습니다' : '조회 실패'} />
                </Card>
                <Card title="로그 속 민감 데이터 (SDS)">
                    <FindingList items={sds} empty={m.hasFindings ? '탐지된 민감 데이터가 없습니다' : '조회 실패'} />
                    {sds.length > 0 && (
                        <p className="muted small">
                            로그 본문에 주민등록번호·휴대폰 번호 형식이 남았다는 뜻입니다. 데모 데이터는 가짜 값이지만, 운영이라면 Sensitive Data Scanner 마스킹 규칙이나 로그 출력 코드를
                            고칩니다.
                        </p>
                    )}
                </Card>
            </div>

            <div className="grid-2">
                <Card title="분류별 건수">
                    {m.byCategory.length === 0 ? (
                        <div className="muted small">열린 항목이 없습니다</div>
                    ) : (
                        <table className="funnel sec-table">
                            <thead>
                                <tr>
                                    <th>분류</th>
                                    {SEVERITIES.map((s) => (
                                        <th key={s}>{SEVERITY_LABEL[s]}</th>
                                    ))}
                                    <th>합계</th>
                                </tr>
                            </thead>
                            <tbody>
                                {m.byCategory.map((c) => (
                                    <tr key={c.category}>
                                        <td>{CATEGORY_LABEL[c.category]}</td>
                                        {SEVERITIES.map((s) => (
                                            <td key={s} className={c.counts[s] ? `sev-cell sev-${s}` : 'muted'}>
                                                {c.counts[s] || '-'}
                                            </td>
                                        ))}
                                        <td>
                                            <b>{c.counts.total}</b>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </Card>
                <Card title="수집 범위">
                    <ul className="sec-coverage">
                        {m.coverage.map((c) => (
                            <li key={c.label} className={c.state === 'on' ? 'cov-on' : 'cov-off'}>
                                <span className={`cov-state ${c.state}`}>{c.state === 'on' ? '켜짐' : '꺼짐'}</span>
                                <div>
                                    <strong>{c.label}</strong>
                                    <span className={`cov-count ${c.state === 'on' && (c.count ?? 0) > 0 ? 'cov-has' : ''}`}>
                                        {c.state === 'off'
                                            ? '수집 안 됨 (꺼짐)'
                                            : c.count === null
                                              ? '조회 실패'
                                              : c.count === 0
                                                ? '문제 없음 (0건)'
                                                : `${count(c.count)}건`}
                                    </span>
                                    <div className="muted small">{c.note}</div>
                                    {c.how && c.state === 'off' && (
                                        <div className="small">
                                            켜는 법: <code>{c.how}</code>
                                        </div>
                                    )}
                                </div>
                            </li>
                        ))}
                    </ul>
                    <p className="muted small">꺼진 항목은 0건이 아니라 데이터가 없는 상태입니다. 해당 종류의 데이터가 들어오면 자동으로 켜짐으로 바뀝니다.</p>
                </Card>
            </div>

            {m.failures.length > 0 && <div className="error-box">일부 보안 데이터를 불러오지 못했습니다: {m.failures.join(' / ')}</div>}
            <div className="muted small">
                출처: DDSQL dd.security_findings (열린 항목, 음소거 제외, GROUP BY 집계 + 치명·높음 목록), dd.security_signals (Log Detection · Signal Correlation 규칙, timestamp 기준
                최근 {SIEM_WINDOW_DAYS}일).
            </div>
        </div>
    );
}
