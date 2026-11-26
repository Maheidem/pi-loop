import type { PanelSnapshot } from "@maheidem/pi-panel-kit";

export interface LoopPanelView {
  active: boolean;
  interval: string;
  nextIn: string;
  tickCount: number;
  delivery: string;
  prompt: string;
}

export function formatCountdown(milliseconds: number): string {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  if (minutes < 60) return remainder ? `${minutes}m ${remainder}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const minuteRemainder = minutes % 60;
  return minuteRemainder ? `${hours}h ${minuteRemainder}m` : `${hours}h`;
}

function promptPreview(prompt: string): string {
  const oneLine = prompt.replace(/\s*\n\s*/g, " ↵ ").replace(/\s+/g, " ").trim();
  if (!oneLine) return "(none)";
  return oneLine.length > 240 ? `${oneLine.slice(0, 239)}…` : oneLine;
}

export function buildLoopPanelSnapshot(view: LoopPanelView): PanelSnapshot {
  const statusRows: PanelSnapshot["sections"][number]["rows"] = [
    {
      key: "state",
      label: "State",
      value: view.active ? "active" : "inactive",
      valueStyle: view.active ? "success" : "muted",
      kind: "info",
    },
  ];

  if (view.active) {
    statusRows.push(
      { key: "interval", label: "Interval", value: view.interval, valueStyle: "text", kind: "info" },
      { key: "next", label: "Next tick", value: view.nextIn, valueStyle: "accent", kind: "info" },
      { key: "ticks", label: "Ticks sent", value: String(view.tickCount), valueStyle: "text", kind: "info" },
      { key: "delivery", label: "Delivery", value: view.delivery, valueStyle: "muted", kind: "info" },
    );
  }

  return {
    title: "Recurring Loop",
    summaryLines: [
      view.active
        ? `A prompt is scheduled every ${view.interval}; next tick in ${view.nextIn}.`
        : "No recurring prompt is armed for this session.",
    ],
    sections: [
      { title: "Status", rows: statusRows },
      ...(view.active
        ? [{
            title: "Prompt",
            rows: [{ key: "prompt", label: "Recurring prompt", value: promptPreview(view.prompt), valueStyle: "muted" as const, kind: "info" as const }],
          }]
        : []),
      {
        title: "Actions",
        rows: view.active
          ? [
              { key: "edit", label: "Edit schedule", value: "open…", kind: "action" },
              { key: "stop", label: "Stop loop", value: "confirm…", valueStyle: "warning", kind: "action" },
            ]
          : [
              { key: "start", label: "Start a loop", value: "open…", kind: "action" },
            ],
      },
    ],
    detailLines: ["Ticks are session-scoped and stop with the session (in-session steer delivery)."],
    idleMessage: "Use nested /loop arguments for scripts",
    shortcuts: view.active
      ? [
          { key: "e", label: "edit", action: "edit" },
          { key: "x", label: "stop", action: "stop" },
        ]
      : [
          { key: "s", label: "start", action: "start" },
        ],
  };
}
