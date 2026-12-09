import { useEffect, useRef } from "react";

export function OrderTabBar({ tabs, active, listHref, onClose }) {
  const current = useRef(null);
  useEffect(() => { current.current?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [active]);

  return (
    <nav className="order-tab-bar" aria-label="已打开的作业">
      <a href={listHref} ref={!active ? current : undefined} aria-current={!active ? "page" : undefined}>作业列表</a>
      {tabs.map(tab => {
        const selected = tab.key === active;
        return (
          <div className="order-tab-item" key={tab.key} data-selected={selected}>
            <a href={tab.href} ref={selected ? current : undefined} aria-current={selected ? "page" : undefined}>
              {tab.label}
            </a>
            <button type="button" aria-label={`关闭 ${tab.label}`} title="关闭此标签" onClick={() => onClose(tab)}>×</button>
          </div>
        );
      })}
    </nav>
  );
}
