// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package com.metatoy.validonce.spring;

import com.metatoy.validonce.RulesPinning;
import java.util.ArrayList;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * {@code validonce.rules.*}: the {@code Validonce-Rules} check (rule format v1, "Keeping clients current").
 *
 * <pre>
 * validonce.rules.mode=enforce                 # off (default), report or enforce
 * validonce.rules.accept-hashes[0].hash=sha256-...
 * validonce.rules.accept-hashes[0].until=2026-12-31T00:00:00Z
 * validonce.rules.expose-current=true
 * </pre>
 */
@ConfigurationProperties("validonce.rules")
public class ValidonceRulesProperties {
    /** off: no check. report: answer, and flag a stale request. enforce: answer a stale request with 412. */
    private RulesPinning.Mode mode = RulesPinning.Mode.OFF;
    /** Extra hashes treated as current, such as the previous release's, each with an optional expiry. */
    private List<Accept> acceptHashes = new ArrayList<>();
    /** Add Validonce-Rules-Current to every response of a route with rules. */
    private boolean exposeCurrent;
    /** Put the current rule set in the 412 body. */
    private boolean includeRules;
    /** A URL of the current OpenAPI document, put in the 412 body. */
    private String openapi;

    public RulesPinning.Mode getMode() { return mode; }
    public void setMode(RulesPinning.Mode mode) { this.mode = mode; }
    public List<Accept> getAcceptHashes() { return acceptHashes; }
    public void setAcceptHashes(List<Accept> acceptHashes) { this.acceptHashes = acceptHashes; }
    public boolean isExposeCurrent() { return exposeCurrent; }
    public void setExposeCurrent(boolean exposeCurrent) { this.exposeCurrent = exposeCurrent; }
    public boolean isIncludeRules() { return includeRules; }
    public void setIncludeRules(boolean includeRules) { this.includeRules = includeRules; }
    public String getOpenapi() { return openapi; }
    public void setOpenapi(String openapi) { this.openapi = openapi; }

    /** One accepted hash; {@code until} is an RFC 3339 datetime with an offset, or empty for no expiry. */
    public static class Accept {
        private String hash;
        private String until;

        public String getHash() { return hash; }
        public void setHash(String hash) { this.hash = hash; }
        public String getUntil() { return until; }
        public void setUntil(String until) { this.until = until; }

        RulesPinning.AcceptHash toAcceptHash() {
            return new RulesPinning.AcceptHash(hash, until == null || until.isEmpty() ? null : RulesPinning.parseUntil(until));
        }
    }
}
