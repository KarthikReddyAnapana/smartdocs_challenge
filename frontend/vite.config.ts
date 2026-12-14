import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import react from "@vitejs/plugin-react";
import handler from "../backend/extract";

export default defineConfig(({ mode }) => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const env = loadEnv(mode, root, "GEMINI_");
  for (const [key, value] of Object.entries(env)) process.env[key] = value;

  return {
    build: { outDir: fileURLToPath(new URL("./dist", import.meta.url)), emptyOutDir: true },
    plugins: [react(), {
      name: "local-invoice-api",
      configureServer(server) {
        server.middlewares.use("/api/extract", async (request, response) => {
          const res = Object.assign(response, {
            status(code: number) { response.statusCode = code; return res; },
            json(body: unknown) {
              response.setHeader("Content-Type", "application/json");
              response.end(JSON.stringify(body));
              return res;
            },
          });
          try {
            let body = "";
            for await (const chunk of request) {
              body += chunk.toString();
              if (Buffer.byteLength(body) > 256_000) {
                res.status(413).json({ error: "Invoice text is too large." });
                return;
              }
            }
            const req = Object.assign(request, { body: body ? JSON.parse(body) as unknown : undefined });
            await handler(req as VercelRequest, res as unknown as VercelResponse);
          } catch {
            if (!response.writableEnded) res.status(400).json({ error: "Invalid request body." });
          }
        });
      },
    }],
  };
});
