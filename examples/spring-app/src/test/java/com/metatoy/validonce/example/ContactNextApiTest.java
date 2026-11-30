// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package com.metatoy.validonce.example;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.metatoy.validonce.RuleSetHash;
import com.metatoy.validonce.RulesPinning;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/** The playground's "Simulate a rule change" routes (examples/CONTRACT.md "ContactNext"). */
@SpringBootTest
@AutoConfigureMockMvc
class ContactNextApiTest {
    static final String NEXT_HASH = "sha256-nVDyv5rCzLnk+vMfLZreejcBwosDQrNxbdAATXKt5nU=";
    static final String BODY = "{\"email\":\"a@example.test\",\"country\":\"GB\"}";
    static final ObjectMapper MAPPER = new ObjectMapper();

    @Autowired
    MockMvc mvc;

    private JsonNode doc() throws Exception {
        return MAPPER.readTree(mvc.perform(get("/v3/api-docs")).andReturn().getResponse().getContentAsString());
    }

    private String contactHash() throws Exception {
        return RuleSetHash.of(doc().at("/components/schemas/Contact/x-validonce"));
    }

    private static MockHttpServletRequestBuilder send(String path, String hash, String body) {
        MockHttpServletRequestBuilder b = post(path).contentType(MediaType.APPLICATION_JSON).content(body);
        return hash == null ? b : b.header(RulesPinning.HEADER, RulesPinning.headerValue(hash));
    }

    @Test
    void contactNextIsPublishedWithTheContractHash() throws Exception {
        JsonNode rules = doc().at("/components/schemas/ContactNext/x-validonce");
        assertThat(RuleSetHash.of(rules)).isEqualTo(NEXT_HASH);
        assertThat(rules.at("/rules/2/message/key").asText()).isEqualTo("rules.postal_code_required_us_ca");
    }

    @Test
    void reportAnswersAStaleRequestAndFlagsIt() throws Exception {
        mvc.perform(send("/contacts/next/report", contactHash(), BODY))
                .andExpect(status().isOk())
                .andExpect(header().string(RulesPinning.STATUS_HEADER, RulesPinning.statusValue(NEXT_HASH)))
                .andExpect(header().string(RulesPinning.CURRENT_HEADER, RulesPinning.headerValue(NEXT_HASH)));
    }

    @Test
    void reportValidatesWithTheNextRules() throws Exception {
        mvc.perform(send("/contacts/next/report", NEXT_HASH, "{\"email\":\"a@example.test\",\"country\":\"CA\"}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.validonce[?(@.ruleId=='Contact.required_when.postalCode')].key")
                        .value("rules.postal_code_required_us_ca"));
    }

    @Test
    void enforceAnswersAStaleRequestWith412AndTheRules() throws Exception {
        String old = contactHash();
        String body = mvc.perform(send("/contacts/next/enforce", old, BODY))
                .andExpect(status().isPreconditionFailed())
                .andExpect(header().string("Content-Type", "application/problem+json"))
                .andExpect(jsonPath("$.type").value(RulesPinning.STALE_RULES_TYPE))
                .andExpect(jsonPath("$.status").value(412))
                .andExpect(jsonPath("$.validonce.current").value(NEXT_HASH))
                .andExpect(jsonPath("$.validonce.submitted[0]").value(old))
                .andReturn().getResponse().getContentAsString();
        assertThat(RuleSetHash.of(MAPPER.readTree(body).get("rules"))).isEqualTo(NEXT_HASH);
    }

    @Test
    void currentAndAbsentHeadersPass() throws Exception {
        for (String path : new String[] {"/contacts/next/report", "/contacts/next/enforce"}) {
            mvc.perform(send(path, NEXT_HASH, BODY)).andExpect(status().isOk())
                    .andExpect(header().doesNotExist(RulesPinning.STATUS_HEADER));
            mvc.perform(send(path, null, BODY)).andExpect(status().isOk());
        }
    }

    @Test
    void contactsIsUnchanged() throws Exception {
        mvc.perform(send("/contacts", NEXT_HASH, BODY)).andExpect(status().isOk())
                .andExpect(header().doesNotExist(RulesPinning.STATUS_HEADER))
                .andExpect(header().doesNotExist(RulesPinning.CURRENT_HEADER));
    }

    @Test
    void oversizedBodyIsRejected() throws Exception {
        String big = "{\"email\":\"a@example.test\",\"country\":\"GB\",\"street\":\"" + "x".repeat(20_000) + "\"}";
        mvc.perform(send("/contacts/next/enforce", null, big)).andExpect(status().isPayloadTooLarge());
    }

    @Test
    void corsAllowsTheRequestHeaderAndExposesTheResponseHeaders() throws Exception {
        mvc.perform(options("/contacts/next/enforce")
                        .header("Origin", "https://playground.metatoy.com")
                        .header("Access-Control-Request-Method", "POST")
                        .header("Access-Control-Request-Headers", "content-type,validonce-rules"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Headers", org.hamcrest.Matchers.containsStringIgnoringCase("validonce-rules")));
        String exposed = mvc.perform(send("/contacts/next/report", null, BODY).header("Origin", "https://playground.metatoy.com"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getHeader("Access-Control-Expose-Headers");
        assertThat(exposed).contains("Validonce-Rules-Status").contains("Validonce-Rules-Current");
    }
}
