import { createRun, runGeneration, type GenerateDeps } from "../brief/generate";
import { errorFields, log } from "../log";
import type { Settings, SlotRecord, Stores } from "../store/types";
import { QueueUnavailableError, type Enqueue } from "../tasks";
import { dueSlots } from "./slots";

export type TickDeps = { stores: Stores; uid: string; enqueue: Enqueue | null; generate: () => GenerateDeps; now: Date };

/**
 * Co 5 minut: dla slotów w oknie startu tworzy przebieg {slot}_{data} (create
 * nie powiedzie się, jeśli już jest) i kolejkuje generowanie. Bez kolejki
 * generuje od razu, w tym samym żądaniu.
 */
/** Brief tygodniowy jako slot „wirtualny”: piątek o wybranej godzinie, maile z 7 dni. */
export function weeklySlot(settings: Settings): SlotRecord | null {
  const w = settings.extras.weekly;
  if (!w.enabled) return null;
  return { id: "weekly", label: "Tygodniowy", time: w.time, days: [5], enabled: true, type: "weekly", windowHours: 7 * 24, createdAt: new Date(0) };
}

export async function runTick(deps: TickDeps): Promise<{ due: number; queued: number; inline: number }> {
  const [userSlots, settings] = await Promise.all([deps.stores.slots.list(), deps.stores.settings.get()]);
  const weekly = weeklySlot(settings);
  const slots = weekly ? [...userSlots, weekly] : userSlots;
  const due = dueSlots(slots, deps.now);
  let queued = 0;
  let inline = 0;
  for (const d of due) {
    const run = await createRun(deps.stores, { runId: d.runId, trigger: "slot", now: deps.now, slot: d.slot });
    if (!run.created) continue;
    if (deps.enqueue) {
      try {
        await deps.enqueue({ runId: run.runId, uid: deps.uid });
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
