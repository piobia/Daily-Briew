"use client";
import { REVIEW_EVENT } from "@/lib/client/speech";
import { btnSecondary } from "./Ui";

/** „Przejrzyj maile”: pierwszy mail na karcie asystenta (Zostaw / Do kalendarza / Usuń), bez czekania na model. */
export function ReviewButton() {
  return (
    <button type="button" onClick={() => {
        // Karta maila pojawia się w asystencie na górze ekranu.
        window.scrollTo({ top: 0, behavior: "smooth" });
        window.dispatchEvent(new Event(REVIEW_EVENT));
      }} className={`${btnSecondary} w-full py-3 font-medium`}>
      Przejrzyj maile po kolei
    </button>
  );
}
