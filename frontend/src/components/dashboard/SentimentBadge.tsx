export default function SentimentBadge({
  sentiment,
  reason,
}: {
  sentiment: string;
  reason?: string;
}) {
  const config: Record<string, string> = {
    "偏多": "bg-gain/15 text-gain border-gain/30",
    "偏空": "bg-loss/15 text-loss border-loss/30",
    "中性": "bg-brand/15 text-brand border-brand/30",
  };

  const colors = config[sentiment] || "bg-text-secondary/10 text-text-secondary border-text-secondary/20";
  const emoji = { "偏多": "🟢", "偏空": "🔴", "中性": "🟡" }[sentiment] || "";

  return (
    <div className="flex items-center gap-2">
      <span className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-sm font-medium ${colors}`}>
        {emoji} {sentiment}
      </span>
      {reason && (
        <span className="hidden text-xs text-text-secondary md:inline">{reason}</span>
      )}
    </div>
  );
}
