export const requiredText = { type: String, required: true, trim: true } as const;

export const positiveInteger = {
  type: Number,
  required: true,
  min: 1,
  validate: Number.isSafeInteger,
} as const;
