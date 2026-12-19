import { model, Schema } from "mongoose";
import { positiveInteger, requiredText } from "./fields.js";

const processingAttemptSchema = new Schema(
  {
    eventId: { ...requiredText, immutable: true },
    cycle: { ...positiveInteger, immutable: true },
    attemptNumber: { ...positiveInteger, immutable: true },
    outcome: {
      type: String,
      required: true,
      enum: ["STARTED", "SUCCEEDED", "FAILED", "INTERRUPTED"],
      default: "STARTED",
    },
    errorCode: { type: String, trim: true },
    startedAt: { type: Date, required: true, default: Date.now, immutable: true },
    finishedAt: Date,
  },
  { collection: "processing_attempts" },
);

processingAttemptSchema.index(
  { eventId: 1, cycle: 1, attemptNumber: 1 },
  { unique: true },
);

export const ProcessingAttempt = model("ProcessingAttempt", processingAttemptSchema);
