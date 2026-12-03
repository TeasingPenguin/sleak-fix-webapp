"use client";

import { LocateFixed, Maximize2, Minus, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/cn";
import { Tooltip } from "../ui/tooltip";
import type { JobMapHandle } from "./job-map";

function ControlButton({ label, onClick, children, busy }: { label: string; onClick: () => void; children: React.ReactNode; busy?: boolean }) {
  return (
    <Tooltip label={label} side="left">
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        className={cn("grid size-10 place-items-center text-zinc-700 transition-colors hover:bg-zinc-900/5 hover:text-zinc-950 active:bg-zinc-900/10", busy && "animate-pulse text-brand-600")}
      >
        {children}
      </button>
    </Tooltip>
  );
}

/** Zoom in and out, show everything, and (for tradesmen) jump to where you are. */
export function MapControls({ map, className, style, showLocate = false }: { map: React.RefObject<JobMapHandle | null>; className?: string; style?: React.CSSProperties; showLocate?: boolean }) {
  const [locating, setLocating] = useState(false);

  const locate = () => {
    if (!navigator.geolocation) {
      toast.error("This device can't share its location.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false);
        map.current?.flyTo(position.coords.longitude, position.coords.latitude, 11);
      },
      () => {
        setLocating(false);
        toast.error("Couldn't get your location. Check that location access is allowed.");
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 120_000 },
    );
  };

  return (
    <div className={cn("flex flex-col gap-2", className)} style={style}>
      <div className="glass flex flex-col divide-y divide-zinc-900/5 overflow-hidden rounded-2xl">
        <ControlButton label="Zoom in" onClick={() => map.current?.zoomBy(1)}>
          <Plus className="size-[18px]" />
        </ControlButton>
        <ControlButton label="Zoom out" onClick={() => map.current?.zoomBy(-1)}>
          <Minus className="size-[18px]" />
        </ControlButton>
      </div>
      <div className="glass flex flex-col divide-y divide-zinc-900/5 overflow-hidden rounded-2xl">
        <ControlButton label="Show all jobs" onClick={() => map.current?.fitAll()}>
          <Maximize2 className="size-4" />
        </ControlButton>
        {showLocate && (
          <ControlButton label="Jobs near me" onClick={locate} busy={locating}>
            <LocateFixed className="size-[18px]" />
          </ControlButton>
        )}
      </div>
    </div>
  );
}
