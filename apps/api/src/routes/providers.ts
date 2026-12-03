import { Router } from "express";
import { prisma } from "../lib/prisma";
import { authenticate } from "../middleware/auth";

const router = Router();

router.get("/", authenticate, async (_req, res) => {
  try {
    const providers = await prisma.provider.findMany({
      where: { isAvailable: true },
      select: {
        id: true,
        specialization: true,
        department: { select: { name: true } },
        user: { select: { fullName: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    res.json(providers);
  } catch (error) {
    console.error("Provider list error:", error);
    res.status(500).json({ error: "Unable to retrieve providers" });
  }
});

export default router;
