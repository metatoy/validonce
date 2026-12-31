# Keep frontend and backend validation in sync

Write each cross-field rule once on the server and publish it in your OpenAPI document as data. The browser reads that document and enforces the same rule while the user types, so there is no second copy to keep up to date.

validonce does this for rules that involve more than one field, such as "required when" and "end after start". The server still checks every request.

## The problem

Take a sign-up form with a plan field. Choose the Pro plan, and now a company name is required. That rule lives on the server.

Then someone writes the same rule a second time, by hand, in the browser, so the form can check it while you type. Now there are two copies of one rule, kept by two teams. A few releases later someone changes one copy and not the other. Say the server starts to require a company on a new plan, and the form is never updated. The form tells you everything is fine, and the server says no.

The form says yes. The server says no. The user sees an error they were never warned about, and nobody can tell which copy is right without reading both.

## How validonce does it

1. **Write the rule once, on the server**, next to the model you already have. This page uses FastAPI. The same idea works on ASP.NET Core ([guide](getting-started-aspnet.md)), Fastify ([guide](getting-started-fastify.md)), NestJS ([guide](getting-started-nestjs.md)), Go ([guide](getting-started-go.md)) and Spring Boot ([guide](getting-started-spring.md)).
2. **The rule travels in your OpenAPI document** as data, under `x-validonce`. See [how it works](how-it-works.md) and the [rule format](rule-format-v1.md).
3. **Every form enforces the same rule** as the user types. If the browser is skipped or out of date, the server's error lands on the same field with the same message.

The server side for the sign-up example:

<!-- from examples/fastapi-app/app.py -->
```python
class Signup(ValidonceModel):
    plan: Literal["free", "pro"]
    company: str | None = None
    email: str = Field(min_length=1)
    start: date
    end: date | None = None
    quantity: int

    __rules__ = [
        when(F.plan == "pro").require(
            F.company, key="rules.company_required", id="Signup.required_when.company"
        ),
        F.end.ge(F.start, key="rules.end_after_start", id="Signup.compare.end"),
        F.quantity.ge(1, key="rules.quantity_min", params={"min": 1}, id="Signup.compare.quantity"),
    ]
```

The first rule is the one from the story: when the plan is `pro`, `company` is required. `/openapi.json` now carries it under `components.schemas.Signup["x-validonce"]`. The full walk through is in the [FastAPI guide](getting-started-fastapi.md).

On the client, a React form reads that document and attaches the rules to its Zod schema. [Cross-field validation in Zod from an OpenAPI document](zod-cross-field-rules-from-openapi.md) shows the code. Angular, Vue and plain HTML are covered in [client-angular.md](client-angular.md), [client-vue.md](client-vue.md) and [client-dom.md](client-dom.md).

## What stays on the server

The server is the authority. A browser can skip a check or hold old rules, so the server evaluates every rule on every request. When a rule fails, the 422 response names the same field, and the form shows the message there.

Some checks do not move to the browser:

- Arithmetic between fields, such as `a + b == total`.
- Comparisons with the current time.
- Anything that calls a database, such as "this email is already taken".

Write those on the server only. A rule marked `server_only` also runs there and is skipped by clients.

Clients can also hold an old copy of the rules, for example a tab left open for days. Rule pinning lets the server notice and make the client catch up. It is optional and off by default. See [Keeping clients current](keeping-clients-current.md).

## When validonce is not the right tool

- You have one or two rules and one codebase. Writing them twice by hand is fine at that size.
- Your API is described in Protobuf. protovalidate defines rules once for that world and can express more logic. See [how validonce compares](comparison.md).
- Your rules need arbitrary logic. validonce has five rule kinds and no expression language.
- Your server stack is not on the list above.

## Try it

- [The playground](https://playground.metatoy.com) runs every backend and frontend pairing in the browser, with nothing to install.
- Getting started: [FastAPI](getting-started-fastapi.md), [ASP.NET Core](getting-started-aspnet.md), [Fastify](getting-started-fastify.md), [NestJS](getting-started-nestjs.md), [Go](getting-started-go.md), [Spring Boot](getting-started-spring.md).
- [How it works](how-it-works.md): the flow from server rules to browser feedback.
