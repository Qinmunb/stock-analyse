import type { StockMover } from "@/types";
import { fmtPct, fmtPrice, tone } from "@/lib/market";
import WatchAddButton from "@/components/watch/WatchAddButton";

/** 按 |涨跌幅| 归一化的比例条，宽度直接来自真实数据，不引入虚构走势。 */
function MoveBar({ pct, max }: { pct: number | null; max: number }) {
  if (pct === null) return <span className="move-track" aria-hidden="true" />;
  const width = max > 0 ? Math.min(100, (Math.abs(pct) / max) * 100) : 0;
  return (
    <span className="move-track" aria-hidden="true">
      <span className={`move-fill ${tone(pct)}`} style={{ width: `${width}%` }} />
    </span>
  );
}

export default function StockRow({ stock, max }: { stock: StockMover; max: number }) {
  return (
    <tr>
      <td>
        <div className="stock-cell">
          <b>{stock.name}</b>
          <small>{stock.code}</small>
        </div>
        <WatchAddButton code={stock.code} name={stock.name} />
      </td>
      <td className="num ta-r" data-label="现价">
        {fmtPrice(stock.price)}
      </td>
      <td className={`num ta-r ${tone(stock.changePct)}`} data-label="涨跌幅">
        {fmtPct(stock.changePct)}
      </td>
      <td data-label="幅度">
        <MoveBar pct={stock.changePct} max={max} />
      </td>
    </tr>
  );
}

export function StockRowSkeleton() {
  return (
    <tr>
      <td>
        <div className="skeleton h-3 w-24" />
      </td>
      <td>
        <div className="skeleton h-3 w-12" />
      </td>
      <td>
        <div className="skeleton h-3 w-12" />
      </td>
      <td>
        <div className="skeleton h-3 w-16" />
      </td>
    </tr>
  );
}
