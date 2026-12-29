/**
 * services/shared/logger.js
 *
 * Structured logger for DataSmart.
 * Replaces scattered console.log/console.error calls.
 *
 * Usage:
 *   import logger from "../shared/logger.js";
 *   logger.info("virtualCard.create", { userId, cardId });
 *   logger.error("pin.verify", err);
 *   logger.warn("wallet.fund", "Low balance detected");
 */

const isDev = process.env.NODE_ENV !== "production";

function timestamp() {
  return new Date().toISOString();
}

function format(level, domain, message, meta) {
  const base = {
    timestamp: timestamp(),
    level,
    domain,
    message: message instanceof Error ? message.message : message,
  };

  if (message instanceof Error && isDev) {
    base.stack = message.stack;
  }

  if (meta && typeof meta === "object") {
    base.meta = meta;
  }

  return base;
}

function print(level, domain, message, meta) {
  const log = format(level, domain, message, meta);

  if (isDev) {
    const color = {
      info:  "\x1b[36m",  // cyan
      warn:  "\x1b[33m",  // yellow
      error: "\x1b[31m",  // red
      debug: "\x1b[35m",  // magenta
    }[level] || "\x1b[0m";

    const reset = "\x1b[0m";
    const prefix = `${color}[${level.toUpperCase()}]${reset} [${domain}]`;

    if (level === "error") {
      console.error(`${prefix} ${log.message}`, meta || "");
    } else {
      console.log(`${prefix} ${log.message}`, meta || "");
    }
  } else {
    // Production — output structured JSON for log aggregators (Vercel, Sentry)
    console.log(JSON.stringify(log));
  }
}

const logger = {
  info:  (domain, message, meta) => print("info",  domain, message, meta),
  warn:  (domain, message, meta) => print("warn",  domain, message, meta),
  error: (domain, message, meta) => print("error", domain, message, meta),
  debug: (domain, message, meta) => {
    if (isDev) print("debug", domain, message, meta);
  },
};

export default logger;
