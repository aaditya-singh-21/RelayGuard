import { Router, type RequestHandler } from "express";
import { z } from "zod";
import * as input from "./validation.js";
import * as reads from "./reads.js";
import { conflict, replay } from "./replay.js";

export const management = Router();
const empty = z.strictObject({});
function endpoint<T>(schema: z.ZodType<T>, run: (data: T) => Promise<unknown>, status = 200): RequestHandler {
  return async (req, res) => {
    const data = schema.safeParse({ params: req.params, query: req.query, body: req.body });
    if (!data.success || (req.method === "POST" && !req.is("application/json"))) {
      return res.status(400).json({ error: "Invalid request" });
    }
    try {
      const result = await run(data.data);
      if (result === null) return res.status(404).json({ error: "Event not found" });
      if (result === conflict) return res.status(409).json({ error: "Event is not replayable" });
      return res.status(status).json(result);
    } catch {
      return res.status(503).json({ error: "Storage unavailable" });
    }
  };
}

function read<Q, P>(query: z.ZodType<Q>, params: z.ZodType<P>) {
  return z.object({ query, params, body: z.undefined() });
}
management.get("/dashboard", endpoint(read(input.dashboard, empty), ({ query }) => reads.dashboard(query)));
management.get("/events", endpoint(read(input.events, empty), ({ query }) => reads.events(query)));
management.get("/events/:eventId", endpoint(read(empty, input.eventPath),
  ({ params }) => reads.detail(params.eventId)));
management.get("/events/:eventId/attempts", endpoint(read(input.attempts, input.eventPath),
  ({ params, query }) => reads.attempts(params.eventId, query)));
management.get("/credits/grants", endpoint(read(input.grants, empty), ({ query }) => reads.grants(query)));
management.get("/credits/balances/:userId", endpoint(read(empty, input.userPath),
  ({ params }) => reads.balance(params.userId)));
management.post("/events/:eventId/replay", endpoint(z.object({
  params: input.eventPath, query: empty, body: input.replay,
}), ({ params, body }) => replay(params.eventId, body.expectedCycle), 202));
