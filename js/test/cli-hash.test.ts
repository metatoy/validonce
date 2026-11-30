// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { main } from "../src/cli";

const conf = (p: string) =>
  new URL(`../../conformance/${p}`, import.meta.url).pathname;
const golden = (n: string) => conf(`golden/${n}.openapi.json`);
const gen = new URL(
  "../../examples/codegen-clients/kubb/src/gen/validonce.gen.ts",
  import.meta.url,
).pathname;

interface Case {
  document: string;
  hashes: Record<string, string>;
}
const cases = (
  JSON.parse(readFileSync(conf("hash/golden.json"), "utf8")) as {
    cases: Case[];
  }
).cases;

async function run(argv: string[]) {
  let out = "";
  let err = "";
  const code = await main(argv, {
    out: (s) => (out += s),
    err: (s) => (err += s),
  });
  return { code, out, err };
}

const tmp = () => mkdtempSync(join(tmpdir(), "validonce-hash-"));
const write = (name: string, text: string) => {
  const f = join(tmp(), name);
  writeFileSync(f, text);
  return f;
};

/** Parses `hash` text output ("<hash>  <name>" lines) into a map. */
function parse(out: string): Record<string, string> {
  const r: Record<string, string> = {};
  for (const line of out.trim().split("\n")) {
    const [h, n] = line.split("  ");
    r[n as string] = h as string;
  }
  return r;
}

describe("hash", () => {
  test("there are golden cases", () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  for (const c of cases) {
    test(`${c.document} matches conformance/hash/golden.json`, async () => {
      const r = await run(["hash", conf(`golden/${c.document}`)]);
      expect(r.code).toBe(0);
      expect(parse(r.out)).toEqual(c.hashes);
      const j = await run(["hash", conf(`golden/${c.document}`), "--json"]);
      expect(JSON.parse(j.out)).toEqual(c.hashes);
    });
  }

  test("--schema selects one; an unknown schema exits 1", async () => {
    const c = cases[0] as Case;
    const [name, hash] = Object.entries(c.hashes)[0] as [string, string];
    const r = await run([
      "hash",
      conf(`golden/${c.document}`),
      "--schema",
      name,
    ]);
    expect(r).toMatchObject({ code: 0, out: `${hash}  ${name}\n` });
    const miss = await run([
      "hash",
      conf(`golden/${c.document}`),
      "--schema",
      "Nope",
    ]);
    expect(miss.code).toBe(1);
    expect(miss.err).toContain("Nope");
  });

  test("exit 1 when there are no rules", async () => {
    const f = write(
      "plain.json",
      JSON.stringify({ openapi: "3.1.0", components: { schemas: { A: {} } } }),
    );
    expect((await run(["hash", f])).code).toBe(1);
  });

  test("exit 2 for unreadable input and usage errors", async () => {
    expect((await run(["hash", join(tmp(), "missing.json")])).code).toBe(2);
    expect((await run(["hash", write("bad.json", "{nope")])).code).toBe(2);
    expect((await run(["hash"])).code).toBe(2);
    expect((await run(["hash", "a.json", "--bogus"])).code).toBe(2);
    expect((await run(["hash", "a.json", "--schema"])).code).toBe(2);
  });

  test("reads a rules file from extract --format json", async () => {
    const c = cases.find((x) => x.document === "fastapi.openapi.json") as Case;
    const ex = await run(["extract", golden("fastapi"), "--format", "json"]);
    const f = write("rules.json", ex.out);
    const r = await run(["hash", f, "--json"]);
    expect(JSON.parse(r.out)).toEqual(c.hashes);
  });

  test("reads extract's TypeScript output", async () => {
    const c = cases.find((x) => x.document === "aspnet.openapi.json") as Case;
    const ex = await run(["extract", golden("aspnet")]);
    const f = write("rules.gen.ts", ex.out);
    const r = await run(["hash", f, "--json"]);
    expect(JSON.parse(r.out)).toEqual(c.hashes);
    // with no hashes export, it hashes the rules export instead
    const noHashes = ex.out.replace(
      /export const hashes = [\s\S]*? as const;/,
      "",
    );
    expect(noHashes).not.toContain("export const hashes");
    const g = write("rules2.gen.ts", noHashes);
    expect(JSON.parse((await run(["hash", g, "--json"])).out)).toEqual(
      c.hashes,
    );
  });

  test("reads a wrap companion (_hashes)", async () => {
    const text = readFileSync(gen, "utf8");
    const pinned = JSON.parse(
      /export const _hashes = (\{[\s\S]*?\}) as const;/.exec(text)?.[1] ?? "{}",
    ) as Record<string, string>;
    expect(Object.keys(pinned).length).toBeGreaterThan(0);
    const r = await run(["hash", gen, "--json"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toEqual(pinned);
  });

  test("a .ts file with no hashes or rules exits 2", async () => {
    const r = await run(["hash", write("x.ts", "export const a = 1;\n")]);
    expect(r.code).toBe(2);
  });
});

describe("extract hashes export", () => {
  test("TS output exports the right hashes", async () => {
    for (const c of cases) {
      const ex = await run(["extract", conf(`golden/${c.document}`)]);
      expect(ex.out).toContain("export const hashes = {");
      const m = /export const hashes = (\{[\s\S]*?\}) as const;/.exec(ex.out);
      expect(JSON.parse(m?.[1] ?? "{}")).toEqual(c.hashes);
    }
  });

  test("JSON output is unchanged (no hashes)", async () => {
    const ex = await run(["extract", golden("fastapi"), "--format", "json"]);
    expect(ex.out).not.toContain("sha256-");
  });
});

describe("check", () => {
  const fastapi = cases.find(
    (x) => x.document === "fastapi.openapi.json",
  ) as Case;
  const names = Object.keys(fastapi.hashes);
  const first = names[0] as string;

  // A bundled companion with a tampered hash for `first`.
  const staleGen = () => {
    const pinned = { ...fastapi.hashes, [first]: "sha256-AAAA" };
    return write(
      "stale.gen.ts",
      `export const _hashes = ${JSON.stringify(pinned, null, 2)} as const;\n`,
    );
  };

  test("current exits 0", async () => {
    const r = await run([
      "check",
      "--against",
      golden("fastapi"),
      "--rules",
      golden("fastapi"),
    ]);
    expect(r.code).toBe(0);
    for (const n of names) expect(r.out).toContain(`current  ${n}`);
    expect(r.err).toBe("");
  });

  test("stale exits 1 and names the schema and both hashes", async () => {
    const r = await run([
      "check",
      "--against",
      golden("fastapi"),
      "--rules",
      staleGen(),
    ]);
    expect(r.code).toBe(1);
    expect(r.out).toContain(`stale    ${first}`);
    expect(r.out).toContain("sha256-AAAA");
    expect(r.out).toContain(fastapi.hashes[first] as string);
    expect(r.err).toContain("out of date");
  });

  test("missing on the server exits 1", async () => {
    const pinned = { ...fastapi.hashes, Ghost: "sha256-BBBB" };
    const f = write(
      "ghost.gen.ts",
      `export const _hashes = ${JSON.stringify(pinned)} as const;\n`,
    );
    const r = await run([
      "check",
      "--against",
      golden("fastapi"),
      "--rules",
      f,
    ]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("missing  Ghost");
  });

  test("--json shape", async () => {
    const r = await run([
      "check",
      "--against",
      golden("fastapi"),
      "--rules",
      staleGen(),
      "--json",
    ]);
    expect(r.code).toBe(1);
    const j = JSON.parse(r.out) as {
      ok: boolean;
      schemas: { schema: string; status: string }[];
    };
    expect(j.ok).toBe(false);
    expect(j.schemas.find((s) => s.schema === first)).toEqual({
      schema: first,
      status: "stale",
      bundled: "sha256-AAAA",
      server: fastapi.hashes[first],
    });
    const ok = await run([
      "check",
      "--against",
      golden("fastapi"),
      "--rules",
      golden("fastapi"),
      "--json",
    ]);
    expect(JSON.parse(ok.out).ok).toBe(true);
  });

  test("--schema filters", async () => {
    const other = names.find((n) => n !== first) as string;
    const r = await run([
      "check",
      "--against",
      golden("fastapi"),
      "--rules",
      staleGen(),
      "--schema",
      other,
    ]);
    expect(r.code).toBe(0);
    // Compare whole schema names: "ContactNext" contains "Contact".
    const listed = r.out
      .trim()
      .split("\n")
      .map((l) => l.trim().split(/\s+/)[1]?.replace(/:$/, ""));
    expect(listed).toEqual([other]);
  });

  test("unreadable inputs exit 2; usage errors exit 2", async () => {
    const missing = join(tmp(), "missing.json");
    const a = ["check", "--against", missing, "--rules", golden("fastapi")];
    expect((await run(a)).code).toBe(2);
    const b = ["check", "--against", golden("fastapi"), "--rules", missing];
    expect((await run(b)).code).toBe(2);
    expect((await run(["check", "--rules", gen])).code).toBe(2);
    expect((await run(["check", "--against", gen])).code).toBe(2);
    expect((await run(["check", "oops"])).code).toBe(2);
  });

  describe("--against an http URL", () => {
    let server: Server;
    let base = "";
    beforeAll(async () => {
      const doc = readFileSync(golden("fastapi"), "utf8");
      server = createServer((req, res) => {
        if (req.url === "/openapi.json") {
          res.setHeader("content-type", "application/json");
          res.end(doc);
        } else {
          res.statusCode = 404;
          res.end("no");
        }
      });
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(() => {
      server.close();
    });

    test("fetches the document", async () => {
      const ok = await run([
        "check",
        "--against",
        `${base}/openapi.json`,
        "--rules",
        golden("fastapi"),
      ]);
      expect(ok.code).toBe(0);
      const stale = await run([
        "check",
        "--against",
        `${base}/openapi.json`,
        "--rules",
        staleGen(),
      ]);
      expect(stale.code).toBe(1);
      expect(stale.out).toContain(`stale    ${first}`);
    });

    test("hash reads a URL too", async () => {
      const r = await run(["hash", `${base}/openapi.json`, "--json"]);
      expect(JSON.parse(r.out)).toEqual(fastapi.hashes);
    });

    test("a 404 exits 2", async () => {
      const r = await run([
        "check",
        "--against",
        `${base}/nope.json`,
        "--rules",
        golden("fastapi"),
      ]);
      expect(r.code).toBe(2);
      expect(r.err).toContain("404");
    });
  });
});

const dist = new URL("../dist/cli.js", import.meta.url).pathname;
describe.skipIf(!existsSync(dist))("dist/cli.js", () => {
  test("hash runs end to end and exits with the right code", () => {
    const c = cases[0] as Case;
    const ok = spawnSync(
      "node",
      [dist, "hash", conf(`golden/${c.document}`), "--json"],
      { encoding: "utf8" },
    );
    expect(ok.status).toBe(0);
    expect(JSON.parse(ok.stdout)).toEqual(c.hashes);
    const bad = spawnSync("node", [dist, "hash", join(tmp(), "missing.json")], {
      encoding: "utf8",
    });
    expect(bad.status).toBe(2);
    const current = spawnSync(
      "node",
      [dist, "check", "--against", golden("fastapi"), "--rules", gen],
      { encoding: "utf8" },
    );
    expect(current.status).toBe(0);
    const old = write(
      "old.gen.ts",
      'export const _hashes = { "Signup": "sha256-AAAA" } as const;\n',
    );
    const stale = spawnSync(
      "node",
      [dist, "check", "--against", golden("fastapi"), "--rules", old],
      { encoding: "utf8" },
    );
    expect(stale.status).toBe(1);
    expect(stale.stdout).toContain("stale    Signup");
  });
});
