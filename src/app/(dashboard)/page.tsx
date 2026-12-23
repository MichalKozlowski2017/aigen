import { redirect } from "next/navigation";

/** Start panelu to od razu tworzenie obrazu. */
export default function StudioHomePage() {
  redirect("/generate");
}
