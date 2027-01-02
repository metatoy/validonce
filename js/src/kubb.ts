// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { readFileSync } from "node:fs";
import { basename, dirname, relative, resolve, sep } from "node:path";
import { ast, Diagnostics, defineExtension, type Plugin } from "kubb/kit";
import { collect, sortKeys } from "./collect";
import { outputInside } from "./output-path";
import { type RuleSet, ValidonceFormatError } from "./types";
import { wrap } from "./wrap";

export interface PluginValidonceOptions {
  /**
   * Zod output of `pluginZod`, relative to the kubb output directory: one file (`schemas.ts`)
   * or the directory of per-schema files. Default: `schemas.ts` if kubb writes it, else `zod`
   * (kubb's own default).
   */
  zod?: string;
  /** Companion module to write, relative to the kubb output directory. Default `validonce.gen.ts`. */
  output?: string;
  /** Schema name to Zod export name, for exports the default kubb naming does not match. */
  map?: Record<string, string>;
}

interface CompanionInput {
  /** Path of the OpenAPI JSON document. */
  openapi: string;
  /** Every file of the kubb build. */
  files: ReadonlyArray<ast.FileNode>;
  /** Path of the Zod file `pluginZod` generated, or the directory of its per-schema files. */
  zodPath: string;
  /** Path of the companion. */
  outFile: string;
  map?: Record<string, string>;
}

/** The files `pluginZod` generated under a directory, barrels excluded, in a stable order. */
function zodFilesIn(
  dir: string,
  files: ReadonlyArray<ast.FileNode>,
): ast.FileNode[] {
  return files
    .filter(
      (f) =>
        resolve(f.path).startsWith(dir + sep) &&
        /\.ts$/.test(f.baseName) &&
        !/\.d\.ts$|^index\.ts$/.test(f.baseName),
    )
    .sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** The `export const` declarations of a generated file: name and value. */
function constsOf(file: ast.FileNode): [name: string, value: string][] {
  return file.sources.flatMap((s): [string, string][] =>
    s.name && ast.file.isExported(s) && ast.file.getSpace(s) === "value"
      ? [[s.name, ast.node.getText(s.nodes)]]
      : [],
  );
}

/**
 * Directory layout: rewrite the single `import * as _gen` of wrap's output so each wrapped
 * schema is imported from the file that defines it, and re-export every file.
 */
function perFileImports(
  text: string,
  files: ast.FileNode[],
  spec: (p: string) => string,
): string {
  const owner = new Map<string, string>();
  for (const f of files)
    for (const [name] of constsOf(f))
      if (!owner.has(name)) owner.set(name, f.path);
  const imports = new Map<string, string>(); // file -> namespace alias
  const body = text.replace(
    /^(export const (\w+) = _withRules\()_gen\.\2,/gm,
    (_all, head: string, name: string) => {
      const f = owner.get(name) as string;
      let alias = imports.get(f);
      if (alias === undefined) {
        alias = `_src${imports.size}`;
        imports.set(f, alias);
      }
      return `${head}${alias}.${name},`;
    },
  );
  const importLines = [...imports].map(
    ([f, alias]) => `import * as ${alias} from ${JSON.stringify(spec(f))};`,
  );
  const reexport = files.map(
    (f) => `export * from ${JSON.stringify(spec(f.path))};`,
  );
  const gen = body.match(/^import \* as _gen from .*$/m);
  // A function replacement, so `$&` or `$'` in a file path is inserted as written.
  const header = [...importLines, ...reexport].join("\n");
  return body.replace(gen?.[0] ?? "", () => header);
}

/**
 * The companion module: the kubb Zod schemas re-exported wrapped with `withRules`, and the
 * warnings. Throws an Error naming the problem when there is nothing to write.
 */
function companion(input: CompanionInput): {
  text: string;
  warnings: string[];
} {
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(input.openapi, "utf8"));
  } catch (e) {
    throw new Error(
      `validonce: cannot read OpenAPI JSON ${input.openapi}: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  const single = input.files.find((f) => resolve(f.path) === input.zodPath);
  const files = single ? [single] : zodFilesIn(input.zodPath, input.files);
  if (files.length === 0)
    throw new Error(
      `validonce: ${input.zodPath} not found; put pluginValidonce() after pluginZod() and set the \`zod\` option to the file or directory pluginZod writes`,
    );
  let rules: Record<string, RuleSet>;
  try {
    rules = collect(doc, []);
  } catch (e) {
    if (e instanceof ValidonceFormatError)
      throw new Error(
        `validonce: invalid x-validonce in ${input.openapi}: ${e.message}`,
      );
    throw e;
  }
  if (Object.keys(rules).length === 0)
    throw new Error(`validonce: no x-validonce found in ${input.openapi}`);
  const spec = (p: string) => {
    let r = relative(dirname(input.outFile), p).replaceAll("\\", "/");
    r = r.replace(/\.(?:ts|mts|cts)$/, "");
    return r.startsWith(".") ? r : `./${r}`;
  };
  const result = wrap({
    doc,
    rules: sortKeys(rules) as Record<string, RuleSet>,
    zodSource: files
      .flatMap(constsOf)
      .map(([name, value]) => `export const ${name} = ${value};`)
      .join("\n"),
    zodImport: spec(input.zodPath),
    style: "kubb",
    map: input.map ?? {},
    openapiLabel: basename(input.openapi),
  });
  if (result.errors.length > 0 || result.text === undefined)
    throw new Error(result.errors.map((m) => `validonce: ${m}`).join("\n"));
  return {
    text: single ? result.text : perFileImports(result.text, files, spec),
    warnings: result.warnings,
  };
}

/**
 * kubb plugin: after `pluginZod()` has generated its schemas, adds `validonce.gen.ts` next to
 * them. It re-exports each Zod schema that has `x-validonce` wrapped with `withRules`. Add it
 * after `pluginZod()` in `kubb.config.ts`; the OpenAPI input must be a local JSON file.
 */
export function pluginValidonce(options: PluginValidonceOptions = {}): Plugin {
  return defineExtension({
    kind: "plugin",
    meta: { name: "plugin-validonce", version: "0.8.0" },
    dependencies: ["plugin-zod"],
    setup: () => ({
      finalize(files, ctx) {
        const input = ctx.config.input;
        const openapi = typeof input === "string" ? input : undefined;
        if (openapi === undefined)
          throw new Error(
            "validonce: pluginValidonce needs the kubb config `input` to be a path to an OpenAPI JSON file",
          );
        const at = (p: string) => resolve(ctx.root, p);
        const outFile = outputInside(
          ctx.root,
          options.output ?? "validonce.gen.ts",
        );
        const zod =
          options.zod ?? (ctx.getFile(at("schemas.ts")) ? "schemas.ts" : "zod");
        const { text, warnings } = companion({
          openapi: resolve(ctx.config.root, openapi),
          files,
          zodPath: at(zod),
          outFile,
          ...(options.map ? { map: options.map } : {}),
        });
        for (const w of warnings) Diagnostics.warn(`validonce: ${w}`);
        return [
          {
            baseName: basename(outFile) as `${string}.${string}`,
            path: outFile,
            sources: [
              ast.factory.createSource({
                nodes: [ast.factory.createText(text)],
              }),
            ],
          },
        ];
      },
    }),
  })();
}
