// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package com.metatoy.validonce.example;

import com.metatoy.validonce.Condition;
import com.metatoy.validonce.Op;
import com.metatoy.validonce.RuleDefinition;
import com.metatoy.validonce.RuleSetBuilder;

/** The Contact rules with Canada added to rule 3. Explicit ids keep the Contact. prefix, so a diff shows only that change. */
public final class ContactNextRules extends RuleDefinition<ContactNext> {
    public ContactNextRules() {
        super(ContactNext.class);
    }

    @Override
    protected void define(RuleSetBuilder<ContactNext> r) {
        r.atLeastOneOf("email", "phone").key("rules.contact_email_or_phone").id("Contact.at_least_one_of.email")
                .allOrNone("street", "city", "postalCode").key("rules.address_all_or_none").id("Contact.all_or_none.street")
                .requiredWhen("postalCode", Condition.in("country", "US", "CA")).key("rules.postal_code_required_us_ca")
                .id("Contact.required_when.postalCode")
                .compare("availableTo", Op.GE, "availableFrom").key("rules.available_to_after_from")
                .id("Contact.compare.availableTo");
    }
}
