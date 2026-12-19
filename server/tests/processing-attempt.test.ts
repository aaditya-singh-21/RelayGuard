import { expect, it } from "vitest";
import { ProcessingAttempt } from "../src/models/processing-attempt.js";

it("declares a unique attempt number per event and retry cycle", () => {
  const indexes = ProcessingAttempt.schema.indexes().map(([keys, options]) => ({
    fields: Object.entries(keys),
    unique: options.unique,
  }));

  expect(indexes).toContainEqual({
    fields: [
      ["eventId", 1],
      ["cycle", 1],
      ["attemptNumber", 1],
    ],
    unique: true,
  });
});
