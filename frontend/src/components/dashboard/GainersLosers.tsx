"use client";

import { useGainersLosers } from "@/hooks/useGainersLosers";
import StockRow, { StockRowSkeleton } from "./StockRow";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";

export default function GainersLosers() {
  const { gainers, losers, loading } = useGainersLosers();
  return (
    <section className="panel">
      <div className="panel-header"><div><h2>盘中参考榜</h2><p>实时涨跌幅，仅作为观察入口</p></div></div>
      <div className="grid grid-cols-1 md:grid-cols-2">
        <div className="border-b border-line md:border-b-0 md:border-r">
          <div className="flex items-center gap-2 px-5 py-3 text-sm font-bold up"><ArrowUpRight className="h-4 w-4" />涨幅榜 Top 10</div>
          <div className="px-5">{loading ? Array.from({ length: 5 }).map((_, i) => <StockRowSkeleton key={i} />) : gainers.map((s) => <StockRow key={s.code} stock={s} />)}</div>
        </div>
        <div>
          <div className="flex items-center gap-2 px-5 py-3 text-sm font-bold down"><ArrowDownRight className="h-4 w-4" />跌幅榜 Top 10</div>
          <div className="px-5">{loading ? Array.from({ length: 5 }).map((_, i) => <StockRowSkeleton key={i} />) : losers.map((s) => <StockRow key={s.code} stock={s} />)}</div>
        </div>
      </div>
    </section>
  );
}
