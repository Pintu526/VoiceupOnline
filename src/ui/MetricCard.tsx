import type { ReactNode } from "react";

interface MetricCardProps {
  icon: ReactNode;
  label: string;
  value: number;
  displayValue?: string;
  detail: string;
}

export function MetricCard({ icon, label, value, displayValue, detail }: MetricCardProps) {
  return (
    <div className="metric-card">
      <div className="metric-card-header">
        <div className="metric-icon" aria-hidden="true">{icon}</div>
        <span>{label}</span>
      </div>
      <strong>{displayValue ?? value.toLocaleString()}</strong>
      <small>{detail}</small>
    </div>
  );
}
