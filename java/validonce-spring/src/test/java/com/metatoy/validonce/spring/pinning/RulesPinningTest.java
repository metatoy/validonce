// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package com.metatoy.validonce.spring.pinning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.metatoy.validonce.RuleSetHash;
import com.metatoy.validonce.RulesPinning;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

class RulesPinningTest {
    static final ObjectMapper MAPPER = new ObjectMapper();
    static final String OK = "{\"plan\":\"free\"}";
    static final String BAD = "{\"plan\":\"pro\"}";
    static final String OLD = "sha256-HjTovGwQlRZCDktEM4LybM4euaCKeY8UmnTFDyfnc+M=";

    static MockHttpServletRequestBuilder signup(String body, String hash) {
        return signup("/signups", body, hash);
    }

    static MockHttpServletRequestBuilder signup(String path, String body, String hash) {
        MockHttpServletRequestBuilder b = post(path).contentType(MediaType.APPLICATION_JSON).content(body);
        return hash == null ? b : b.header(RulesPinning.HEADER, RulesPinning.headerValue(hash));
    }

    static String current(MockMvc mvc) throws Exception {
        String doc = mvc.perform(get("/v3/api-docs")).andReturn().getResponse().getContentAsString();
        return RuleSetHash.of(MAPPER.readTree(doc).at("/components/schemas/Signup/x-validonce"));
    }

    @Nested
    @SpringBootTest(classes = PinningApp.class, properties = "validonce.rules.mode=enforce")
    @AutoConfigureMockMvc
    class Enforce {
        @Autowired
        MockMvc mvc;

        @Test
        void staleGets412BeforeValidation_currentAndAbsentPass() throws Exception {
            String current = current(mvc);
            mvc.perform(signup(BAD, OLD))
                    .andExpect(status().isPreconditionFailed())
                    .andExpect(header().string("Content-Type", "application/problem+json"))
                    .andExpect(jsonPath("$.type").value(RulesPinning.STALE_RULES_TYPE))
                    .andExpect(jsonPath("$.validonce.current").value(current))
                    .andExpect(jsonPath("$.validonce.submitted[0]").value(OLD));
            mvc.perform(signup(OK, current)).andExpect(status().isOk());
            mvc.perform(signup(OK, null)).andExpect(status().isOk());
            mvc.perform(signup(BAD, current)).andExpect(status().isUnprocessableEntity());
        }
    }

    @Nested
    @SpringBootTest(classes = PinningApp.class, properties = {"validonce.rules.mode=report", "validonce.rules.expose-current=true"})
    @AutoConfigureMockMvc
    class Report {
        @Autowired
        MockMvc mvc;

        @Test
        void staleIsHandledAndFlagged() throws Exception {
            String current = current(mvc);
            PinningApp.SEEN.clear();
            mvc.perform(signup(OK, OLD))
                    .andExpect(status().isOk())
                    .andExpect(header().string(RulesPinning.STATUS_HEADER, RulesPinning.statusValue(current)))
                    .andExpect(header().string(RulesPinning.CURRENT_HEADER, RulesPinning.headerValue(current)));
            assertThat(PinningApp.SEEN).containsExactly(RulesPinning.Outcome.STALE);
        }
    }

    @Nested
    @SpringBootTest(classes = PinningApp.class, properties = {"validonce.rules.mode=enforce",
            "validonce.rules.accept-hashes[0].hash=" + OLD, "validonce.rules.accept-hashes[0].until=2999-01-01T00:00:00Z",
            "validonce.rules.include-rules=true"})
    @AutoConfigureMockMvc
    class Grace {
        @Autowired
        MockMvc mvc;

        @Test
        void acceptedHashPasses_andThe412CarriesTheRules() throws Exception {
            String current = current(mvc);
            mvc.perform(signup(OK, OLD)).andExpect(status().isOk());
            String other = "sha256-1R8nSeMdPhZ4k0fyrNF+p3qZ7EpRYP/4ahxZuVBiOus=";
            String body = mvc.perform(signup(OK, other)).andExpect(status().isPreconditionFailed())
                    .andReturn().getResponse().getContentAsString();
            assertThat(RuleSetHash.of(MAPPER.readTree(body).get("rules"))).isEqualTo(current);
        }
    }

    @Nested
    @SpringBootTest(classes = PinningApp.class)
    @AutoConfigureMockMvc
    class Off {
        @Autowired
        MockMvc mvc;

        @Test
        void ignoresTheHeader() throws Exception {
            mvc.perform(signup(OK, OLD)).andExpect(status().isOk()).andExpect(header().doesNotExist(RulesPinning.STATUS_HEADER));
        }
    }

    @Nested
    @SpringBootTest(classes = PinningApp.class)
    @AutoConfigureMockMvc
    class RouteOverGlobalOff {
        @Autowired
        MockMvc mvc;

        @Test
        void routeEnforceBeatsGlobalOff() throws Exception {
            String current = current(mvc);
            String body = mvc.perform(signup("/pinned/enforce", BAD, OLD))
                    .andExpect(status().isPreconditionFailed())
                    .andExpect(header().string("Content-Type", "application/problem+json"))
                    .andExpect(header().string(RulesPinning.CURRENT_HEADER, RulesPinning.headerValue(current)))
                    .andReturn().getResponse().getContentAsString();
            assertThat(RuleSetHash.of(MAPPER.readTree(body).get("rules"))).isEqualTo(current);
            mvc.perform(signup("/pinned/enforce", OK, current)).andExpect(status().isOk());
            mvc.perform(signup("/pinned/enforce", OK, null)).andExpect(status().isOk());
            mvc.perform(signup(OK, OLD)).andExpect(status().isOk());
        }

        @Test
        void controllerAnnotationApplies_andAMethodAnnotationWins() throws Exception {
            String body = mvc.perform(signup("/enforced", OK, OLD)).andExpect(status().isPreconditionFailed())
                    .andReturn().getResponse().getContentAsString();
            assertThat(MAPPER.readTree(body).has("rules")).isFalse();
            mvc.perform(signup("/enforced/off", OK, OLD)).andExpect(status().isOk());
        }
    }

    @Nested
    @SpringBootTest(classes = PinningApp.class, properties = {"validonce.rules.mode=enforce", "validonce.rules.expose-current=true"})
    @AutoConfigureMockMvc
    class RouteOverGlobalEnforce {
        @Autowired
        MockMvc mvc;

        @Test
        void routeReportBeatsGlobalEnforce() throws Exception {
            String current = current(mvc);
            mvc.perform(signup("/pinned/report", OK, OLD))
                    .andExpect(status().isOk())
                    .andExpect(header().string(RulesPinning.STATUS_HEADER, RulesPinning.statusValue(current)))
                    .andExpect(header().doesNotExist(RulesPinning.CURRENT_HEADER));
            mvc.perform(signup(OK, OLD)).andExpect(status().isPreconditionFailed());
        }
    }
}
