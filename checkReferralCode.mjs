import mongoose from "mongoose";
import dotenv from "dotenv";
dotenv.config();
import User from "./models/UserDb.js";

await mongoose.connect(process.env.MONGO_URI);
const owner = await User.findOne({ referralCode: "470C401E" });
console.log("Referral code owner:", owner ? { id: owner._id, email: owner.email, firstName: owner.firstName } : "NOT FOUND");
process.exit(0);
