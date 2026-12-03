import React, { useMemo, useRef, useState } from 'react';

export interface VirtualListProps<T> {
  items: T[];
  rowHeight: number;
  height: number;
  overscan?: number;
  getKey: (item: T, index: number) => string | number;
  renderRow: (item: T, index: number) => React.ReactNode;
  className?: string;
}

/**
 * Zero-overhead 60fps virtualized list/table body for large lap & timing datasets.
 */
export function VirtualList<T>({
  items,
  rowHeight,
  height,
  overscan = 6,
  getKey,
  renderRow,
  className,
}: VirtualListProps<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);

  const totalHeight = items.length * rowHeight;

  const { startIndex, visibleItems } = useMemo(() => {
    const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
    const visibleCount = Math.ceil(height / rowHeight) + overscan * 2;
    const end = Math.min(items.length, start + visibleCount);
    return {
      startIndex: start,
      visibleItems: items.slice(start, end),
    };
  }, [items, scrollTop, rowHeight, height, overscan]);

  return (
    <div
      ref={containerRef}
      className={className}
      style={{ height, overflowY: 'auto', position: 'relative' }}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
    >
      <div style={{ height: totalHeight, position: 'relative', width: '100%' }}>
        {visibleItems.map((item, idx) => {
          const realIndex = startIndex + idx;
          return (
            <div
              key={getKey(item, realIndex)}
              style={{
                position: 'absolute',
                top: realIndex * rowHeight,
                left: 0,
                right: 0,
                height: rowHeight,
              }}
            >
              {renderRow(item, realIndex)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
