// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package com.metatoy.validonce;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

/** conformance/invalid: rule sets every parser must reject (rule-format-v1 "Invalid rule sets"). */
class InvalidRuleSetTest {
    static final int EXPECTED_CASES = 43;
    private static final ObjectMapper MAPPER = new ObjectMapper();

    static List<JsonNode> cases() throws IOException {
        Path dir = Path.of(System.getProperty("validonce.invalid"));
        List<Path> files = new ArrayList<>();
        try (DirectoryStream<Path> ds = Files.newDirectoryStream(dir, "*.json")) {
            ds.forEach(files::add);
        }
        files.sort(null);
        List<JsonNode> out = new ArrayList<>();
        for (Path f : files) MAPPER.readTree(f.toFile()).get("cases").forEach(out::add);
        return out;
    }

    static Stream<Arguments> each() throws IOException {
        return cases().stream().map(c -> Arguments.of(c.get("id").asText(), c));
    }

    @Test
    void loadsExactly43Cases() throws IOException {
        assertThat(cases()).hasSize(EXPECTED_CASES);
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("each")
    void isRejected(String id, JsonNode c) {
        assertThatThrownBy(() -> RuleSet.fromJson(c.get("ruleSet")))
                .as(id + ": " + c.get("description").asText())
                .isInstanceOf(ValidonceFormatException.class);
    }
}
