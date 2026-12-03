import { LogoMark } from "../ui/logo";

/** Shown for the instant between the page arriving and the app being ready. */
export function Splash({ label = "Loading the map" }: { label?: string }) {
  return (
    <div className="grid h-dvh w-full place-items-center bg-map" role="status" aria-label={label}>
      <div className="flex flex-col items-center gap-4">
        <LogoMark className="size-12 animate-pulse" />
        <div className="skeleton h-1 w-24 rounded-full" />
      </div>
    </div>
  );
}
