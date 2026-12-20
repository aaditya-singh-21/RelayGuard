import { randomBytes } from "node:crypto";
import bcrypt from "bcrypt";
import session from "express-session";
import { operatorAuth } from "../src/auth/routes.js";

export const credentials = {
  email: "operator@example.org", password: randomBytes(18).toString("hex"),
};
const config = {
  email: credentials.email, passwordHash: bcrypt.hashSync(credentials.password, 4),
  secret: randomBytes(32).toString("hex"),
};

export function testAuth(store = new session.MemoryStore(), secure = false) {
  return operatorAuth({ ...config, secure }, store);
}
