<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- Copyright 2026 Metatoy LLC -->
<script setup lang="ts">
import { onMounted, ref, shallowRef } from "vue";
import type { LiveRules } from "validonce";
import { requiredFromOpenApi, rulesFromOpenApi } from "validonce/openapi";
import {
  announceReady,
  applyTheme,
  fetchOpenApi,
  holdRules,
  readParams,
} from "validonce-playground-frame-shared";
import ContactForm from "./ContactForm.vue";

const params = readParams();
applyTheme(params.theme);

// shallowRef: the LiveRules must stay a plain object (a reactive proxy would hide its getters' updates).
const rules = shallowRef<LiveRules | null>(null);
const required = shallowRef<string[]>([]);
const loadError = ref<string | null>(null);

onMounted(() => {
  fetchOpenApi(params)
    .then((doc) => {
      const rs = rulesFromOpenApi(doc, params.schema);
      if (!rs) throw new Error(`no x-validonce rules for ${params.schema}`);
      required.value = requiredFromOpenApi(doc, params.schema);
      rules.value = holdRules(rs, params);
      announceReady("vue");
    })
    .catch((e: unknown) => {
      loadError.value = String(e);
    });
});
</script>

<template>
  <main>
    <p v-if="loadError" class="load-error" data-testid="load-error">{{ loadError }}</p>
    <ContactForm v-if="rules" :rules="rules" :required="required" :api="params.api" />
    <p v-else-if="!loadError">Loading rules…</p>
  </main>
</template>
