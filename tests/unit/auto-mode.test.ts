import { describe, expect, it } from "vitest";
import { cardIntent, reviewIntent } from "@/lib/client/speech";

describe("tryb auto: decyzja z wypowiedzi", () => {
  it("rozpoznaje kosz, zostaw, przeczytaj i koniec", () => {
    expect(reviewIntent("usuń to")).toBe("trash");
    expect(reviewIntent("Do kosza.")).toBe("trash");
    expect(reviewIntent("wyrzuć")).toBe("trash");
    expect(reviewIntent("zostaw")).toBe("keep");
    expect(reviewIntent("dalej")).toBe("keep");
    expect(reviewIntent("nie, następny")).toBe("keep");
    expect(reviewIntent("przeczytaj całość")).toBe("read");
    expect(reviewIntent("koniec")).toBe("stop");
    expect(reviewIntent("dobra, wystarczy")).toBe("stop");
  });

  it("niejasne albo puste: brak decyzji (nic się nie dzieje)", () => {
    expect(reviewIntent("")).toBeNull();
    expect(reviewIntent("hmm, a co to jest")).toBeNull();
    // „usunąć” w pytaniu bez rozkazu nie jest decyzją
    expect(reviewIntent("zastanawiam się")).toBeNull();
  });

  it("stop wygrywa z resztą", () => {
    expect(reviewIntent("usuń i koniec")).toBe("stop");
  });
});

describe("karta maila: krótka odpowiedź bez Claude", () => {
  it("do kalendarza, usuń, dalej", () => {
    expect(cardIntent("Do kalendarza")).toBe("calendar");
    expect(cardIntent("wstaw to")).toBe("calendar");
    expect(cardIntent("usuń")).toBe("trash");
    expect(cardIntent("Do kosza.")).toBe("trash");
    expect(cardIntent("dalej")).toBe("next");
    expect(cardIntent("następny proszę")).toBe("next");
  });
  it("dłuższe zdania i inne prośby idą do asystenta", () => {
    expect(cardIntent("usuń spotkanie z Anną jutro o dziesiątej")).toBeNull();
    expect(cardIntent("odpowiedz że będę")).toBeNull();
    expect(cardIntent("przeczytaj całość")).toBeNull();
    expect(cardIntent("")).toBeNull();
  });
});
