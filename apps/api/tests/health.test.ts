import { describe, expect, it } from "vitest";

const API_URL = process.env.MEDICORE_API_URL || "http://localhost:4001";

describe("MediCore API integration smoke tests", () => {
    it("should return a healthy API and connected database", async () => {
        const response = await fetch(`${API_URL}/health`);

        expect(response.status).toBe(200);

        const data = await response.json();

        expect(data.status).toBe("healthy");
        expect(data.database).toBe("connected");
    });
});
