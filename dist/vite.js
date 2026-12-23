// Runs the Vercel functions in api/ inside the Vite development server, so that the log works
// locally without the Vercel CLI. Loads .env.local into process.env for them.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadEnv } from "vite";
export function activityDevApi() {
    return {
        name: "activity-log-dev-api",
        apply: "serve",
        configureServer(server) {
            const root = server.config.root;
            Object.assign(process.env, loadEnv("development", root, ""));
            server.middlewares.use(async (req, res, next) => {
                // The private page, rewritten as vercel.json does.
                const page = req.url?.match(/^\/activity\/([^/?#]+)(?:\?(.*))?$/);
                if (page)
                    req.url = `/api/activity?token=${page[1]}${page[2] ? `&${page[2]}` : ""}`;
                const name = req.url?.match(/^\/api\/([a-z][a-z-]*)(?:\?|$)/)?.[1];
                if (!name || !existsSync(join(root, "api", `${name}.ts`)))
                    return next();
                try {
                    const module = await server.ssrLoadModule(`/api/${name}.ts`);
                    const handler = module[req.method ?? "GET"];
                    if (!handler) {
                        res.statusCode = 405;
                        return res.end();
                    }
                    const chunks = [];
                    for await (const chunk of req)
                        chunks.push(chunk);
                    const request = new Request(`http://${req.headers.host ?? "localhost"}${req.url}`, {
                        method: req.method,
                        headers: req.headers,
                        body: chunks.length ? Buffer.concat(chunks) : undefined,
                    });
                    const response = await handler(request);
                    res.statusCode = response.status;
                    response.headers.forEach((value, key) => {
                        res.setHeader(key, value);
                    });
                    res.end(Buffer.from(await response.arrayBuffer()));
                }
                catch (error) {
                    server.config.logger.error(String(error));
                    res.statusCode = 500;
                    res.end("The function failed; see the development server's output.");
                }
            });
        },
    };
}
