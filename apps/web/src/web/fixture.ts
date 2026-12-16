import { createServer, type Server } from "node:http";

/** Local stand-in for SearXNG and a public board page. Tests do not call live engines. */
export function startWebFixture(port = 8877): Promise<{ origin: string; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    if (url.pathname === "/config") {
      const engines = ["brave", "bing", "duckduckgo", "google", "mojeek", "qwant", "startpage", "wikidata", "wikipedia", "yahoo"].map((name) => ({
        name,
        enabled: true,
      }));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ engines }));
      return;
    }
    if (url.pathname === "/search") {
      const body = {
        results: [
          {
            title: "Acme Staff Engineer",
            url: `http://127.0.0.1:${port}/jobs/acme`,
            content: "Greenhouse board",
            engine: "google",
          },
        ],
        unresponsive_engines: [["bing", "suspended"]],
      };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
      return;
    }
    if (url.pathname === "/jobs/acme") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<html><h1>Acme Staff Engineer</h1><p>Greenhouse board</p></html>");
      return;
    }
    res.writeHead(404);
    res.end("missing");
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      resolve({
        origin: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}
