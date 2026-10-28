"use client";

import { useIndexData } from "@/hooks/useIndexData";
import { fmtPct, tone } from "@/lib/market";

/** 刊头右侧的主要指数行（AURUM .masthead-side）。 */
export default function IndexTicker() {
  const { indices, loading } = useIndexData();

  if (loading && !indices.length) {
    return (
      <div className="masthead-side">
        {Array.from({ length: 4 }).map((_, i) => (
          <div className="row" key={i}>
            <span className="n skeleton" style={{ width: 66, height: 10 }} />
            <span className="v skeleton" style={{ width: 84, height: 14 }} />
          </div>
        ))}
      </div>
    );
  }

  if (!indices.length) {
    return (
      <div className="masthead-side">
        <div className="row">
          <span className="n">主要指数</span>
          <span className="v muted">行情接入中</span>
        </div>
      </div>
    );
  }

  return (
    <div className="masthead-side">
      {indices.slice(0, 6).map((idx) => (
        <div className="row" key={idx.code}>
          <span className="n" title={idx.name}>
            {idx.name}
          </span>
          <span className="v num">
            {idx.price === null ? "—" : idx.price.toFixed(2)}
            <small className={tone(idx.changePercent)}>{fmtPct(idx.changePercent)}</small>
          </span>
        </div>
      ))}
    </div>
  );
}
