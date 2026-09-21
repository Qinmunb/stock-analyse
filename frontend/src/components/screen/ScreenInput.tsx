"use client";

import { useState } from "react";
import { Search, Sparkles } from "lucide-react";

const EXAMPLES = ["低估值银行股", "高股息红利股", "锂电池 PE<30", "半导体涨幅>5%"];

interface Props { onSubmit: (query: string) => void; loading: boolean; }

export default function ScreenInput({ onSubmit, loading }: Props) {
  const [query, setQuery] = useState("");
  const handleSubmit = () => { if (query.trim() && !loading) onSubmit(query.trim()); };
  return <section>
    <div className="screen-hero"><div><h1 className="section-title">自然语言选股</h1><p className="section-subtitle">先说你的观察假设，AI 负责拆成条件，行情数据负责验证。</p></div><Sparkles className="h-6 w-6 text-amber" /></div>
    <div className="screen-form"><input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Enter" && handleSubmit()} placeholder="例如：找锂电池板块市盈率低于 30 的股票" className="screen-input" disabled={loading} /><button onClick={handleSubmit} disabled={loading || !query.trim()} className="primary-btn">{loading ? <><Search className="h-4 w-4 animate-spin" />解析中</> : <><Search className="h-4 w-4" />开始筛选</>}</button></div>
    <div className="screen-hints">{EXAMPLES.map((example) => <button key={example} onClick={() => setQuery(example)} className="screen-hint">{example}</button>)}</div>
  </section>;
}
