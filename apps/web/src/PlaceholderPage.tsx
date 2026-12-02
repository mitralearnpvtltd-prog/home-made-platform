import { navigate, PATHS } from "./navigation";

const TITLES: Record<string, string> = {
  [PATHS.terms]: "Terms of service",
  [PATHS.privacy]: "Privacy policy",
};

const POLICY_CONTENT: Record<string, { intro: string; sections: { title: string; body: string }[] }> = {
  [PATHS.terms]: {
    intro:
      "Aahaa is a platform that connects customers with home chefs who prepare homemade food.",
    sections: [
      {
        title: "Using Aahaa",
        body:
          "You can browse available meals, place orders, make payments, and track deliveries through the platform.",
      },
      {
        title: "Orders and availability",
        body:
          "Meals depend on the home chef's availability. An order is subject to availability and is confirmed only after you receive an order confirmation.",
      },
      {
        title: "Your information and use",
        body:
          "Please provide accurate contact, order, and delivery information. Use Aahaa responsibly and only for its intended food ordering services.",
      },
      {
        title: "Delivery times",
        body:
          "Delivery times are estimates and may change due to preparation, traffic, weather, or other conditions.",
      },
      {
        title: "Service and policy updates",
        body:
          "Aahaa may update its services and policies. Please check this page for the latest version.",
      },
    ],
  },
  [PATHS.privacy]: {
    intro:
      "Aahaa respects your privacy and handles personal information responsibly.",
    sections: [
      {
        title: "Information we may collect",
        body:
          "This may include your name, phone number, email address, delivery address, order details, payment-related information, and delivery location when tracking is enabled.",
      },
      {
        title: "How information is used",
        body:
          "We use information for account access, OTP verification, order processing, delivery coordination, payments, customer support, and improving the platform.",
      },
      {
        title: "When information is shared",
        body:
          "Relevant information may be shared with home chefs, delivery partners, and service providers when needed to fulfil your order and support the service.",
      },
      {
        title: "Payments",
        body:
          "Online payments are processed through the payment provider. Payment-related information is handled as needed to process and confirm the transaction.",
      },
      {
        title: "Location",
        body:
          "When enabled, location information is used for delivery-related features, such as coordinating or tracking a delivery.",
      },
    ],
  },
};

export function PlaceholderPage({ path }: { path: string }) {
  const title = TITLES[path] ?? "Coming next";
  const policy = POLICY_CONTENT[path];

  return (
    <main className={`lp-placeholder${policy ? " lp-placeholder--policy" : ""}`}>
      <p className="lp-placeholder-brand">aahaa</p>
      {policy ? (
        <article className="lp-policy">
          <p className="lp-policy-label">Preliminary draft</p>
          <h1>{title}</h1>
          <p className="lp-policy-notice">
            Temporary informational draft only. This page is preliminary and
            subject to updates when official information is provided by
            management.
          </p>
          <p className="lp-policy-intro">{policy.intro}</p>
          <div className="lp-policy-sections">
            {policy.sections.map((section) => (
              <section key={section.title}>
                <h2>{section.title}</h2>
                <p>{section.body}</p>
              </section>
            ))}
          </div>
        </article>
      ) : (
        <>
          <h1>{title}</h1>
          <p>This screen will be added in a later task.</p>
        </>
      )}
      <button className="lp-login-otp" type="button" onClick={() => navigate(PATHS.login)}>
        Back to log in
      </button>
    </main>
  );
}
