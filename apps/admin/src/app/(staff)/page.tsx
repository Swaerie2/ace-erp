import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { homePathFor } from "@/lib/home";

export default async function Home() {
  const staff = await requireStaff();
  redirect(homePathFor(staff.role));
}
