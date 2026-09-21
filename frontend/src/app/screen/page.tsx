"use client";

import { useScreenData } from "@/hooks/useScreenData";
import ScreenInput from "@/components/screen/ScreenInput";
import ScreenResults from "@/components/screen/ScreenResults";

export default function ScreenPage() {
  const { result, loading, error, submitQuery } = useScreenData();
  return <div className="page-wrap"><ScreenInput onSubmit={submitQuery} loading={loading} /><div className="mt-3 text-xs text-ink-soft">{loading ? "AI 解析条件并在市值头部池中筛选行情…" : "支持板块、行业、估值、价格和涨跌幅条件；板块按股票名称匹配，估值/价格条件全市场扫描"}</div><ScreenResults result={result} loading={loading} error={error} /></div>;
}
