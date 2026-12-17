// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import Head from "@docusaurus/Head";
import Link from "@docusaurus/Link";
import Layout from "@theme/Layout";
import type { ReactNode } from "react";
import StackTabs from "../components/StackTabs";
import VideoTour from "../components/VideoTour";

// Landing copy leads with FastAPI + React (the first audience); every other stack follows below.
const QUESTIONS = [
  {
    q: "\u201cI can write one .refine myself.\u201d",
    a: "For one rule, yes. The cost comes with the third rule, the first rule that changes, and every rule a coding agent writes on both sides.",
  },
  {
    q: "Is it stable?",
    a: "The rule format is v1 and stable: a valid rule never changes its result, and every change is logged with a conformance case. It is an open format with a published JSON Schema and a JSON Schema vocabulary, listed in the official JSON Schema vocabularies registry and on SchemaStore.",
  },
  {
    q: "What if I want out?",
    a: "The rules are plain data in your OpenAPI document. Remove the library and write the .refine by hand again; your models, API and forms stay as they are.",
  },
  {
    q: "What doesn\u2019t it do?",
    a: "Five rule kinds: required when, compare, at least one of, exactly one of, all or none. Arithmetic between fields, async checks and database lookups stay on the server.",
  },
];

const FEATURES = [
  {
    title: "Rules travel as data",
    body: "Cross-field rules are exported in the OpenAPI document under x-validonce. No code is generated or copied into the browser.",
  },
  {
    title: "Six backends, four frontends",
    body: "ASP.NET Core, FastAPI, Fastify, NestJS, Go and Spring Boot on the server. React (react-hook-form or TanStack Form), React Native, Angular, Vue and plain web forms on the client, with Zod or any Standard Schema validator.",
  },
  {
    title: "The server still decides",
    body: "Every request is checked again on the server. A broken rule returns 422 with the same issue shape the form already shows.",
  },
];

export default function Home(): ReactNode {
  return (
    <Layout
      description="Write cross-field validation once in Pydantic. validonce sends it through FastAPI's OpenAPI document to your React form, with Zod and react-hook-form."
    >
      {/* Search title and description lead with FastAPI + React; the share card speaks to every stack. */}
      <Head>
        <title>validonce: Pydantic validation rules in your React form</title>
        <meta property="og:title" content="validonce: write the validation rule once, enforce it in every form" />
        <meta name="twitter:title" content="validonce: write the validation rule once, enforce it in every form" />
        <meta
          property="og:description"
          content="Cross-field validation rules, written once on the server and enforced in every client. Six backends, every major frontend, one open format in your OpenAPI document."
        />
        <meta
          name="twitter:description"
          content="Cross-field validation rules, written once on the server and enforced in every client. Six backends, every major frontend, one open format in your OpenAPI document."
        />
        <meta property="og:type" content="website" />
      </Head>
      <header className="hero hero--validonce">
        <div className="container">
          <h1>Your form says yes. FastAPI says 422.</h1>
          <p className="hero__subtitle">
            validonce puts your Pydantic cross-field rules, such as "company is required on the Pro
            plan", into your React form, so the user sees the error while typing. Write the rule once,
            in Pydantic. You keep Pydantic and Zod; there is no new schema language.
          </p>
          <div className="hero__buttons">
            <Link
              className="button button--primary button--lg"
              href="https://playground.metatoy.com/?backend=fastapi&frontend=react"
            >
              Try FastAPI + React
            </Link>
            <Link className="button button--secondary button--lg" to="/docs/getting-started-fastapi">
              Getting started: FastAPI
            </Link>
            <Link className="button button--secondary button--lg" to="/quickstart">
              Another stack
            </Link>
          </div>
          <div className="hero__pills">
            <Link className="agent-pill" to="/agent-setup">
              <span aria-hidden="true" className="agent-pill__icon">🤖</span>
              Onboard your agent to validonce <span aria-hidden="true">→</span>
            </Link>
            <VideoTour />
          </div>
        </div>
      </header>
      <main className="container features">
        <section className="landing-section">
          <div className="feature-grid">
            {FEATURES.map((f) => (
              <div key={f.title} className="feature-card">
                <h2>{f.title}</h2>
                <p>{f.body}</p>
              </div>
            ))}
          </div>
        </section>
        <section className="landing-section">
          <h2 className="landing-section__title">Questions you might have</h2>
          <dl className="landing-questions">
            {QUESTIONS.map((x) => (
              <div key={x.q} className="question-card">
                <dt>{x.q}</dt>
                <dd>{x.a}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="landing-section">
          <h2 className="landing-section__title">The same rules, in every stack</h2>
          <p className="landing-section__lead">
            The four Contact rules from the playground, as each example backend writes them. Pick your
            server and every code sample on the site follows.
          </p>
          <StackTabs />
        </section>
      </main>
    </Layout>
  );
}
