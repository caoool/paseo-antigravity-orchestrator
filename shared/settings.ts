import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

const model = z.string().regex(/^[a-z0-9._-]{1,120}$/i);
export const pair = z.object({ planner: model, executor: model });

export const preferences = defineSettings({
  id: "defaults",
  scope: "host",
  version: 1,
  schema: z.object({
    host: pair.nullable().default(null),
    // Missing means inherit, null explicitly keeps ACP.
    workspaces: z.record(z.string(), pair.nullable()).default({}),
  }),
});
