import {
  Bath,
  BrickWall,
  ClipboardList,
  Droplets,
  Fence,
  Flame,
  Grid3x3,
  Hammer,
  House,
  PaintRoller,
  SprayCan,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { categoryOf, type CategoryId } from "@/lib/categories";
import { cn } from "@/lib/cn";

const ICONS: Record<CategoryId, LucideIcon> = {
  plumbing: Droplets,
  electrical: Zap,
  heating: Flame,
  roofing: House,
  painting: PaintRoller,
  plastering: BrickWall,
  joinery: Hammer,
  tiling: Bath,
  flooring: Grid3x3,
  garden: Fence,
  cleaning: SprayCan,
  handyman: Wrench,
  other: ClipboardList,
};

export function CategoryIcon({ category, className }: { category: CategoryId; className?: string }) {
  const Icon = ICONS[category] ?? ClipboardList;
  return <Icon className={cn("size-4", className)} aria-hidden="true" />;
}

/** The category's icon on its tinted square. Also the stand-in for a job with no photo. */
export function CategoryTile({ category, className, iconClassName }: { category: CategoryId; className?: string; iconClassName?: string }) {
  const c = categoryOf(category);
  return (
    <span className={cn("grid place-items-center", className)} style={{ backgroundColor: c.tint, color: c.color }}>
      <CategoryIcon category={category} className={cn("size-1/2", iconClassName)} />
    </span>
  );
}
