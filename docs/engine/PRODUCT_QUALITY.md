# VoiceUp Engine product quality

This directive applies to P1.3R and subsequent Engine increments. VoiceUp Engine should assemble configurable business applications from a shared Business OS foundation. Business owners should provide requirements, configuration, and data. Engine should progressively assemble customer, provider, employee, and administrative experiences as shared capabilities become available and are approved for release.

Use Apple for elegance, Stripe for information clarity, Shopify for lifecycle completeness, Figma for visual customization, ServiceNow for capability reuse, Salesforce for runtime configuration, Lovable and Bolt for conversational creation, and Linear for interaction speed and quality. Design and implementation must remain specific to VoiceUp.

## Consolidation gate

Keep one authoritative repository and workspace. Prefer enhancements to existing components and services. Keep application-specific code minimal. Use the universal, versioned registries and runtime configuration contracts, with controlled inheritance and customization. Record the following for each new component or service in the increment's review evidence.

- Existing implementation and required enhancement.
- Universal applicability and configuration boundaries.
- Registry version and dependency contracts.
- Duplication avoided and the regression evidence.

## Experience gate

Prioritize complete business-owner journeys, premium typography, clear hierarchy, purposeful spacing, constructive guidance, and progressively disclosed customization. Maintain consistent navigation and reusable design tokens. Support English, Hindi, and Odia, mobile and desktop layouts, keyboard and touch, and meaningful loading, empty, error, recovery, and success states. Prefer plain language and controls that perform identifiable actions.

Review the actual rendered workflows and provide screenshots, interaction checks, measurable responsive and performance evidence, and accessibility results. Record manual checks separately. Passing builds and automated tests are prerequisites for review. They are insufficient for a visual quality or accessibility certification.

## Delivery gate

Bundle related improvements into coherent review increments. Preserve working functionality and run protected regressions. Keep preview, locally saved drafts, and live functionality clearly identified. Unapproved backend functionality, paid dependencies, and production changes are outside this directive. Before Git synchronization, complete independent review, local integration and regression certification, and obtain explicit commit approval.
