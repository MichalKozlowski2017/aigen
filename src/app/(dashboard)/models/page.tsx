import { redirect } from "next/navigation";

/** Modele mieszkają teraz w Ustawieniach; stary adres dalej działa. */
export default function StudioModelsPage() {
  redirect("/settings#modele");
}
