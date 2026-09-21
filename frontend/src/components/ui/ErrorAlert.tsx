export default function ErrorAlert({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="rounded-lg border border-loss/20 bg-loss/5 p-4">
      <p className="text-sm text-loss">{message}</p>
      {onRetry && (
        <button onClick={onRetry} className="mt-2 text-xs text-brand hover:underline">
          重试
        </button>
      )}
    </div>
  );
}
