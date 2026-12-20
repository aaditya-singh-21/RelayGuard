import { z } from "zod";

// Restrict database names to literal characters so encoded aliases cannot
// bypass the separation between normal and test databases.
const uri = z
  .string()
  .regex(/^mongodb(?:\+srv)?:\/\/[^/?#\s]+\/[a-zA-Z0-9_-]+(?:\?[^#\s]*)?$/)
  .refine((value) => {
    const options = new URLSearchParams(value.split("?")[1]);
    for (const [key, concern] of options) {
      if (key.toLowerCase() === "w" && Number(concern) === 0) return false;
    }
    return true;
  });
const schema = z.object({
  OPERATOR_EMAIL: z.string().trim().toLowerCase().pipe(z.email()),
  OPERATOR_PASSWORD_HASH: z.string().regex(/^\$2[ab]\$1[0-5]\$[./A-Za-z0-9]{53}$/),
  SESSION_SECRET: z.string().min(32).regex(/^\S+$/),
  DEMO_MODE: z.enum(["true", "false"]).default("false"),
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  MONGODB_URI: uri,
  MONGODB_TEST_URI: uri.optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().regex(/\S/),
});

function databaseName(value: string) {
  return value.split("?")[0].split("/").pop()!.toLowerCase();
}

export function readConfig(env: NodeJS.ProcessEnv) {
  const result = schema.safeParse(env);
  if (!result.success) {
    throw new Error(
      "Invalid configuration: " +
        result.error.issues.map((issue) => issue.path.join(".")).join(", "),
    );
  }
  const { NODE_ENV, PORT, MONGODB_URI, MONGODB_TEST_URI } = result.data;
  if (databaseName(MONGODB_URI).endsWith("_test")) {
    throw new Error("MONGODB_URI cannot use a test database");
  }
  if (MONGODB_TEST_URI && !databaseName(MONGODB_TEST_URI).endsWith("_test")) {
    throw new Error("MONGODB_TEST_URI database must end in _test");
  }
  const mongoUri = NODE_ENV === "test" ? MONGODB_TEST_URI : MONGODB_URI;
  if (!mongoUri) throw new Error("Test mode requires MONGODB_TEST_URI");
  return {
    auth: {
      email: result.data.OPERATOR_EMAIL,
      passwordHash: result.data.OPERATOR_PASSWORD_HASH,
      secret: result.data.SESSION_SECRET,
      secure: NODE_ENV === "production",
    },
    port: PORT, mongoUri, webhookSecret: result.data.RAZORPAY_WEBHOOK_SECRET,
    demoMode: result.data.DEMO_MODE === "true",
  };
}
