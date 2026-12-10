import { redirect } from "next/navigation";

/** Dawny adres: godziny briefów są teraz w Ustawienia → Brief. */
export default function OldSchedulePage() {
  redirect("/ustawienia/brief");
}
