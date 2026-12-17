// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import type * as Preset from "@docusaurus/preset-classic";
import type { Config } from "@docusaurus/types";
import { themes as prismThemes } from "prism-react-renderer";
import repoLinks from "./src/plugins/repo-links.ts";

const REPO = "https://github.com/metatoy/validonce";

const config: Config = {
  title: "validonce",
  tagline: "Write cross-field validation rules once, on the server, and enforce them in the browser.",
  favicon: "img/favicon.svg",
  url: "https://validonce.metatoy.com",
  baseUrl: "/",
  organizationName: "metatoy",
  projectName: "validonce",
  trailingSlash: false,

  onBrokenLinks: "throw",
  onBrokenAnchors: "throw",
  markdown: {
    // docs/*.md stay plain CommonMark so GitHub renders them the same way.
    format: "detect",
    hooks: { onBrokenMarkdownLinks: "throw", onBrokenMarkdownImages: "throw" },
  },

  i18n: { defaultLocale: "en", locales: ["en"] },

  presets: [
    [
      "classic",
      {
        docs: {
          // The source of truth is the repository's docs/ folder, read in place.
          path: "../docs",
          routeBasePath: "docs",
          sidebarPath: "./sidebars.ts",
          exclude: ["**/*.json"],
          editUrl: `${REPO}/edit/main/`,
          editCurrentVersion: true,
          beforeDefaultRemarkPlugins: [repoLinks],
          // No lastVersion: the default (/docs/) is the newest entry in versions.json, so each snapshot moves it.
          versions: {
            current: { label: "Next (unreleased)", path: "next", banner: "unreleased" },
          },
        },
        blog: false,
        theme: { customCss: "./src/css/custom.css" },
        // Visit counting on the hosted site only. Umami (VALIDONCE_UMAMI_ID) is the counter in use; Google Analytics
        // (VALIDONCE_GA_ID) is kept as an option and left unset. Both are off locally, in CI and in forks.
        ...(process.env.VALIDONCE_GA_ID ? { gtag: { trackingID: process.env.VALIDONCE_GA_ID, anonymizeIP: true } } : {}),
      } satisfies Preset.Options,
    ],
  ],

  // Umami: self-hosted, no cookies, stores no IP addresses. Pageviews and UTM values only.
  scripts: process.env.VALIDONCE_UMAMI_ID
    ? [
        {
          src: process.env.VALIDONCE_UMAMI_SRC || "https://stats.n8plusus.com/script.js",
          defer: true,
          "data-website-id": process.env.VALIDONCE_UMAMI_ID,
        },
      ]
    : [],

  themes: [
    [
      "@easyops-cn/docusaurus-search-local",
      {
        hashed: true,
        indexBlog: false,
        docsRouteBasePath: "docs",
        docsDir: "../docs",
        searchContextByPaths: [],
        highlightSearchTermsOnTargetPage: true,
      },
    ],
  ],

  themeConfig: {
    colorMode: { respectPrefersColorScheme: true },
    // Share card (og:image, twitter:image) for every page; 1200 x 630.
    image: "img/social-card.png",
    metadata: [
      { property: "og:site_name", content: "validonce" },
      {
        property: "og:image:alt",
        content: "validonce: write the rule once, enforce it in every form. Server rules, OpenAPI, every client.",
      },
      {
        name: "twitter:image:alt",
        content: "validonce: write the rule once, enforce it in every form. Server rules, OpenAPI, every client.",
      },
      {
        name: "keywords",
        content:
          "cross-field validation, form validation, OpenAPI, FastAPI, Pydantic, React, Zod, react-hook-form, ASP.NET Core, FluentValidation, JSON Schema",
      },
    ],
    navbar: {
      title: "validonce",
      // Black bar in both themes, with the dark (black) icon.
      style: "dark",
      logo: {
        alt: "validonce",
        src: "img/icon-dark.svg",
        srcDark: "img/icon-dark.svg",
      },
      items: [
        { type: "docSidebar", sidebarId: "docs", position: "left", label: "Docs" },
        { to: "/quickstart", label: "Quickstart", position: "left" },
        { href: "https://playground.metatoy.com", label: "Playground", position: "left" },
        { type: "docsVersionDropdown", position: "right" },
        { href: REPO, label: "GitHub", position: "right" },
      ],
    },
    footer: {
      style: "dark",
      links: [
        {
          title: "Docs",
          items: [
            { label: "How it works", to: "/docs/how-it-works" },
            { label: "Rule format v1", to: "/docs/rule-format-v1" },
            { label: "Agentic migration", to: "/docs/agentic-migration" },
          ],
        },
        {
          title: "Project",
          items: [
            { label: "GitHub", href: REPO },
            { label: "Changelog", href: `${REPO}/blob/main/CHANGELOG.md` },
            { label: "Playground", href: "https://playground.metatoy.com" },
          ],
        },
        {
          title: "For agents",
          items: [
            { label: "llms.txt", href: "pathname:///llms.txt" },
            { label: "llms-full.txt", href: "pathname:///llms-full.txt" },
          ],
        },
      ],
      copyright: `Copyright ${new Date().getFullYear()} Metatoy LLC. Apache-2.0.`,
    },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.dracula,
      additionalLanguages: ["csharp", "java", "go", "python", "bash", "json", "yaml"],
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
