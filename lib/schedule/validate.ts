import { z } from "zod";

export const slotBody = z
  .object({
    label: z.string().trim().min(1).max(40),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    days: z
      .array(z.number().int().min(1).max(7))
      .min(1)
      .max(7)
      .transform((d) => [...new Set(d)].sort()),
    enabled: z.boolean(),
    type: z.enum(["full", "calendar", "new_mail"]),
    windowHours: z.number().int().min(1).max(72),
  })
  .strict();

export const MAX_SLOTS = 10;
