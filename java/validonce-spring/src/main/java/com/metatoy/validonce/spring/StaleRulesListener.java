// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package com.metatoy.validonce.spring;

import com.metatoy.validonce.RulesPinning;
import jakarta.servlet.http.HttpServletRequest;

/** A bean of this type is told about every stale request in report and enforce modes, for logs or metrics. */
@FunctionalInterface
public interface StaleRulesListener {
    void onStale(HttpServletRequest request, RulesPinning.Check check);
}
