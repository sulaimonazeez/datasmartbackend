import logger from "./logger.js";
import { AppError } from "./errors.js";

export function globalErrorHandler(err, req, res, next) {
  // Known application error
  if (err instanceof AppError) {
    logger.warn("app.error", err.message, { statusCode: err.statusCode, code: err.code, path: req.path });
    return res.status(err.statusCode).json({
      status: "error",
      message: err.message,
      ...(err.code && { code: err.code }),
    });
  }

  // CORS error
  if (err.message?.includes("CORS")) {
    return res.status(403).json({ status: "error", message: "Not allowed by CORS." });
  }

  // Unknown error
  logger.error("app.unhandled", err, { path: req.path, method: req.method });
  return res.status(500).json({ status: "error", message: "Internal server error" });
}
