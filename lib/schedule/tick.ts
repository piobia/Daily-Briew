import { createRun, runGeneration, type GenerateDeps } from "../brief/generate";
import { errorFields, log } from "../log";
import type { Stores } from "../store/types";
import { QueueUnavailableError, type Enqueue } from "../tasks";
import { dueSlots } from "./slots";

export type TickDeps = { stores: Stores; enqueue: Enqueue | null; generate: () => GenerateDeps; now: Date };

/**
 * Co 5 minut: dla slotów w oknie startu tworzy przebieg {slot}_{data} (create
 * nie powiedzie się, jeśli już jest) i kolejkuje generowanie. Bez kolejki
 * generuje od razu, w tym samym żądaniu.
 */
export async function runTick(deps: TickDeps): Promise<{ due: number; queued: number; inline: number }> {
  const slots = await deps.stores.slots.list();
  const due = dueSlots(slots, deps.now);
  let queued = 0;
  let inline = 0;
  for (const d of due) {
    const run = await createRun(deps.stores, { runId: d.runId, trigger: "slot", now: deps.now, slot: d.slot });
    if (!run.created) continue;
    if (deps.enqueue) {
      try {
        await deps.enqueue({ runId: run.runId });
        queued++;
        continue;
      } catch (err) {
        log("WARNING", "tick.queue-unavailable", { runId: run.runId, ...errorFields(err) });
        if (!(err instanceof QueueUnavailableError)) continue;
      }
    }
    try {
      await runGeneration(deps.generate(), run.runId);
      inline++;
    } catch (err) {
      log("ERROR", "tick.inline-error", { runId: run.runId, ...errorFields(err) });
    }
  }
  return { due: due.length, queued, inline };
}
