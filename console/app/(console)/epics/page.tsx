import { redirect } from "next/navigation";

/** The Epics list became Flow grouped by epic; an epic's own page stays at /epics/[id]. */
export default function Page() {
  redirect("/flow");
}
