import type { IndexQuote } from "@/lib/stockSdk";

export default function IndexCard({ index }: { index: IndexQuote }) {
  const isUp = index.changePercent > 0;
  const isFlat = index.changePercent === 0;
  const color = isFlat ? "flat" : isUp ? "up" : "down";

  return (
    <div className="index-card">
      <div className="index-name">{index.name}</div>
      <div className={`index-price ${color}`}>{index.price.toFixed(2)}</div>
      <div className={`index-change ${color}`}>
        {isUp ? "+" : ""}{index.change.toFixed(2)}&nbsp; {isUp ? "+" : ""}{index.changePercent.toFixed(2)}%
      </div>
    </div>
  );
}

export function IndexCardSkeleton() {
  return <div className="index-card skeleton"><div className="h-3 w-16" /><div className="mt-3 h-5 w-24" /><div className="mt-2 h-3 w-20" /></div>;
}
