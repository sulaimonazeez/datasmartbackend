// utils/unsubscribeToken.js
//
// One-click unsubscribe links need a token that identifies the user
// without requiring them to be logged in. Rather than adding a new
// stored token field on User (more schema + rotation/expiry to manage),
// this reuses the existing JWT_SECRET to sign a small stateless token.
// Verifying it requires no DB lookup.

import jwt from "jsonwebtoken";

const PURPOSE = "email_unsubscribe";

export function generateUnsubscribeToken(userId) {
  return jwt.sign({ uid: String(userId), purpose: PURPOSE }, process.env.JWT_SECRET, {
    expiresIn: "180d",
  });
}

export function verifyUnsubscribeToken(token) {
  const decoded = jwt.verify(token, process.env.JWT_SECRET);
  if (decoded.purpose !== PURPOSE || !decoded.uid) {
    throw new Error("Invalid unsubscribe token");
  }
  return decoded.uid;
}
