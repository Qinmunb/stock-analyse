"use client";

import { useIndexData } from "@/hooks/useIndexData";
import IndexCard, { IndexCardSkeleton } from "./IndexCard";

export default function IndexTicker() {
  const { indices, loading } = useIndexData();

  if (loading) {
    return (
      <div className="flex gap-3 overflow-hidden pb-2">
        {Array.from({ length: 5 }).map((_, i) => (
          <IndexCardSkeleton key={i} />
        ))}
      </div>
    );
  }

  return (
    <div className="flex gap-3 overflow-x-auto scrollbar-hide pb-2 snap-x">
      {indices.map((idx) => (
        <IndexCard key={idx.code} index={idx} />
      ))}
    </div>
  );
}
