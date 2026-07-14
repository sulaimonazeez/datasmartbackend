/**
 * services/shared/response.js
 *
 * Consistent API response helpers.
 * Replaces scattered res.status().json() calls.
 *
 * Usage:
 *   import { sendSuccess, sendError } from "../shared/response.js";
 *   sendSuccess(res, "Card created", { card_id });
 *   sendError(res, 400, "Invalid input");
 */

export function sendSuccess(res, message, data = null, statusCode = 200) {
  const body = { status: "success", message };
  if (data !== null) body.data = data;
  return res.status(statusCode).json(body);
}

export function sendCreated(res, message, data = null) {
  return sendSuccess(res, message, data, 201);
}

export function sendError(res, statusCode = 500, message = "Something went wrong") {
  return res.status(statusCode).json({ status: "error", message });
}

export function sendBadRequest(res, message = "Invalid request") {
  return sendError(res, 400, message);
}

export function sendUnauthorized(res, message = "Unauthorized") {
  return sendError(res, 401, message);
}

export function sendForbidden(res, message = "Forbidden") {
  return sendError(res, 403, message);
}

export function sendNotFound(res, message = "Not found") {
  return sendError(res, 404, message);
}

export function sendConflict(res, message = "Conflict") {
  return sendError(res, 409, message);
}

export function sendServerError(res, message = "Internal server error") {
  return sendError(res, 500, message);
}

export function sendValidationError(res, errors) {
  return res.status(422).json({ status: "error", message: "Validation failed", errors });
}
