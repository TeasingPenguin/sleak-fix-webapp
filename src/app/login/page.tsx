import { redirect } from "next/navigation";

/** The admin's sign-in moved to /admin; old bookmarks still get there. */
export default function Page() {
  redirect("/admin");
}
