import type { KeyboardEvent } from 'react';

import { ARCH_NODES, HOST_LABEL, type ArchNodeId } from '../shared/arch';
import { LEVEL_LABEL, type ArchData, type Level } from '../shared/types';
import { faultFocus, focusOf, LEVEL_COLOR, perMin, type ArchModel, type EdgeView, type NodeView } from './archModel';
import { count, pct, secs } from './format';
import { breakdown, SEVERITY_COLOR, urgentOf, type GroupKey, type GroupSecurity } from './securityModel';

const W = 1280;
const H = 640;

type Box = { x: number; y: number; w: number; h: number };

const BOX: Record<ArchNodeId, Box> = {
    traffic: { x: 36, y: 60, w: 170, h: 78 },
    browser: { x: 36, y: 190, w: 170, h: 160 },
    web: { x: 256, y: 220, w: 150, h: 100 },
    gateway: { x: 456, y: 190, w: 170, h: 160 },
    auth: { x: 676, y: 56, w: 176, h: 80 },
    kyc: { x: 676, y: 168, w: 176, h: 80 },
    wallet: { x: 676, y: 280, w: 176, h: 80 },
    order: { x: 676, y: 392, w: 176, h: 80 },
    kycVendor: { x: 902, y: 168, w: 170, h: 80 },
    bank: { x: 902, y: 280, w: 170, h: 80 },
    matching: { x: 902, y: 392, w: 170, h: 80 },
    postgres: { x: 1112, y: 150, w: 140, h: 330 },
    admin: { x: 256, y: 530, w: 150, h: 72 },
    agent: { x: 456, y: 530, w: 170, h: 72 },
    pulse: { x: 676, y: 530, w: 176, h: 72 },
};

const poly = (pts: [number, number][]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ');

/** Smooth S-curve between two horizontal anchors. */
function curve(x1: number, y1: number, x2: number, y2: number) {
    const mx = (x1 + x2) / 2;
    return `M${x1} ${y1} C${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
}

/** Gateway fans out from points spread along its right side so the four curves don't overlap at the start. */
function fan(to: ArchNodeId) {
    const ty = BOX[to].y + BOX[to].h / 2;
    return curve(626, 270 + (ty - 270) * 0.45, 676, ty);
}

/** Path and rpm label position per edge. DB edges run in the gaps between the mock boxes. */
const GEOM: Record<string, { d: string; label: [number, number]; anchor?: 'start' | 'middle' }> = {
    'traffic-browser': { d: poly([[121, 138], [121, 190]]), label: [130, 168], anchor: 'start' },
    'browser-web': { d: poly([[206, 270], [256, 270]]), label: [231, 262] },
    'web-gateway': { d: poly([[406, 270], [456, 270]]), label: [431, 262] },
    'web-admin': { d: poly([[331, 320], [331, 530]]), label: [340, 430], anchor: 'start' },
    'gateway-auth': { d: fan('auth'), label: [651, 146] },
    'gateway-kyc': { d: fan('kyc'), label: [651, 224] },
    'gateway-wallet': { d: fan('wallet'), label: [651, 300] },
    'gateway-order': { d: fan('order'), label: [651, 380] },
    'kyc-kycVendor': { d: poly([[852, 208], [902, 208]]), label: [877, 200] },
    'wallet-bank': { d: poly([[852, 320], [902, 320]]), label: [877, 312] },
    'order-matching': { d: poly([[852, 432], [902, 432]]), label: [877, 424] },
    'auth-postgres': { d: poly([[852, 96], [1090, 96], [1090, 170], [1112, 170]]), label: [990, 90] },
    'kyc-postgres': { d: poly([[852, 232], [870, 232], [870, 264], [1112, 264]]), label: [990, 258] },
    'wallet-postgres': { d: poly([[852, 344], [870, 344], [870, 376], [1112, 376]]), label: [990, 370] },
    'order-postgres': { d: poly([[852, 456], [870, 456], [870, 500], [1090, 500], [1090, 462], [1112, 462]]), label: [990, 494] },
    'admin-postgres': { d: poly([[331, 602], [331, 616], [1182, 616], [1182, 480]]), label: [760, 611] },
};

const SHORT_LEVEL: Record<Level, string> = { ok: '정상', warn: '주의', bad: '장애', idle: '없음' };

function strokeWidth(rpm: number, maxRpm: number) {
    if (rpm <= 0) return 1.5;
    return 1.5 + (6 * Math.log10(1 + rpm)) / Math.log10(1 + Math.max(maxRpm, 1));
}

/** More requests per minute: more dots, moving faster. */
function particles(rpm: number): { n: number; dur: number } {
    if (rpm <= 0) return { n: 0, dur: 0 };
    const l = Math.log10(rpm + 1);
    return { n: Math.min(4, 1 + Math.floor(l)), dur: Math.min(6, Math.max(1.2, 6 - l * 1.6)) };
}

function nodeLines(n: NodeView, d: ArchData): string[] {
    const s = n.stat;
    const cpu = n.container ? `CPU ${Math.round(n.container.cpuPct)}%` : null;
    const res = n.container ? `CPU ${Math.round(n.container.cpuPct)}% · ${Math.round(n.container.memMb)}MB` : null;
    const rate = n.rpm !== null && s && s.requests > 0 ? perMin(n.rpm) : null;
    const p95 = s && s.requests > 0 ? `p95 ${secs(s.p95)}` : null;
    const err = s && s.requests > 0 ? `에러 ${pct((s.errors / s.requests) * 100)}` : null;
    const join = (...xs: (string | null)[]) => xs.filter(Boolean).join(' · ') || null;
    let lines: (string | null)[];
    switch (n.def.id) {
        case 'traffic':
            lines = [`세션 ${count(d.rum.sessions)}`, res];
            break;
        case 'browser':
            lines = [`세션 ${count(d.rum.sessions)}`, rate && `API ${rate}`, p95, err, `RUM 에러 ${count(d.rum.errors)}`];
            break;
        case 'agent':
            lines = [d.host.agentRunning > 0 ? '실행 중' : '신호 없음', `받은 스팬 ${count(d.host.spans)}`];
            break;
        case 'pulse':
            lines = [res, 'Datadog API 조회만'];
            break;
        case 'postgres':
            lines = [rate && `쿼리 ${rate}`, p95, err, res, '(스위치 폴링 제외)'];
            break;
        case 'gateway':
        case 'web':
            lines = [rate, join(p95, err), res];
            break;
        default:
            lines = [join(rate, p95), join(err, cpu)];
    }
    if (n.rpm !== null && (s?.requests ?? 0) === 0 && !['traffic', 'agent', 'pulse'].includes(n.def.id)) lines = ['요청 없음', res];
    return lines.filter((l): l is string => Boolean(l));
}

function SecurityBadge({ x, y, g }: { x: number; y: number; g: GroupSecurity }) {
    const urgent = urgentOf(g.counts);
    const n = urgent || g.counts.total;
    const w = 34 + String(n).length * 8;
    return (
        <g className="arch-sec-badge">
            <title>{`${g.label} 보안 · ${urgent ? '치명·높음' : '열린 항목'} ${n}건 (${breakdown(g.counts)})`}</title>
            <rect x={x - w + 8} y={y - 10} width={w} height={20} rx={10} style={{ fill: g.worst ? SEVERITY_COLOR[g.worst] : 'var(--idle)' }} />
            <text x={x - w / 2 + 8} y={y + 4} textAnchor="middle">
                🛡 {n}
            </text>
        </g>
    );
}

function EdgeLine({ e, maxRpm, dim, hot }: { e: EdgeView; maxRpm: number; dim: boolean; hot: boolean }) {
    const g = GEOM[e.def.id];
    if (!g) return null;
    const faulted = e.faults.length > 0;
    const color = faulted ? 'var(--bad)' : LEVEL_COLOR[e.level];
    const p = particles(e.rpm);
    const s = e.stat;
    const from = ARCH_NODES[e.def.from].label;
    const to = ARCH_NODES[e.def.to].label;
    const detail =
        e.def.id === 'traffic-browser'
            ? `세션 ${count(s?.requests ?? 0)}`
            : `${e.def.kind === 'db' || e.def.kind === 'control' ? '쿼리' : '요청'} ${count(s?.requests ?? 0)} (${perMin(e.rpm)}) · 에러 ${count(s?.errors ?? 0)} · p95 ${secs(s?.p95 ?? 0)}`;
    const cls = ['arch-edge', `ek-${e.def.kind}`, faulted && 'arch-edge-fault', dim && 'arch-dim', hot && 'arch-hot'].filter(Boolean).join(' ');
    return (
        <g className={cls}>
            <title>{`${from} → ${to} · ${e.def.label}\n${detail}${e.reasons.length ? `\n${e.reasons.join(' · ')}` : ''}`}</title>
            <path d={g.d} className="arch-edge-hit" />
            <path d={g.d} className="arch-edge-line" style={{ stroke: color, strokeWidth: strokeWidth(e.rpm, maxRpm) }} />
            {Array.from({ length: p.n }, (_, i) => (
                <circle key={i} r={3} className="arch-particle" style={{ fill: color }}>
                    <animateMotion dur={`${p.dur}s`} begin={`${(-p.dur * i) / p.n}s`} repeatCount="indefinite" path={g.d} />
                </circle>
            ))}
            {e.rpm > 0 && (
                <text x={g.label[0]} y={g.label[1]} textAnchor={g.anchor ?? 'middle'} className="arch-edge-label">
                    {e.def.id === 'traffic-browser' ? `세션 ${count(s?.requests ?? 0)}` : perMin(e.rpm)}
                </text>
            )}
        </g>
    );
}

function NodeBox({
    n,
    data,
    selected,
    dim,
    onSelect,
    sec,
}: {
    n: NodeView;
    data: ArchData;
    selected: boolean;
    dim: boolean;
    onSelect: () => void;
    sec: GroupSecurity | undefined;
}) {
    const b = BOX[n.def.id];
    const color = LEVEL_COLOR[n.level];
    const maxLines = Math.floor((b.h - 30) / 17);
    const lines = nodeLines(n, data).slice(0, maxLines);
    const onKey = (ev: KeyboardEvent<SVGGElement>) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            onSelect();
        }
    };
    return (
        <g
            className={`arch-node ${dim ? 'arch-dim' : ''} ${selected ? 'arch-node-on' : ''}`}
            role="button"
            tabIndex={0}
            aria-pressed={selected}
            aria-label={`${n.def.label} ${LEVEL_LABEL[n.level]}`}
            onClick={(ev) => {
                ev.stopPropagation();
                onSelect();
            }}
            onKeyDown={onKey}
        >
            <title>{`${n.def.label} · ${LEVEL_LABEL[n.level]}${n.reasons.length ? ` · ${n.reasons.join(' · ')}` : ''}\n${n.def.role}`}</title>
            {n.fault && <rect className="arch-fault-ring" x={b.x - 5} y={b.y - 5} width={b.w + 10} height={b.h + 10} rx={14} />}
            <rect className="arch-node-box" x={b.x} y={b.y} width={b.w} height={b.h} rx={10} style={{ stroke: color }} />
            <rect x={b.x} y={b.y + 8} width={4} height={b.h - 16} rx={2} style={{ fill: color }} />
            <text x={b.x + 14} y={b.y + 22} className="arch-node-title">
                {n.def.icon} {n.def.label}
            </text>
            <g className="arch-node-level">
                <rect x={b.x + b.w - 46} y={b.y - 9} width={36} height={18} rx={9} style={{ stroke: color }} />
                <text x={b.x + b.w - 28} y={b.y + 4} textAnchor="middle" style={{ fill: color }}>
                    {SHORT_LEVEL[n.level]}
                </text>
            </g>
            {lines.map((l, i) => (
                <text key={`${i}${l}`} x={b.x + 14} y={b.y + 42 + i * 17} className="arch-node-line">
                    {l}
                </text>
            ))}
            {n.fault && (
                <g className="arch-fault-tag">
                    <rect x={b.x + 10} y={b.y - 10} width={104} height={18} rx={9} />
                    <text x={b.x + 62} y={b.y + 3} textAnchor="middle">
                        ⚡ {n.fault.end === null ? '장애 주입 중' : '장애 구간'}
                    </text>
                </g>
            )}
            {sec && <SecurityBadge x={b.x + b.w} y={b.y + b.h} g={sec} />}
        </g>
    );
}

type Props = {
    model: ArchModel;
    data: ArchData;
    selected: ArchNodeId | null;
    onSelect: (id: ArchNodeId | null) => void;
    /** Security groups by map node; null hides the badges. */
    security: Map<GroupKey, GroupSecurity> | null;
};

export function ArchMap({ model, data, selected, onSelect, security }: Props) {
    const focus = selected ? focusOf(selected) : null;
    const hot = faultFocus(model.faults);
    const maxRpm = Math.max(1, ...model.edges.map((e) => e.rpm));
    const host = security?.get('host');
    return (
        <div className="arch-map">
            <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Bitsburg 데모 아키텍처 지도">
                <rect className="arch-zone" x={12} y={12} width={W - 24} height={H - 24} rx={14} onClick={() => onSelect(null)} />
                <text x={28} y={36} className="arch-zone-label">
                    ☁️ {HOST_LABEL}
                </text>
                {host && host.counts.total > 0 && <SecurityBadge x={W - 24} y={30} g={host} />}
                {model.edges.map((e) => (
                    <EdgeLine key={e.def.id} e={e} maxRpm={maxRpm} dim={focus !== null && !focus.edges.has(e.def.id)} hot={hot.edges.has(e.def.id)} />
                ))}
                {Object.values(model.nodes).map((n) => (
                    <NodeBox
                        key={n.def.id}
                        n={n}
                        data={data}
                        selected={selected === n.def.id}
                        dim={focus !== null && !focus.nodes.has(n.def.id)}
                        onSelect={() => onSelect(selected === n.def.id ? null : n.def.id)}
                        sec={security?.get(n.def.id)}
                    />
                ))}
            </svg>
        </div>
    );
}
