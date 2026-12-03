import dotenv from "dotenv";
import path from "path";
dotenv.config({ path: path.resolve(__dirname, "../../.env") });
import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import authRoutes from "./routes/auth";
import patientRoutes from "./routes/patients";
import nurseRoutes from "./routes/nurses";
import appointmentRoutes from "./routes/appointments";
import providerRoutes from "./routes/providers";
import { prisma } from "./lib/prisma";
import clinicalRoutes from "./routes/clinical";
import extensionRoutes from "./routes/extensions";

const app = express();

app.use(helmet());
app.use(cors({
  origin: process.env.WEB_ORIGIN || "http://localhost:3000",
}));
app.use(express.json({ limit: "1mb" }));
app.use(morgan("dev"));

app.get("/health", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({
      status: "healthy",
      service: "MediCore API",
      database: "connected",
    });
  } catch {
    res.status(503).json({
      status: "unhealthy",
      database: "disconnected",
    });
  }
});

app.get("/api/v1", (_req, res) => {
  res.json({
    name: "MediCore API",
    version: "1.0.0",
    endpoints: [
      "/api/v1/auth/login",
      "/api/v1/patients",
      "/api/v1/appointments",
    ],
  });
});

app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/patients", patientRoutes);
app.use("/api/v1/nurse", nurseRoutes);
app.use("/api/v1/appointments", appointmentRoutes);
app.use("/api/v1/providers", providerRoutes);
app.use("/api/v1", clinicalRoutes);
app.use("/api/v1", extensionRoutes);

app.use((_req, res) => {
  res.status(404).json({ error: "Route not found" });
});

const port = Number(process.env.API_PORT || 4000);

const server = app.listen(port, () => {
  console.log(`MediCore API running at http://localhost:${port}`);
});

async function shutdown() {
  server.close();
  await prisma.$disconnect();
  process.exitCode = 0;
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
