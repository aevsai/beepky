import posthog from "posthog-js";

const token = import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN as string | undefined;
const host = import.meta.env.VITE_PUBLIC_POSTHOG_HOST as string | undefined;

function missing(name: string) {
  const message = `${name} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${name} is configured`;
  if (import.meta.env.DEV) {
    throw new Error(message);
  }
}

if (!token) {
  missing("VITE_PUBLIC_POSTHOG_PROJECT_TOKEN");
} else if (!host) {
  missing("VITE_PUBLIC_POSTHOG_HOST");
} else {
  posthog.init(token, {
    api_host: host,
    defaults: "2025-05-24",
    // Hooks window.onerror and unhandledrejection so uncaught errors reach PostHog
    capture_exceptions: true,
    // Only records sent through posthog.logger are exported; console output is not captured
    logs: {
      serviceName: "beepky-editor",
      environment: import.meta.env.MODE,
    },
  });
}

export { posthog };
