import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

// SECURITY FIX: previously stored `pin` as a raw plaintext string, with a
// default of the literal "1234" for any user who hadn't set one yet — every
// unconfigured account shared the same guessable PIN, and the value was
// readable directly from the database (or from /api/verify/pin, which used
// to echo it back to the client). Now stores only a bcrypt hash, and there
// is no default — a missing record means "no PIN set up", handled by
// PinStatus/PinSetUp, not a silent insecure fallback.
const pinSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },
    pinHash: {
      type: String,
      required: true,
    },
    failedAttempts: {
      type: Number,
      default: 0,
    },
    isLocked: {
      type: Boolean,
      default: false,
    },
    lockedAt: {
      type: Date,
    },
})

const pinSchemas = mongoose.model("Pin", pinSchema);
registerModel("Pin", pinSchemas);
export default pinSchemas;