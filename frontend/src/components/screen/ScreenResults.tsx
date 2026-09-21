import type { ScreenResponse } from "@/types";

function fmtCap(cap: number): string {
  if (cap >= 1e12) return `${(cap / 1e12).toFixed(2)}万亿`;
  if (cap >= 1e8) return `${(cap / 1e8).toFixed(0)}亿`;
  return cap.toFixed(0);
}

interface Props { result: ScreenResponse | null; loading: boolean; error: string | null; }

export default function ScreenResults({ result, loading, error }: Props) {
  if (loading) return <section className="panel mt-6 p-6"><div className="space-y-3">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton h-9 w-full" />)}</div></section>;
  if (error) return <section className="panel mt-6 border-down/30 bg-down-soft p-6"><p className="text-sm text-down">{error}</p></section>;
  if (!result) return <section className="panel mt-8 p-8"><p className="empty-copy">还没有筛选结果。建议从一个明确的板块或估值条件开始。</p></section>;

  const { parsed, stocks, total_count } = result;
  const filters = (parsed.filters as Array<{ field: string; operator: string; value: number }>) || [];
  return <section className="panel mt-8">
    <div className="panel-header"><div><h2>验证结果</h2><p>共找到 {total_count} 只股票{result.note ? ` · ${result.note}` : ""}</p></div><span className="text-xs text-ink-soft">{result.source || "全市场"}</span></div>
    <div className="flex flex-wrap gap-2 border-b border-line px-5 py-4 text-xs"><span className="font-bold text-ink-soft">AI 拆解：</span>{typeof parsed.sector === "string" && <span className="bg-blue-soft px-2 py-1 text-blue">板块：{parsed.sector}</span>}{typeof parsed.industry === "string" && <span className="bg-blue-soft px-2 py-1 text-blue">行业：{parsed.industry}</span>}{filters.map((f, i) => <span key={i} className="bg-surface-muted px-2 py-1 text-ink-soft">{f.field} {f.operator} {f.value}</span>)}</div>
    {stocks.length > 0 ? <div className="table-scroll"><table className="result-table"><thead><tr><th>股票</th><th>最新价</th><th>涨跌幅</th><th>PE</th><th>PB</th><th>总市值</th></tr></thead><tbody>{stocks.map((s) => <tr key={s.code}><td><strong>{s.name}</strong><span className="stock-code">{s.code}</span></td><td>{s.price.toFixed(2)}</td><td className={s.change_pct >= 0 ? "up" : "down"}>{s.change_pct > 0 ? "+" : ""}{s.change_pct.toFixed(2)}%</td><td>{s.pe_ratio > 0 ? s.pe_ratio.toFixed(1) : "-"}</td><td>{s.pb_ratio > 0 ? s.pb_ratio.toFixed(1) : "-"}</td><td>{fmtCap(s.market_cap)}</td></tr>)}</tbody></table></div> : <p className="p-8 text-center empty-copy">没有股票满足条件，请放宽筛选条件或检查板块名称。</p>}
  </section>;
}
