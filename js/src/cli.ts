// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { checkCommand, hashCommand } from "./cli-hash";
import { collect, sortKeys } from "./collect";
import { ruleSetHash } from "./hash";
import { translateCrd, translateKubernetesOpenApi } from "./kubernetes";
import { lintMessages } from "./lint-messages";
import { parseRuleSet } from "./parse";
import { type RuleSet, ValidonceFormatError } from "./types";
import { type WrapStyle, wrap } from "./wrap";

/** Where `main` writes. Defaults to the process streams. */
export interface Io {
  out: (text: string) => void;
  err: (text: string) => void;
}

const HELP = `validonce: extract shared validation rules from an OpenAPI document.

Usage:
  validonce extract <openapi.json> [-o <file>] [--schema <Name>]... [--format ts|json]
  validonce wrap --openapi <openapi.json> --zod <schemas.ts> -o <schemas.rules.ts>
                 [--style auto|orval|kubb|hey-api] [--map <Name>=<export>]...
  validonce k8s <crd.json|openapi.json|-> [-o <file>] [--catalog <file>] [--report]
  validonce hash <openapi.json|URL|rules file> [--schema <Name>]... [--json]
  validonce lint-messages --rules <openapi.json|rules file|-> --messages <catalog.json>
                  [--schema <Name>]... [--json]
  validonce check --against <openapi.json|URL> --rules <validonce.gen.ts|rules file|openapi.json>
                  [--schema <Name>]... [--json]

Options:
  -o, --out <file>     write to <file> (default: standard output; "-" is also standard output)
  --schema <Name>      only this schema (repeatable). "Name-Input" is used when "Name" has no rules
  --format ts|json     TypeScript module (default) or plain JSON (its JSON Schema:
                       https://schemas.metatoy.com/validonce/rules-file-v1.json)
  -h, --help           show this help
  -v, --version        show the version

wrap writes a companion module that attaches the rules to the Zod schemas that orval or kubb
generated (export const Signup = withRules(gen.Signup, rules.Signup)):
  --openapi <file>     the OpenAPI document with x-validonce
  --zod <file>         the generated Zod module
  -o, --out <file>     the companion module to write (required)
  --style <s>          export naming: auto (default), orval (Signup), kubb (signupSchema) or hey-api (zSignup)
  --map Name=export    use this export for schema Name (repeatable); needed for per-operation
                       exports such as CreateSignupBody

k8s translates Kubernetes CEL rules (x-kubernetes-validations) into x-validonce. The input is a
CustomResourceDefinition (kubectl get crd <name> -o json) or a Kubernetes OpenAPI v3 document
(/openapi/v3/apis/<group>/<version>). The output is an OpenAPI 3.1 document: for a CRD, one
component schema per served version (Kind, or Kind_<version> when there are several), with
x-validonce next to each translated rule. Rules that can't be translated exactly stay server_only
or are only reported; a dry run against the API server covers them.
  --catalog <file>     write the message catalog (rule message keys to the CEL messages)
  --report             print one line per CEL rule (translated or server_only, and why) to stderr

hash prints the rule-set hash of each schema (sha256-<base64>), for a server's acceptHashes or a
client's Validonce-Rules header. check compares the hashes a client bundled (a validonce.gen.ts from
wrap or a generator plugin, extract output, or another OpenAPI document) with the ones the server
publishes, and fails when any schema is stale or missing: run it in CI against your API.

lint-messages warns about rules whose users will see a missing or generic error message (WCAG 3.3.3,
Error Suggestion): the catalog (rule message key to text) has no entry for the rule's key, or the text is
a default such as "This field is required.", one of "invalid", "invalid value", "invalid input", "error",
"required", "this field is required", "this value is not allowed here", "not allowed", or has fewer than
three words. Prints one line per warning and a count (--json: the array). Warnings do not fail the
command: it exits 0 unless the input is unusable.

Exit codes: 0 done (check: every schema current), 1 no x-validonce found or wrap could not match (nothing is written),
check found drift, 2 usage error or unreadable input.
`;

function version(): string {
  const url = new URL("../package.json", import.meta.url);
  return (JSON.parse(readFileSync(url, "utf8")) as { version: string }).version;
}

function render(
  sets: Record<string, RuleSet>,
  format: "ts" | "json",
  source: string,
): string {
  const sorted = sortKeys(sets) as Record<string, RuleSet>;
  const names = Object.keys(sorted);
  const body: Record<string, unknown> = {};
  for (const n of names) body[n] = sorted[n];
  const json = JSON.stringify(body, null, 2);
  if (format === "json") return `${json}\n`;
  const hashes: Record<string, string> = {};
  for (const n of names) hashes[n] = ruleSetHash(sorted[n]);
  return [
    "// SPDX-License-Identifier: Apache-2.0",
    "// Copyright 2026 Metatoy LLC",
    "",
    `// Generated by \`validonce extract\` from ${source}. Do not edit; re-run the command.`,
    'import type { RuleSet } from "validonce";',
    "",
    `export const rules = ${json} as const satisfies Record<string, RuleSet>;`,
    "",
    "/** Each schema's rule-set hash, for the Validonce-Rules header and `validonce check`. */",
    `export const hashes = ${JSON.stringify(hashes, null, 2)} as const;`,
    "",
  ].join("\n");
}

function lintMessagesCommand(
  args: string[],
  out: (s: string) => void,
  err: (s: string) => void,
  usage: (msg: string) => number,
): number {
  let rulesFile: string | undefined;
  let messagesFile: string | undefined;
  let json = false;
  const schemas: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === "-h" || a === "--help") {
      out(HELP);
      return 0;
    }
    if (a === "--json") json = true;
    else if (a === "--rules" || a === "--messages" || a === "--schema") {
      const v = args[++i];
      if (v === undefined) return usage(`${a} needs a value`);
      if (a === "--rules") rulesFile = v;
      else if (a === "--messages") messagesFile = v;
      else schemas.push(v);
    } else if (a.startsWith("-") && a !== "-")
      return usage(`unknown option "${a}"`);
    else return usage(`unexpected argument "${a}"`);
  }
  if (rulesFile === undefined)
    return usage(
      "lint-messages needs --rules <OpenAPI document or rules file>",
    );
  if (messagesFile === undefined)
    return usage("lint-messages needs --messages <catalog.json>");

  const readJson = (file: string): unknown => {
    try {
      return JSON.parse(readFileSync(file === "-" ? 0 : file, "utf8"));
    } catch (e) {
      throw new Error(`cannot read ${file}: ${(e as Error).message}`);
    }
  };
  let doc: unknown;
  let catalog: unknown;
  try {
    doc = readJson(rulesFile);
    catalog = readJson(messagesFile);
  } catch (e) {
    err(`validonce: ${(e as Error).message}\n`);
    return 2;
  }
  if (
    typeof catalog !== "object" ||
    catalog === null ||
    Array.isArray(catalog) ||
    Object.values(catalog).some((v) => typeof v !== "string")
  ) {
    err(
      `validonce: ${messagesFile} must be a JSON object of message key to text\n`,
    );
    return 2;
  }

  let sets: Record<string, RuleSet>;
  try {
    const d = doc as Record<string, unknown> | null;
    if (
      typeof d === "object" &&
      d !== null &&
      ("openapi" in d || "components" in d)
    )
      sets = collect(doc, schemas);
    else if (typeof d === "object" && d !== null && Array.isArray(d.rules))
      sets = { rules: parseRuleSet(d) };
    else {
      sets = {};
      const { $schema: _ignored, ...rest } = (d ?? {}) as Record<
        string,
        unknown
      >;
      for (const name of Object.keys(rest).sort())
        if (schemas.length === 0 || schemas.includes(name))
          sets[name] = parseRuleSet(rest[name]);
    }
  } catch (e) {
    if (e instanceof ValidonceFormatError) {
      err(`validonce: invalid x-validonce in ${rulesFile}: ${e.message}\n`);
      return 2;
    }
    throw e;
  }
  const missing = schemas.filter((s) => !Object.hasOwn(sets, s));
  if (missing.length > 0) {
    err(
      `validonce: no x-validonce found for ${missing.join(", ")} in ${rulesFile}\n`,
    );
    return 1;
  }
  const names = Object.keys(sets);
  if (names.length === 0) {
    err(`validonce: no x-validonce found in ${rulesFile}\n`);
    return 1;
  }

  const problems = names.flatMap((schema) =>
    lintMessages(
      (sets[schema] as RuleSet).rules,
      catalog as Record<string, string>,
    ).map((p) => ({ schema, ...p })),
  );
  if (json) out(`${JSON.stringify(problems, null, 2)}\n`);
  else {
    for (const p of problems)
      out(
        `warning ${p.code} ${names.length > 1 ? `${p.schema}: ` : ""}${p.message}\n`,
      );
    out(`${problems.length} warning(s)\n`);
  }
  return 0;
}

function wrapCommand(
  args: string[],
  out: (s: string) => void,
  err: (s: string) => void,
  usage: (msg: string) => number,
): number {
  let openapi: string | undefined;
  let zodFile: string | undefined;
  let outFile: string | undefined;
  let style: WrapStyle = "auto";
  const map: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === "-h" || a === "--help") {
      out(HELP);
      return 0;
    }
    if (["--openapi", "--zod", "-o", "--out", "--style", "--map"].includes(a)) {
      const v = args[++i];
      if (v === undefined) return usage(`${a} needs a value`);
      if (a === "--openapi") openapi = v;
      else if (a === "--zod") zodFile = v;
      else if (a === "--style") {
        if (v !== "auto" && v !== "orval" && v !== "kubb" && v !== "hey-api")
          return usage(
            `--style must be auto, orval, kubb or hey-api, not "${v}"`,
          );
        style = v;
      } else if (a === "--map") {
        const eq = v.indexOf("=");
        if (eq < 1 || eq === v.length - 1)
          return usage(`--map needs Name=export, not "${v}"`);
        map[v.slice(0, eq)] = v.slice(eq + 1);
      } else outFile = v;
    } else if (a.startsWith("-")) return usage(`unknown option "${a}"`);
    else return usage(`unexpected argument "${a}"`);
  }
  if (openapi === undefined) return usage("wrap needs --openapi <file>");
  if (zodFile === undefined) return usage("wrap needs --zod <file>");
  if (outFile === undefined) return usage("wrap needs -o <file>");

  let doc: unknown;
  let zodSource: string;
  try {
    doc = JSON.parse(readFileSync(openapi, "utf8"));
  } catch (e) {
    return usage(
      `cannot read ${openapi}: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  try {
    zodSource = readFileSync(zodFile, "utf8");
  } catch (e) {
    return usage(
      `cannot read ${zodFile}: ${e instanceof Error ? e.message : String(e)}`,
    );
  }

  let rules: Record<string, RuleSet>;
  try {
    rules = collect(doc, []);
  } catch (e) {
    if (e instanceof ValidonceFormatError) {
      err(`validonce: invalid x-validonce in ${openapi}: ${e.message}\n`);
      return 2;
    }
    throw e;
  }
  if (Object.keys(rules).length === 0) {
    err(`validonce: no x-validonce found in ${openapi}\n`);
    return 1;
  }

  let spec = relative(dirname(outFile), zodFile).replaceAll("\\", "/");
  spec = spec.replace(/\.(?:ts|mts|cts)$/, "");
  if (!spec.startsWith(".")) spec = `./${spec}`;
  const result = wrap({
    doc,
    rules: sortKeys(rules) as Record<string, RuleSet>,
    zodSource,
    zodImport: spec,
    style,
    map,
    openapiLabel: basename(openapi),
  });
  for (const w of result.warnings) err(`validonce: warning: ${w}\n`);
  if (result.errors.length > 0 || result.text === undefined) {
    for (const m of result.errors) err(`validonce: ${m}\n`);
    return 1;
  }
  try {
    writeFileSync(outFile, result.text);
  } catch (e) {
    return usage(
      `cannot write ${outFile}: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  return 0;
}

/**
 * The CLI. Returns the exit code (0, 1 or 2), as a promise for `hash` and `check` (they may fetch); never
 * calls `process.exit`.
 * Nothing is written when the code is not 0.
 */
function k8sCommand(
  args: string[],
  out: (s: string) => void,
  err: (s: string) => void,
  usage: (msg: string) => number,
): number {
  let input: string | undefined;
  let outFile: string | undefined;
  let catalogFile: string | undefined;
  let report = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === "-h" || a === "--help") {
      out(HELP);
      return 0;
    }
    if (a === "--report") report = true;
    else if (a === "-o" || a === "--out" || a === "--catalog") {
      const v = args[++i];
      if (v === undefined) return usage(`${a} needs a value`);
      if (a === "--catalog") catalogFile = v;
      else outFile = v;
    } else if (a.startsWith("-") && a !== "-")
      return usage(`unknown option "${a}"`);
    else if (input === undefined) input = a;
    else return usage(`unexpected argument "${a}"`);
  }
  if (input === undefined)
    return usage("k8s needs an input file (or - for standard input)");
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(input === "-" ? 0 : input, "utf8"));
  } catch (e) {
    err(
      `validonce: cannot read ${input} as JSON: ${(e as Error).message}\n(Convert YAML first, e.g. kubectl get crd <name> -o json.)\n`,
    );
    return 2;
  }
  const kind = (doc as { kind?: unknown } | null)?.kind;
  let result: unknown;
  let catalog: Record<string, string> = {};
  let lines: {
    schema: string;
    schemaPath: string;
    index: number;
    outcome: string;
    reason?: string;
  }[] = [];
  if (kind === "CustomResourceDefinition") {
    const name = String(
      (doc as { spec?: { names?: { kind?: string } } }).spec?.names?.kind ??
        "Resource",
    );
    const { versions } = translateCrd(doc);
    const keys = Object.keys(versions).sort();
    const schemas: Record<string, unknown> = {};
    for (const v of keys) {
      const t = versions[v] as (typeof versions)[string];
      schemas[keys.length === 1 ? name : `${name}_${v}`] = t.schema;
      catalog = { ...catalog, ...t.catalog };
      lines = lines.concat(t.report);
    }
    result = {
      openapi: "3.1.0",
      info: { title: `${name} (from CRD)`, version: keys.join(", ") },
      paths: {},
      components: { schemas },
    };
  } else {
    const t = translateKubernetesOpenApi(doc);
    result = t.doc;
    catalog = t.catalog;
    lines = t.report;
  }
  const text = `${JSON.stringify(sortKeys(result), null, 2)}\n`;
  if (outFile === undefined || outFile === "-") out(text);
  else writeFileSync(outFile, text);
  if (catalogFile !== undefined)
    writeFileSync(
      catalogFile,
      `${JSON.stringify(sortKeys(catalog), null, 2)}\n`,
    );
  if (report)
    for (const l of lines)
      err(
        `${l.schema}${l.schemaPath || ""}[${l.index}]: ${l.outcome}${l.reason ? ` (${l.reason})` : ""}\n`,
      );
  const translated = lines.filter((l) => l.outcome === "translated").length;
  err(
    `validonce k8s: ${translated} of ${lines.length} CEL rules translated; the rest are server_only\n`,
  );
  return 0;
}

export function main(
  argv: readonly string[],
  io?: Partial<Io>,
): number | Promise<number> {
  const out = io?.out ?? ((s: string) => void process.stdout.write(s));
  const err = io?.err ?? ((s: string) => void process.stderr.write(s));
  const usage = (msg: string): number => {
    err(`validonce: ${msg}\nTry "validonce --help".\n`);
    return 2;
  };

  const args = [...argv];
  if (args.length === 0) return usage("missing command");
  if (args[0] === "-h" || args[0] === "--help") {
    out(HELP);
    return 0;
  }
  if (args[0] === "-v" || args[0] === "--version") {
    out(`${version()}\n`);
    return 0;
  }
  if (args[0] === "wrap") return wrapCommand(args.slice(1), out, err, usage);
  if (args[0] === "k8s") return k8sCommand(args.slice(1), out, err, usage);
  if (args[0] === "lint-messages")
    return lintMessagesCommand(args.slice(1), out, err, usage);
  if (args[0] === "hash") return hashCommand(args.slice(1), out, err, usage);
  if (args[0] === "check") return checkCommand(args.slice(1), out, err, usage);
  if (args[0] !== "extract") return usage(`unknown command "${args[0]}"`);
  args.shift();

  let file: string | undefined;
  let outFile: string | undefined;
  let format: "ts" | "json" = "ts";
  const schemas: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === "-h" || a === "--help") {
      out(HELP);
      return 0;
    }
    if (a === "-o" || a === "--out" || a === "--schema" || a === "--format") {
      const v = args[++i];
      if (v === undefined) return usage(`${a} needs a value`);
      if (a === "--schema") schemas.push(v);
      else if (a === "--format") {
        if (v !== "ts" && v !== "json")
          return usage(`--format must be ts or json, not "${v}"`);
        format = v;
      } else outFile = v;
    } else if (a.startsWith("-") && a !== "-") {
      return usage(`unknown option "${a}"`);
    } else if (file === undefined) file = a;
    else return usage(`unexpected argument "${a}"`);
  }
  if (file === undefined) return usage("extract needs an OpenAPI file");

  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    return usage(
      `cannot read ${file}: ${e instanceof Error ? e.message : String(e)}`,
    );
  }

  let sets: Record<string, RuleSet>;
  try {
    sets = collect(doc, schemas);
  } catch (e) {
    if (e instanceof ValidonceFormatError) {
      err(`validonce: invalid x-validonce in ${file}: ${e.message}\n`);
      return 2;
    }
    throw e;
  }
  const missing = schemas.filter((s) => !Object.hasOwn(sets, s));
  if (missing.length > 0) {
    err(
      `validonce: no x-validonce found for ${missing.join(", ")} in ${file}\n`,
    );
    return 1;
  }
  if (Object.keys(sets).length === 0) {
    err(`validonce: no x-validonce found in ${file}\n`);
    return 1;
  }

  const text = render(sets, format, basename(file));
  if (outFile === undefined || outFile === "-") out(text);
  else {
    try {
      writeFileSync(outFile, text);
    } catch (e) {
      return usage(
        `cannot write ${outFile}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
  return 0;
}

function isEntry(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntry())
  void Promise.resolve(main(process.argv.slice(2))).then((code) => {
    process.exitCode = code;
  });
