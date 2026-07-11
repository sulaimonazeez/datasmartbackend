import * as Sentry from "@sentry/node";

Sentry.init({
  dsn: "https://20bd55a10604eedcebcacc28b1927994@o4511717928927232.ingest.de.sentry.io/4511717950750800",
  environment: process.env.NODE_ENV || "production",
  tracesSampleRate: 0.2,
});
