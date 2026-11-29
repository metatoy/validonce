// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import {
  type ArgumentMetadata,
  type ArgumentsHost,
  type CanActivate,
  Catch,
  type ExceptionFilter,
  type ExecutionContext,
  HttpException,
  Injectable,
  type PipeTransform,
  UnprocessableEntityException,
} from "@nestjs/common";
import { evaluate } from "./evaluate";
import { parseRuleSet } from "./parse";
import {
  applyRulesPinning,
  RULES_HEADER,
  type RulesPinningOptions,
  type StaleRulesProblem,
} from "./pinning";
import {
  PROBLEM_CONTENT_TYPE,
  type ProblemDetails,
  problemDetails,
} from "./problem";
import type { Issue, RuleSet } from "./types";

export {
  type AcceptHash,
  RULES_CURRENT_HEADER,
  RULES_HEADER,
  RULES_STATUS_HEADER,
  type RulesMode,
  type RulesPinningOptions,
} from "./pinning";
export { type ProblemDetails, problemDetails } from "./problem";

const KEY = Symbol.for("validonce.rules");

type Ctor = abstract new (...args: never[]) => unknown;

/** Class decorator carrying the rules: `@ValidonceRules(signupRules) class SignupDto {…}`. */
export function ValidonceRules(rules: RuleSet): ClassDecorator {
  const set = parseRuleSet(rules);
  return (target) => {
    Object.defineProperty(target, KEY, { value: set, configurable: true });
  };
}

/** The rules a class carries (own or inherited), or undefined. */
export function rulesOf(target: unknown): RuleSet | undefined {
  if (typeof target !== "function") return undefined;
  return (target as unknown as Record<symbol, RuleSet | undefined>)[KEY];
}

/** Thrown by the pipe: a 422 whose response body is the problem details. */
export class ValidonceException extends UnprocessableEntityException {
  constructor(readonly issues: Issue[]) {
    super(problemDetails(issues));
  }
}

/**
 * Evaluates the rules on a `@Body()` whose class has `@ValidonceRules` and throws a 422 listing
 * every failing rule. Other arguments pass through. Run it after your field validation
 * (e.g. Nest's `ValidationPipe`), as rules assume well-typed fields.
 */
@Injectable()
export class ValidonceValidationPipe implements PipeTransform {
  /**
   * @param target The body class. Optional when `emitDecoratorMetadata` is on (tsc, SWC), where
   *   Nest reads the class from the parameter type; required with esbuild/Vite, which emit none:
   *   `@Body(new ValidonceValidationPipe(Signup)) body: Signup`.
   */
  constructor(private readonly target?: Ctor) {}

  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    if (metadata.type !== "body") return value;
    const set = rulesOf(this.target ?? metadata.metatype);
    if (!set) return value;
    if (typeof value !== "object" || value === null || Array.isArray(value))
      return value;
    const issues = evaluate(set.rules, value as Record<string, unknown>);
    if (issues.length > 0) throw new ValidonceException(issues);
    return value;
  }
}

/** Thrown by `ValidonceRulesGuard` in enforce mode: a 412 whose response body is the stale-rules problem. */
export class ValidonceStaleRulesException extends HttpException {
  constructor(readonly problem: StaleRulesProblem) {
    super(problem, 412);
  }
}

/** Sets a response header on Express or Fastify. */
function setHeader(res: unknown, name: string, value: string): void {
  const r = res as {
    setHeader?: (n: string, v: string) => void;
    header?: (n: string, v: string) => void;
  };
  if (typeof r.setHeader === "function") r.setHeader(name, value);
  else r.header?.(name, value);
}

/**
 * Compares the request's `Validonce-Rules` header with the hash of the body class's rules
 * (rule-format-v1 "Keeping clients current"). Guards run before pipes, so a stale request is
 * answered before validation and the handler. With `mode: "report"` it adds
 * `Validonce-Rules-Status`; with `"enforce"` it throws `ValidonceStaleRulesException` (412).
 * A request without the header always passes.
 *
 * `@UseGuards(new ValidonceRulesGuard(Signup, { mode: "enforce" }))`. The class is optional when
 * `emitDecoratorMetadata` is on: the guard then takes the handler's first parameter type that
 * has `@ValidonceRules`.
 */
export class ValidonceRulesGuard implements CanActivate {
  constructor(
    private readonly target: Ctor | undefined,
    private readonly options: RulesPinningOptions = {},
  ) {}

  canActivate(context: ExecutionContext): boolean {
    if ((this.options.mode ?? "off") === "off" || context.getType() !== "http")
      return true;
    const set = rulesOf(this.target) ?? rulesFromParameters(context);
    if (!set) return true;
    const http = context.switchToHttp();
    const req = http.getRequest<{
      headers: Record<string, string | string[] | undefined>;
    }>();
    const pin = applyRulesPinning(
      req.headers[RULES_HEADER.toLowerCase()],
      set,
      this.options,
    );
    for (const [k, v] of Object.entries(pin.headers))
      setHeader(http.getResponse(), k, v);
    if (pin.reject) throw new ValidonceStaleRulesException(pin.reject);
    return true;
  }
}

function rulesFromParameters(context: ExecutionContext): RuleSet | undefined {
  const reflect = Reflect as unknown as {
    getMetadata?: (key: string, target: object, prop: string) => unknown;
  };
  const types = reflect.getMetadata?.(
    "design:paramtypes",
    context.getClass().prototype as object,
    context.getHandler().name,
  );
  if (!Array.isArray(types)) return undefined;
  for (const t of types) {
    const set = rulesOf(t);
    if (set) return set;
  }
  return undefined;
}

/**
 * Optional: sends the 422 and the 412 as `application/problem+json` (default Nest replies
 * `application/json`).
 */
@Catch(ValidonceException, ValidonceStaleRulesException)
export class ValidonceExceptionFilter implements ExceptionFilter {
  catch(
    exception: ValidonceException | ValidonceStaleRulesException,
    host: ArgumentsHost,
  ): void {
    const res = host.switchToHttp().getResponse<{
      status(code: number): { type(t: string): { send(body: unknown): void } };
    }>();
    if (exception instanceof ValidonceStaleRulesException) {
      res.status(412).type(PROBLEM_CONTENT_TYPE).send(exception.problem);
      return;
    }
    const body: ProblemDetails = problemDetails(exception.issues);
    res.status(422).type(PROBLEM_CONTENT_TYPE).send(body);
  }
}

interface OpenApiDocument {
  components?: { schemas?: Record<string, Record<string, unknown>> };
}

/**
 * `@nestjs/swagger` document post-processor: adds `x-validonce` to each class's component schema.
 * Call it on the result of `SwaggerModule.createDocument`. Throws at startup when a class has no
 * rules or no schema in the document.
 */
export function addValidonceToDocument<D extends object>(
  document: D,
  classes: readonly Ctor[],
): D {
  const schemas = (document as OpenApiDocument).components?.schemas;
  for (const cls of classes) {
    const set = rulesOf(cls);
    if (!set) throw new Error(`${cls.name} has no @ValidonceRules`);
    const schema = schemas?.[cls.name];
    if (!schema)
      throw new Error(
        `${cls.name} has no schema in the OpenAPI document (is it used in a route and decorated with @ApiProperty?)`,
      );
    schema["x-validonce"] = set;
  }
  return document;
}
