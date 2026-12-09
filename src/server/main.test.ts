import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { get as httpGet } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The global fetch here is happy-dom's (bunfig.toml preloads it for the UI tests), which enforces
// browser CORS rules; node:http asks the server directly.
function get(url: string): Promise<{ status: number; type: string; body: string }> {
  return new Promise((resolve, reject) => {
    httpGet(url, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, type: res.headers["content-type"] ?? "", body }));
    }).on("error", reject);
  });
}

// Builds the UI the way `bun run build` does, starts the production entry against that build,
// and checks it serves the app: the page, a built asset and the fallback for any other path.
test("the production server serves the built app", async () => {
  const root = join(import.meta.dir, "..", "..");
  const dir = mkdtempSync(join(tmpdir(), "main-test-"));
  let proc: ReturnType<typeof Bun.spawn> | undefined;
  try {
    const build = Bun.spawnSync(["bun", "run", "build", "--outDir", join(dir, "dist")], { cwd: root, stdout: "pipe", stderr: "pipe" });
    expect(build.exitCode, `bun run build failed:\n${build.stderr.toString()}`).toBe(0);

    // A free port to hand the server: with PORT=0 it would pick one the test can't learn.
    const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
    const port = probe.port;
    probe.stop(true);

    // cwd is the temp folder, so main.ts serves its ./dist from the build above.
    proc = Bun.spawn(["bun", join(root, "src", "server", "main.ts")], {
      cwd: dir,
      env: { ...process.env, PORT: String(port), DATA_DIR: join(dir, "data") },
      stdout: "pipe",
      stderr: "pipe",
    });
    const base = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 15_000;
    for (;;) {
      if (proc.exitCode !== null) throw new Error(`server exited:\n${await new Response(proc.stderr as ReadableStream).text()}`);
      const ok = await get(`${base}/health`).then((r) => r.status === 200, () => false);
      if (ok) break;
      if (Date.now() > deadline) throw new Error("server did not answer /health within 15 s");
      await Bun.sleep(100);
    }

    const page = await get(`${base}/`);
    expect(page.status).toBe(200);
    expect(page.type).toStartWith("text/html");
    expect(page.body).toContain('<div id="root"></div>');
    const asset = page.body.match(/\/assets\/[^"]+\.js/)?.[0];
    expect(asset).toBeDefined();

    const js = await get(`${base}${asset}`);
    expect(js.status).toBe(200);
    expect(js.type).toContain("javascript");
    expect(js.body.length).toBeGreaterThan(0);

    const deep = await get(`${base}/some/deep/path`);
    expect(deep.status).toBe(200);
    expect(deep.type).toStartWith("text/html");
    expect(deep.body).toContain('<div id="root"></div>');
  } finally {
    // Stop the server before deleting: on Windows it holds app.db open in the folder.
    if (proc) {
      proc.kill();
      await proc.exited;
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 60_000);
