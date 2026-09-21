import type { StockMover } from "@/lib/stockSdk";

export default function StockRow({ stock }: { stock: StockMover }) {
  const isUp = stock.changePct > 0;
  const color = isUp ? "text-gain" : "text-loss";

  return (
    <div className="flex items-center justify-between py-1.5 text-xs">
      <div className="min-w-0 flex-1">
        <span className="num text-text-secondary mr-2">{stock.code}</span>
        <span className="truncate">{stock.name}</span>
      </div>
      <div className="flex items-center gap-3">
        <span className="num text-text-primary">{stock.price.toFixed(2)}</span>
        <span className={`num w-14 text-right font-medium ${color}`}>
          {isUp ? "+" : ""}{stock.changePct.toFixed(2)}%
        </span>
      </div>
    </div>
  );
}

export function StockRowSkeleton() {
  return (
    <div className="flex items-center justify-between py-1.5">
      <div className="skeleton h-3 w-16 rounded" />
      <div className="skeleton h-3 w-14 rounded" />
    </div>
  );
}
