import { useQuery } from '@tanstack/react-query';
import { useState, type CSSProperties, type FormEvent } from 'react';

import { getFlowSessions, getUserFlow } from '../flow.backend';
import { logsUrl, replayUrl, rumUrl, traceUrl, tracesUrl } from '../shared/links';
import type { FlowLayer, FlowRow, FlowSession, FlowStep, FlowStepState, RangeKey, UserFlowData } from '../shared/types';
import { dateTime } from '../ui/format';
import { Card, ErrorBox, Loading } from '../ui/parts';

const STEP_LABEL: Record<FlowStep, string> = { signup: '가입', kyc: 'KYC 본인인증', deposit: '원화 입금', trade: '주문' };
/** The customer's flow each demo step stands in for. */
const ANALOG: Record<FlowStep, string | null> = { signup: '가입', kyc: 'SNS 연동', deposit: '정산', trade: null };

const MAPPING: { step: FlowStep; services: string; why: string }[] = [
    { step: 'signup', services: 'bitsburg-auth', why: '입력하다 그만두는 이탈, 가입 API 실패' },
    { step: 'kyc', services: 'bitsburg-kyc → bitsburg-kyc-vendor (외부)', why: '외부 서비스 호출 · 타임아웃 · 거절 · 중도 취소' },
    { step: 'deposit', services: 'bitsburg-wallet → bitsburg-bank-gateway', why: '비동기 처리 · 에러 없이 "대기"로 멈춤' },
];

const KEYS: { key: string; what: string }[] = [
    { key: 'usr.id', what: '사람 · 여러 방문을 하나로' },
    { key: 'session.id', what: '한 번의 방문 · 세션 리플레이' },
    { key: 'operation key', what: '한 번의 시도 (가입·KYC·입금·주문)' },
    { key: 'trace_id', what: '브라우저 요청 = 서버 span = 서버 로그' },
    { key: 'step', what: '액션·에러·로그 공통 단계 태그' },
];

const LAYER_LABEL: Record<FlowLayer, string> = { view: '화면', action: '행동', operation: 'Operation', api: 'API 호출', error: '에러', log: '서버 로그' };

const STATE_LABEL: Record<FlowStepState, string> = { done: '완료', fail: '실패', stuck: '멈춤', pending: '진행 중', none: '—' };

const hms = (ms: number) => new Date(ms).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'Asia/Seoul' });

/** Same trace id → same color, so a browser API call and the server logs it caused line up visually. */
function traceHue(id: string): number {
    let h = 0;
    for (const ch of id.slice(-8)) h = (h * 31 + ch.charCodeAt(0)) % 360;
    return h;
}

function SessionItem({ s, active, onPick }: { s: FlowSession; active: boolean; onPick: () => void }) {
    return (
        <li>
            <button type="button" className={`flow-session ${active ? 'flow-session-on' : ''}`} onClick={onPick}>
                <span className="flow-session-head">
                    <strong>{s.usrName ?? '익명 방문자'}</strong>
                    <span className="muted small">{s.usrId ?? s.sessionId.slice(0, 8)}</span>
                    <span className="muted small flow-session-time">{dateTime(s.ts)}</span>
                </span>
                <span className="flow-issues">
                    {s.issues.length ? s.issues.map((i) => <span key={i.label} className="pill flow-issue">{i.label}</span>) : <span className="pill flow-ok">첫 입금까지 완료</span>}
                </span>
            </button>
        </li>
    );
}

function StepBar({ steps }: { steps: UserFlowData['steps'] }) {
    return (
        <div className="flow-steps">
            {steps.map((s, i) => (
                <div key={s.step} className={`flow-step fs-${s.state}`}>
                    <div className="flow-step-name">
                        {i + 1}. {STEP_LABEL[s.step]}
                        {ANALOG[s.step] && ANALOG[s.step] !== STEP_LABEL[s.step] && <span className="flow-analog"> ≈ {ANALOG[s.step]}</span>}
                    </div>
                    <div className="flow-step-state">{STATE_LABEL[s.state]}</div>
                    <div className="muted small">{s.note || ' '}</div>
                </div>
            ))}
        </div>
    );
}

function TraceChip({ id }: { id: string }) {
    return (
        <a className="trace-chip" style={{ '--h': traceHue(id) } as CSSProperties} href={traceUrl(id)} target="_blank" rel="noreferrer" title={`APM 트레이스 ${id}`}>
            trace …{id.slice(-6)}
        </a>
    );
}

function Row({ r, d }: { r: FlowRow; d: UserFlowData }) {
    const around = { from: r.ts - 2 * 60_000, to: r.ts + 2 * 60_000 };
    return (
        <tr className={`flow-row fl-${r.layer} lvl-${r.level}`}>
            <td className="flow-time">{hms(r.ts)}</td>
            <td>
                <span className={`flow-layer fl-${r.layer}`}>{LAYER_LABEL[r.layer]}</span>
            </td>
            <td className="muted small">{r.step ? STEP_LABEL[r.step] : ''}</td>
            <td>
                <div className="flow-title">{r.title}</div>
                {r.detail && <div className="muted small">{r.detail}</div>}
            </td>
            <td className="muted small">{r.service}</td>
            <td className="flow-links">
                {r.traceId && (
                    <>
                        <TraceChip id={r.traceId} />
                        <a href={logsUrl(`trace_id:${r.traceId}`, around)} target="_blank" rel="noreferrer" title="이 요청이 남긴 서버 로그">
                            로그
                        </a>
                    </>
                )}
                {r.layer !== 'log' && (
                    <a href={replayUrl(d.sessionId, r.ts)} target="_blank" rel="noreferrer" title="이 시점의 세션 리플레이">
                        ▶
                    </a>
                )}
            </td>
        </tr>
    );
}

function Detail({ range, flowKey }: { range: RangeKey; flowKey: string }) {
    const [onlyProblems, setOnlyProblems] = useState(false);
    const q = useQuery({ queryKey: ['userFlow', range, flowKey], queryFn: () => getUserFlow(range, flowKey), refetchInterval: 30_000 });
    if (q.isLoading) return <Loading what="사용자 흐름" />;
    if (q.isError || !q.data) return <ErrorBox error={q.error} />;
    const d = q.data;
    if (!d.found) return <div className="muted">이 구간에서 “{flowKey}” 의 세션을 찾지 못했습니다. 기간을 늘리거나 왼쪽 목록에서 고르세요.</div>;
    const rows = onlyProblems ? d.rows.filter((r) => r.level === 'bad' || r.level === 'warn' || (r.traceId && d.rows.some((x) => x.traceId === r.traceId && x.level === 'bad'))) : d.rows;
    const firstBad = d.rows.find((r) => r.level === 'bad' || r.level === 'warn');
    return (
        <div className="stack">
            <div className="flow-who">
                <div>
                    <strong>{d.usrName ?? '익명 방문자'}</strong> <span className="muted">{d.usrId ?? '(가입 전 · usr.id 없음)'}</span>
                    <div className="muted small">
                        {[d.tier && `등급 ${d.tier}`, d.version && `앱 ${d.version}`, d.platform, `session ${d.sessionId.slice(0, 8)}…`].filter(Boolean).join(' · ')}
                    </div>
                </div>
                <div className="flow-who-links">
                    <a className="pill" href={replayUrl(d.sessionId, firstBad?.ts ?? d.window.from)} target="_blank" rel="noreferrer">
                        ▶ 세션 리플레이{firstBad ? ' (첫 문제 시점)' : ''}
                    </a>
                    <a className="pill" href={rumUrl(`@session.id:${d.sessionId}`, d.window)} target="_blank" rel="noreferrer">
                        RUM 세션 이벤트 ↗
                    </a>
                    {d.usrId && (
                        <>
                            <a className="pill" href={tracesUrl(`@usr.id:${d.usrId}`, d.window)} target="_blank" rel="noreferrer">
                                이 사용자 APM 트레이스 ↗
                            </a>
                            <a className="pill" href={logsUrl(`@usr.id:${d.usrId}`, d.window)} target="_blank" rel="noreferrer">
                                이 사용자 서버 로그 ↗
                            </a>
                        </>
                    )}
                </div>
            </div>
            <StepBar steps={d.steps} />
            <div className="flow-counts">
                <span>
                    RUM 이벤트 <b>{d.counts.rum}</b>
                </span>
                <span>
                    서버 로그 <b>{d.counts.logs}</b>
                </span>
                <span>
                    연결된 트레이스 <b>{d.counts.traces}</b>
                </span>
                <span className={d.counts.errors ? 'flow-bad' : ''}>
                    문제 이벤트 <b>{d.counts.errors}</b>
                </span>
                <label className="flow-filter">
                    <input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} /> 문제와 그 요청만 보기
                </label>
            </div>
            <table className="flow-table">
                <thead>
                    <tr>
                        <th>시각</th>
                        <th>계층</th>
                        <th>단계</th>
                        <th>내용</th>
                        <th>서비스</th>
                        <th>연결</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map((r, i) => (
                        <Row key={`${r.ts}-${r.layer}-${i}`} r={r} d={d} />
                    ))}
                </tbody>
            </table>
            <p className="muted small">
                같은 색 trace 칩은 같은 요청입니다. 브라우저의 API 호출(RUM resource)과 그 요청이 서버에서 남긴 span·로그가 trace_id 하나로 이어집니다. 서버 로그는 usr.id 또는 이 세션의 trace_id로 찾았습니다.
            </p>
        </div>
    );
}

export function Flow({ range }: { range: RangeKey }) {
    const [picked, setPicked] = useState('');
    const [input, setInput] = useState('');
    const list = useQuery({ queryKey: ['flowSessions', range], queryFn: () => getFlowSessions(range), refetchInterval: 30_000 });
    const d = list.data;
    const flowKey = picked || d?.stuck[0]?.sessionId || d?.completed[0]?.sessionId || '';
    const submit = (e: FormEvent) => {
        e.preventDefault();
        if (input.trim()) setPicked(input.trim());
    };
    return (
        <div className="stack">
            <Card title="가입 · SNS 연동 · 정산 흐름을 한 사용자 기준으로 잇기">
                <div className="flow-map">
                    {MAPPING.map((m) => (
                        <div key={m.step} className="flow-map-item">
                            <div>
                                <span className="flow-analog-big">{ANALOG[m.step]}</span>
                                {ANALOG[m.step] !== STEP_LABEL[m.step] && (
                                    <>
                                        {' '}
                                        ≈ <strong>{STEP_LABEL[m.step]}</strong>
                                    </>
                                )}{' '}
                                <span className="muted small">step:{m.step}</span>
                            </div>
                            <div className="muted small">{m.services}</div>
                            <div className="small">{m.why}</div>
                        </div>
                    ))}
                </div>
                <div className="flow-keys">
                    <span className="muted small">연결 키</span>
                    {KEYS.map((k) => (
                        <span key={k.key} className="flow-key">
                            <code>{k.key}</code> {k.what}
                        </span>
                    ))}
                </div>
            </Card>
            <div className="flow-grid">
                <Card title={`막힌 사용자 · ${d?.range.label ?? ''}`}>
                    <form className="flow-search" onSubmit={submit}>
                        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="usr.id 또는 session.id (예: u_000123)" />
                        <button type="submit">조회</button>
                    </form>
                    {list.isLoading ? (
                        <Loading what="세션 목록" />
                    ) : list.isError || !d ? (
                        <ErrorBox error={list.error} />
                    ) : (
                        <>
                            {d.stuck.length === 0 && <div className="muted small">이 구간에 막힌 세션이 없습니다. 시나리오 컨트롤에서 장애를 주입하거나 기간을 늘려 보세요.</div>}
                            <ul className="flow-sessions">
                                {d.stuck.map((s) => (
                                    <SessionItem key={s.sessionId} s={s} active={s.sessionId === flowKey} onPick={() => setPicked(s.sessionId)} />
                                ))}
                            </ul>
                            {d.completed.length > 0 && (
                                <>
                                    <h4>비교용 · 정상 완주</h4>
                                    <ul className="flow-sessions">
                                        {d.completed.map((s) => (
                                            <SessionItem key={s.sessionId} s={s} active={s.sessionId === flowKey} onPick={() => setPicked(s.sessionId)} />
                                        ))}
                                    </ul>
                                </>
                            )}
                        </>
                    )}
                </Card>
                <Card title="한 사용자의 행동 · 에러 · 서버 로그 타임라인">{flowKey ? <Detail range={range} flowKey={flowKey} /> : <div className="muted">왼쪽에서 세션을 고르세요.</div>}</Card>
            </div>
        </div>
    );
}
