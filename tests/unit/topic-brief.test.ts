import { describe, expect, it } from "vitest";
import { runCommand, SYSTEM_PROMPT, type CommandModelCall } from "@/lib/commands/run";
import { searchSources, wikiImage } from "@/lib/commands/topic";
import { fakeGoogle, testKms } from "../fakes";
import { useTestEnv } from "../helpers";

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

function wiki(seen: string[]) {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    seen.push(url);
    if (url.startsWith("https://pl.wikipedia.org/")) return json({}, 404);
    if (url.startsWith("https://en.wikipedia.org/"))
      return json({ title: "Artemis II", thumbnail: { source: "https://upload.wikimedia.org/a/b.jpg" }, content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/Artemis_II" } } });
    return json({ items: [] });
  }) as typeof fetch;
}

const searchBlock = {
  type: "web_search_tool_result",
  tool_use_id: "s1",
  content: [
    { type: "web_search_result", url: "https://www.nasa.gov/artemis", title: "NASA Artemis" },
    { type: "web_search_result", url: "https://www.nasa.gov/inne", title: "NASA druga" },
    { type: "web_search_result", url: "http://niezabezpieczona.pl/x", title: "http" },
    { type: "web_search_result", url: "https://pap.pl/artemis", title: "PAP" },
  ],
};

describe("brief o temacie z sieci", () => {
  it("zdjęcie tylko z Wikipedii (pl, potem en), obce hosty odrzucone", async () => {
    const seen: string[] = [];
    const img = await wikiImage(wiki(seen), "Artemis II");
    expect(img).toEqual({ url: "https://upload.wikimedia.org/a/b.jpg", alt: "Artemis II", page: "https://en.wikipedia.org/wiki/Artemis_II" });
    expect(seen[0]).toContain("pl.wikipedia.org/api/rest_v1/page/summary/Artemis_II");
    const evil = (async () => json({ thumbnail: { source: "https://zly.example/x.jpg" } })) as unknown as typeof fetch;
    expect(await wikiImage(evil, "X")).toBeNull();
    const down = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await wikiImage(down, "X")).toBeNull();
  });

  it("źródła z wyników wyszukiwarki: https, bez powtórzeń domen", () => {
    expect(searchSources([searchBlock])).toEqual([
      { title: "NASA Artemis", url: "https://www.nasa.gov/artemis" },
      { title: "PAP", url: "https://pap.pl/artemis" },
    ]);
  });

  it("asystent pokazuje kartę tematu ze zdjęciem i źródłami; prompt jest wszechstronny", async () => {
    const { stores } = useTestEnv();
    const seen: string[] = [];
    let step = 0;
    const model: CommandModelCall = async () => {
      step++;
      if (step === 1)
        return {
          stop_reason: "tool_use",
          content: [searchBlock, { type: "tool_use", id: "t1", name: "show_topic_card", input: { title: "Artemis II", wikipedia: "Artemis II" } }],
        } as never;
      return { stop_reason: "end_turn", content: [{ type: "text", text: "Artemis II to misja wokół Księżyca." }] };
    };
    const r = await runCommand({ stores, data: { kms: testKms(), google: fakeGoogle(), accounts: stores.accounts, fetcher: wiki(seen) }, modelCall: model }, { sessionHash: "s", text: "zrób mi brief o Artemis", now: new Date() });
    expect(r.topic?.title).toBe("Artemis II");
    expect(r.topic?.image?.url).toBe("https://upload.wikimedia.org/a/b.jpg");
    expect(r.topic?.sources.map((s) => s.url)).toEqual(["https://www.nasa.gov/artemis", "https://pap.pl/artemis"]);
    expect(r.reply).toContain("Artemis II");
    expect(SYSTEM_PROMPT).toContain("wszechstronnym");
    expect(SYSTEM_PROMPT).toContain("show_topic_card");
  });
});
