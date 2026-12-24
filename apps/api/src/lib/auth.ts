import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { schema, sql } from "@vv/database";
import { env } from "../config/env";
import { db } from "./db";

/**
 * The first account to sign up becomes the administrator (runs verifications, publishes reports).
 * Every later sign-up is a "viewer" who can only read published reports. The role is assigned
 * server-side in a database hook; clients cannot choose it (`input: false`).
 */
export const auth = betterAuth({
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  trustedOrigins: [env.WEB_ORIGIN],
  database: drizzleAdapter(db, { provider: "sqlite", schema: { user: schema.users, session: schema.sessions, account: schema.accounts, verification: schema.authVerifications } }),
  emailAndPassword: { enabled: true, minPasswordLength: 12 },
  session: { expiresIn: 60 * 60 * 24 * 7 },
  user: { additionalFields: { role: { type: "string", input: false, defaultValue: "viewer" } } },
  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          const [{ n }] = (await db.select({ n: sql<number>`count(*)` }).from(schema.users)) as [{ n: number }];
          return { data: { ...user, role: Number(n) === 0 ? "admin" : "viewer" } };
        },
      },
    },
  },
});
