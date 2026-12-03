import dotenv from "dotenv";
import path from "path";
import { PrismaClient } from "@prisma/client";

// Load the root MediCore .env before creating PrismaClient.
dotenv.config({
  path: path.resolve(__dirname, "../../../../.env"),
});

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: ["error", "warn"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
